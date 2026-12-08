"use server";
/* Lemlist CRM actions (Phase 7 of docs/lemlist-parity.md). Nothing here syncs automatically: each
   copy between this CRM and lemlist is one explicit action. Roles per lib/lemlist/guard.ts — notes,
   lists and copies are Member edits; pushing records into the team's connected HubSpot/Salesforce/
   Pipedrive writes to another system, so Manager; deletes, merges and custom-field changes are
   Admin. */
import { eq, ilike } from "drizzle-orm";
import { runLemlist, type Result } from "@/lib/lemlist/guard";
import { getCurrentUser } from "@/lib/auth/dal";
import { hasDb, getDb } from "@/lib/db/client";
import { leads } from "@/lib/db/schema";
import { createLeadRecord } from "@/lib/db/leads-write";
import * as R from "@/lib/lemlist/crm";

const a = (action: string, summary: string, meta: Record<string, unknown> = {}) => ({ action, entityType: "lemlist", summary, meta });
const PATHS = ["/o/lemlist", "/o/lemlist/companies", "/o/lemlist/fields"];

export type ContactDetail = { contact: R.LContact; notes: R.Note[]; logs: R.CrmLog[]; localLeadId: string | null };

export async function loadContact(idOrEmail: string): Promise<Result<ContactDetail>> {
  return runLemlist("Read-only", null, [], async () => {
    const contact = await R.getContact(idOrEmail);
    const [notes, logs] = await Promise.all([R.listContactNotes(contact.id).catch(() => []), R.listCrmLogs({ contactId: contact.id }).then((r) => r.logs).catch(() => [])]);
    let localLeadId: string | null = null;
    if (contact.email && hasDb()) {
      const [row] = await getDb().select({ id: leads.id }).from(leads).where(ilike(leads.email, contact.email)).limit(1);
      localLeadId = row?.id ?? null;
    }
    return { contact, notes, logs, localLeadId };
  });
}

export type CompanyDetail = { company: R.LCompany; notes: R.Note[]; contacts: R.LContact[]; logs: R.CrmLog[] };

export async function loadCompany(id: string): Promise<Result<CompanyDetail>> {
  return runLemlist("Read-only", null, [], async () => {
    const [company, notes, contacts, logs] = await Promise.all([
      R.getCompany(id),
      R.listCompanyNotes(id).catch(() => []),
      R.searchContacts({ companyId: id, limit: 100 }).then((r) => r.contacts).catch(() => []),
      R.listCrmLogs({ companyId: id }).then((r) => r.logs).catch(() => []),
    ]);
    return { company, notes, contacts, logs };
  });
}

export async function addNote(kind: "contact" | "company", id: string, note: string): Promise<Result> {
  return runLemlist("Member", a("lemlist.note_added", `Added a note on lemlist ${kind} ${id}`, { kind, id }), [], async () => {
    await (kind === "contact" ? R.addContactNote(id, note) : R.addCompanyNote(id, note));
    return null;
  });
}

/** Creates a CRM lead from a lemlist contact (no-op if one already has that email). */
export async function createLeadFromContact(contactId: string): Promise<Result<{ leadId: string; existed: boolean }>> {
  return runLemlist("Member", a("lemlist.lead_copied_in", `Created a CRM lead from lemlist contact ${contactId}`, { contactId }), ["/o/leads"], async () => {
    if (!hasDb()) throw new Error("No database connected.");
    const c = await R.getContact(contactId);
    const db = getDb();
    if (c.email) {
      const [row] = await db.select({ id: leads.id }).from(leads).where(ilike(leads.email, c.email)).limit(1);
      if (row) return { leadId: row.id, existed: true };
    }
    const f = c.fields;
    const me = await getCurrentUser().catch(() => null);
    const firstName = f.firstName || c.name?.split(" ")[0] || c.email?.split("@")[0] || "Unknown";
    const custom = Object.fromEntries(
      Object.entries({ last_name: f.lastName, organisation: f.companyName, job_title: f.jobTitle, linkedin: c.linkedinUrl ?? undefined }).filter(([, v]) => v)
    );
    const { id } = await createLeadRecord(db, { firstName, email: c.email, sourceLabel: "Lemlist", customFields: custom, actorId: me?.id ?? null, verifiedPhone: f.phone || null });
    return { leadId: id, existed: false };
  });
}

/** Copies a CRM lead into lemlist as a contact — fills only what lemlist doesn't already hold. */
export async function copyLeadToLemlist(leadId: string): Promise<Result<{ contactId: string; created: boolean }>> {
  return runLemlist("Member", a("lemlist.lead_copied_out", `Copied CRM lead ${leadId} to lemlist`, { leadId }), [], async () => {
    if (!hasDb()) throw new Error("No database connected.");
    const [l] = await getDb().select().from(leads).where(eq(leads.id, leadId)).limit(1);
    if (!l) throw new Error("Lead not found.");
    const cf = (l.customFields as Record<string, string> | null) ?? {};
    const r = await R.upsertContact(
      {
        email: l.email ?? undefined,
        firstName: l.firstName,
        lastName: cf.last_name,
        jobTitle: cf.job_title,
        phone: l.verifiedPhone ?? undefined,
        linkedinUrl: cf.linkedin,
        companyName: cf.organisation,
      },
      "fillEmptyOnly"
    );
    return { contactId: r.id, created: r.created };
  });
}

export async function newList(entity: "contacts" | "companies", name: string): Promise<Result<R.CrmList>> {
  return runLemlist("Member", a("lemlist.list_created", `Created lemlist ${entity} list "${name.trim()}"`, { entity }), PATHS, () => R.createList(entity, name));
}

export async function changeListMembers(entity: "contacts" | "companies", listId: string, ids: string[], remove: boolean): Promise<Result<{ added: number; removed: number }>> {
  return runLemlist("Member", a(remove ? "lemlist.list_removed" : "lemlist.list_added", `${remove ? "Removed" : "Added"} ${ids.length} ${entity} ${remove ? "from" : "to"} list ${listId}`, { entity, listId, count: ids.length }), PATHS, () => R.setListMembers(entity, listId, ids, remove));
}

export async function pushToCrm(entity: "contacts" | "companies", mode: "create" | "connect", target: { ids?: string[]; listId?: string }, asLead = false): Promise<Result<R.PushResult>> {
  return runLemlist("Manager", a("lemlist.crm_push", `${mode === "create" ? "Pushed" : "Connected"} lemlist ${entity} to the external CRM`, { entity, mode, count: target.ids?.length, listId: target.listId }), PATHS, () => R.pushToExternalCrm(entity, mode, target, asLead));
}

export async function removeRecord(entity: "contact" | "company", id: string, force = false): Promise<Result> {
  return runLemlist("Admin", a(`lemlist.${entity}_deleted`, `Deleted lemlist ${entity} ${id}`, { id, force }), PATHS, async () => {
    await (entity === "contact" ? R.deleteContact(id) : R.deleteCompany(id, force));
    return null;
  });
}

export async function mergeRecords(entity: "contacts" | "companies", primaryId: string, others: string[]): Promise<Result<{ mergedIds: string[]; remainingIds: string[] }>> {
  return runLemlist("Admin", a("lemlist.merged", `Merged ${others.length} lemlist ${entity} into ${primaryId}`, { entity, primaryId, others }), PATHS, () =>
    entity === "contacts" ? R.mergeContacts(primaryId, others) : R.mergeCompanies(primaryId, others)
  );
}

export async function saveCustomField(f: Parameters<typeof R.saveField>[0]): Promise<Result<{ created: boolean }>> {
  return runLemlist("Admin", a("lemlist.field_saved", `Saved lemlist ${f.entity} field ${f.name}`, { ...f }), PATHS, () => R.saveField(f));
}

export async function removeCustomField(entity: "contact" | "company", name: string): Promise<Result> {
  return runLemlist("Admin", a("lemlist.field_deleted", `Deleted lemlist ${entity} field ${name}`, { entity, name }), PATHS, async () => (await R.deleteField(entity, name), null));
}

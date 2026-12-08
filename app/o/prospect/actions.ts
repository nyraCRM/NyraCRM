"use server";
/* Prospecting, enrichment, contact sourcing and Signal Agent actions (Phase 8 of
   docs/lemlist-parity.md). Roles per lib/lemlist/guard.ts: anything that spends lemlist credits —
   enrichment, contact sourcing, pushing external signals — and anything that starts monitoring or
   campaign triggers needs Manager, with the UI showing credits left first; saving searches,
   personas, marking signals and copying people in are Member edits; deletes and enrichment
   provider/waterfall changes are Admin. */
import { ilike } from "drizzle-orm";
import { runLemlist, type Result } from "@/lib/lemlist/guard";
import { getCurrentUser } from "@/lib/auth/dal";
import { hasDb, getDb } from "@/lib/db/client";
import { leads } from "@/lib/db/schema";
import { createLeadRecord, updateLeadRecord } from "@/lib/db/leads-write";
import { upsertContact } from "@/lib/lemlist/crm";
import { getCredits } from "@/lib/lemlist/team";
import * as P from "@/lib/lemlist/prospecting";

const a = (action: string, summary: string, meta: Record<string, unknown> = {}) => ({ action, entityType: "lemlist", summary, meta });

export async function loadCredits(): Promise<Result<number>> {
  return runLemlist("Read-only", null, [], async () => (await getCredits()).total);
}

export async function runPeopleSearch(mode: P.DbMode, filters: P.DbFilter[], page: number, search?: string): Promise<Result<{ people?: P.Person[]; companies?: P.DbCompany[]; total: number }>> {
  return runLemlist("Read-only", null, [], async () => (mode === "leads" ? P.searchPeople(filters, page, 25, search) : P.searchDbCompanies(filters, page, 25)));
}

export async function loadFilterDefs(mode: P.DbMode): Promise<Result<P.DbFilterDef[]>> {
  return runLemlist("Read-only", null, [], () => P.listDbFilters(mode));
}

export async function saveDbSearch(s: { id?: string; name: string; mode: P.DbMode; filters: P.DbFilter[] }): Promise<Result<{ id: string }>> {
  return runLemlist("Member", a("lemlist.search_saved", `Saved people search "${s.name.trim()}"`, { mode: s.mode }), ["/o/prospect"], () => P.saveSearch(s));
}

export async function removeDbSearch(id: string): Promise<Result> {
  return runLemlist("Admin", a("lemlist.search_deleted", `Deleted saved search ${id}`, { id }), ["/o/prospect"], async () => (await P.deleteSavedSearch(id), null));
}

export async function savePersona(p: { name: string; mode: P.DbMode; filters: P.DbFilter[] }): Promise<Result<{ id: string }>> {
  return runLemlist("Member", a("lemlist.persona_created", `Created persona "${p.name.trim()}"`, { mode: p.mode }), ["/o/prospect"], () => P.createPersona(p));
}

export async function removePersona(id: string): Promise<Result> {
  return runLemlist("Admin", a("lemlist.persona_deleted", `Deleted persona ${id}`, { id }), ["/o/prospect"], async () => (await P.deletePersona(id), null));
}

/** Copies database people into lemlist contacts (no credits). */
export async function addPeopleToLemlist(people: P.Person[]): Promise<Result<{ added: number; skipped: number }>> {
  return runLemlist("Member", a("lemlist.people_added", `Added ${people.length} database people to lemlist contacts`, { count: people.length }), [], async () => {
    let added = 0;
    let skipped = 0;
    for (const p of people.slice(0, 100)) {
      if (!p.linkedinUrl) {
        skipped++;
        continue;
      }
      const [first, ...rest] = p.name.split(" ");
      await upsertContact({ linkedinUrl: p.linkedinUrl, firstName: first, lastName: rest.join(" ") || undefined, jobTitle: p.title ?? undefined, companyName: p.company ?? undefined, companyDomain: p.companyDomain ?? undefined }, "fillEmptyOnly");
      added++;
    }
    return { added, skipped };
  });
}

/** Creates CRM leads from database people (no credits; emails come later from enrichment). */
export async function createLeadsFromPeople(people: P.Person[]): Promise<Result<{ created: number }>> {
  return runLemlist("Member", a("lemlist.people_to_leads", `Created CRM leads from ${people.length} database people`, { count: people.length }), ["/o/leads"], async () => {
    if (!hasDb()) throw new Error("No database connected.");
    const me = await getCurrentUser().catch(() => null);
    let created = 0;
    for (const p of people.slice(0, 100)) {
      const [first, ...rest] = p.name.split(" ");
      await createLeadRecord(getDb(), {
        firstName: first || "Unknown",
        sourceLabel: "Lemlist database",
        actorId: me?.id ?? null,
        customFields: Object.fromEntries(Object.entries({ last_name: rest.join(" "), job_title: p.title, organisation: p.company, linkedin: p.linkedinUrl, website: p.companyDomain }).filter(([, v]) => v)),
      });
      created++;
    }
    return { created };
  });
}

export async function startEnrichment(input: P.EnrichInput, kinds: P.EnrichKind[]): Promise<Result<{ id: string }>> {
  return runLemlist("Manager", a("lemlist.enrich_started", `Started a lemlist enrichment (${kinds.join(", ")})`, { kinds }), [], () => P.enrich(input, kinds));
}

export async function startBulkEnrichment(people: P.Person[], kinds: P.EnrichKind[]): Promise<Result<{ queued: number; failed: number; ids: string[] }>> {
  return runLemlist("Manager", a("lemlist.enrich_bulk", `Started ${people.length} lemlist enrichments (${kinds.join(", ")})`, { kinds, count: people.length }), [], async () => {
    const r = await P.enrichBulk(people.filter((p) => p.linkedinUrl).map((p) => ({ input: { linkedinUrl: p.linkedinUrl! }, kinds, metadata: p.id })));
    return { queued: r.filter((x) => x.id).length, failed: r.filter((x) => x.error).length, ids: r.flatMap((x) => (x.id ? [x.id] : [])) };
  });
}

export async function readEnrichment(id: string): Promise<Result<P.EnrichResult>> {
  return runLemlist("Read-only", null, [], () => P.getEnrichment(id));
}

/** Writes what an enrichment found onto a CRM lead (matched by id). */
export async function saveEnrichmentToLead(leadId: string, found: { email?: string | null; phone?: string | null }): Promise<Result> {
  return runLemlist("Member", a("lemlist.enrich_saved", `Saved lemlist enrichment results to lead ${leadId}`, { leadId }), [`/o/leads/${leadId}`], async () => {
    if (!hasDb()) throw new Error("No database connected.");
    await updateLeadRecord(getDb(), leadId, { ...(found.email ? { verifiedEmail: found.email } : {}), ...(found.phone ? { verifiedPhone: found.phone } : {}), enrichmentStatus: "Enriched", enrichmentSource: "Lemlist" });
    return null;
  });
}

export async function findLeadByEmail(email: string): Promise<Result<string | null>> {
  return runLemlist("Read-only", null, [], async () => {
    if (!hasDb()) return null;
    const [r] = await getDb().select({ id: leads.id }).from(leads).where(ilike(leads.email, email)).limit(1);
    return r?.id ?? null;
  });
}

export async function setWaterfall(id: string, providers: { id: string; enabled: boolean }[]): Promise<Result> {
  return runLemlist("Admin", a("lemlist.waterfall_updated", `Changed enrichment waterfall ${id}`, { id, providers }), ["/admin/integrations/lemlist/enrichment"], async () => (await P.updateWaterfall(id, providers), null));
}

export async function resetWaterfallTo(id: "default_email" | "default_phone"): Promise<Result> {
  return runLemlist("Admin", a("lemlist.waterfall_reset", `Reset enrichment waterfall ${id}`, { id }), ["/admin/integrations/lemlist/enrichment"], async () => (await P.resetWaterfall(id), null));
}

export async function dropProvider(id: string): Promise<Result> {
  return runLemlist("Admin", a("lemlist.provider_disconnected", `Disconnected enrichment provider ${id}`, { id }), ["/admin/integrations/lemlist/enrichment"], async () => (await P.disconnectProvider(id), null));
}

/* ---------------------------------------------------------------- contact sourcing */

export async function sourceCommittee(companyId: string, overwrite: boolean): Promise<Result<{ runId: string | null; error: string | null }>> {
  return runLemlist("Manager", a("lemlist.sourcing_started", `Started AI contact sourcing for ${companyId}`, { companyId }), [], async () => {
    const r = await P.startSourcing([companyId], overwrite);
    return { runId: r.started[0]?.runId ?? null, error: r.errors[0]?.message ?? null };
  });
}

export async function readSourcing(companyId: string): Promise<Result<P.SourcingRun | null>> {
  return runLemlist("Read-only", null, [], () => P.getSourcing({ companyId }));
}

export async function addSourced(leadId: string, companyId: string, findEmail: boolean): Promise<Result> {
  return runLemlist(findEmail ? "Manager" : "Member", a("lemlist.sourced_added", `Added a sourced contact to ${companyId}`, { leadId, companyId, findEmail }), [], async () => (await P.addSourcedContact(leadId, companyId, { findEmail }), null));
}

/* ---------------------------------------------------------------- signal agents */

export async function newAgent(input: P.AgentInput): Promise<Result<P.SignalAgent>> {
  return runLemlist("Manager", a("lemlist.agent_created", `Created signal agent "${input.name.trim()}"`, { type: input.type }), ["/o/signals"], () => P.createAgent(input));
}

export async function toggleAgent(id: string, activate: boolean): Promise<Result> {
  return runLemlist("Manager", a(activate ? "lemlist.agent_on" : "lemlist.agent_off", `${activate ? "Activated" : "Paused"} signal agent ${id}`, { id }), ["/o/signals"], async () => (await P.updateAgent(id, { activate }), null));
}

export async function removeAgent(id: string): Promise<Result> {
  return runLemlist("Admin", a("lemlist.agent_deleted", `Deleted signal agent ${id}`, { id }), ["/o/signals"], async () => (await P.deleteAgent(id), null));
}

export async function markSignalsAs(ids: string[], status: "handled" | "ignored"): Promise<Result<{ updated: number }>> {
  return runLemlist("Member", a("lemlist.signals_marked", `Marked ${ids.length} signal(s) ${status}`, { count: ids.length, status }), ["/o/signals"], async () => ({ updated: await P.markSignals(ids, status) }));
}

export async function pushSignal(agentId: string, s: Parameters<typeof P.pushExternalSignal>[1]): Promise<Result<{ status: string; reason: string | null; creditsConsumed: number }>> {
  return runLemlist("Manager", a("lemlist.signal_pushed", `Pushed an external signal to agent ${agentId}`, { agentId }), ["/o/signals"], () => P.pushExternalSignal(agentId, s));
}

export async function watchCrmLists(agentId: string, crmListIds: string[]): Promise<Result> {
  return runLemlist("Manager", a("lemlist.agent_crm_lists", `Pointed signal agent ${agentId} at ${crmListIds.length} CRM list(s)`, { agentId, crmListIds }), ["/o/signals"], async () => (await P.monitorCrmLists(agentId, crmListIds), null));
}

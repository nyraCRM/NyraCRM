"use server";
/* Deal-mode create + owner actions. Each: needDb() demo guard → auth (role + ownership) → write →
   audit. Ownership rule: Members edit only records they own; Managers/Admins edit any (rbac.ts).
   The account "owns" its book — contacts/opportunities mirror the account owner. */
import { revalidatePath } from "next/cache";
import { eq, and, inArray, isNull } from "drizzle-orm";
import { hasDb, getDb } from "@/lib/db/client";
import { CURRENCIES, getDefaultCurrency, getCurrentClosedWonEditorUserId } from "@/lib/db/org-settings";
import { notifyOwnerAssigned, notifyApproval, listApproverIds } from "@/lib/db/notifications";
import {
  getPendingApproval,
  findMatchingProcess,
  submitApprovalRequest,
  decideApprovalRequest,
  recallApprovalRequest,
} from "@/lib/db/approvals";
import { runWorkflowRules } from "@/lib/db/workflow-rules";
import { runValidationRules } from "@/lib/db/validation-rules";
import { getCurrentUser } from "@/lib/auth/dal";
import { canWrite, canEditAny, canEditRecord, isAdmin, isSystemLocked, atLeast } from "@/lib/auth/rbac";
import type { Role } from "@/lib/auth/config";
import { logAudit } from "@/lib/audit";
import { validateTransition, buildOpportunityStageRules } from "@/lib/pipeline/transitions";
import { listStageRows } from "@/lib/db/opportunity-stages";
import { listFieldDefs, parseCustomFields, RESERVED_FIELD_KEYS } from "@/lib/db/custom-fields";
import { accounts, contacts, opportunities, opportunityContacts, opportunityStages, statusChangeLogs, interactions, products, approvalRequests } from "@/lib/db/schema";
import { setOpportunityProducts } from "@/lib/db/opportunity-products";
import {
  createAccountRecord,
  createContactRecord,
  createOpportunityRecord,
  addOpportunityContactLink,
  setOpportunityPrimaryContact,
  removeOpportunityContactLink,
  createQuoteRecord,
  createMsaRecord,
  updateAccountRecord,
  updateContactRecord,
  updateOpportunityRecord,
  setAccountOwner,
  bulkSetContactOwner,
  bulkSetOpportunityOwner,
  softDeleteContactRecord,
  softDeleteAccountRecord,
  softDeleteOpportunityRecord,
  findAccountByDomain,
  findContactByEmail,
} from "@/lib/db/deals-write";
import { emitWebhook } from "@/lib/webhooks/outbound";
import { logManualInteraction, updateManualInteraction, deleteManualInteraction, type ActivityType, type ActivityDirection } from "@/lib/db/interactions-write";
import { createAttachment, deleteAttachment, ATTACHMENT_CATEGORIES, type AttachmentKind, type AttachmentCategory } from "@/lib/db/attachments";
import { prospeoConfigured, enrichPerson, enrichPersonByEmail, ProspeoError } from "@/lib/prospeo/client";
import { mapProspeoToContactFields, type MappedContactFields } from "@/lib/prospeo/mapContact";
import { lushaConfigured, enrichPersonByNameAndCompany as lushaEnrichByNameAndCompany, LushaError } from "@/lib/lusha/client";
import { mapLushaToContactFields } from "@/lib/lusha/mapContact";
import { pdlConfigured, enrichCompany, PDLError } from "@/lib/pdl/client";
import { mapPDLToAccountFields, type MappedAccountFields } from "@/lib/pdl/mapAccount";

export type Duplicate = { label: string; href: string };
export type Result = { ok: true; message?: string } | { ok: false; error: string; duplicate?: Duplicate };

export type EnrichContactResult =
  | { ok: true; found: true; fields: MappedContactFields }
  | { ok: true; found: false }
  | { ok: false; error: string };

export type EnrichAccountResult =
  | { ok: true; found: true; fields: MappedAccountFields }
  | { ok: true; found: false }
  | { ok: false; error: string };

function needDb(): Result | null {
  return hasDb() ? null : { ok: false, error: "Connect a database to create records." };
}
async function actor() {
  return getCurrentUser().catch(() => null);
}
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
function num(fd: FormData, k: string): number | null {
  const v = str(fd, k);
  if (!v) return null;
  const n = Number(v.replace(/[£$€,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n) : null;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function accOwner(db: any, id: string): Promise<string | null> {
  const [a] = await db.select({ ownerId: accounts.ownerId }).from(accounts).where(eq(accounts.id, id)).limit(1);
  return a?.ownerId ?? null;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function oppOwner(db: any, id: string): Promise<string | null> {
  const [o] = await db.select({ ownerId: opportunities.ownerId }).from(opportunities).where(eq(opportunities.id, id)).limit(1);
  return o?.ownerId ?? null;
}
type Gate = {
  ownerId: string | null;
  createdBy: string | null;
  /** M168 — set only by oppGate (undefined for acc/contactGate, which have no stage of their
   *  own). "closed_won" triggers beginBubbleEdit's named-editor lock below. */
  stageSystemRole?: string | null;
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function accGate(db: any, id: string): Promise<Gate | null> {
  const [a] = await db.select({ ownerId: accounts.ownerId, createdBy: accounts.createdBy }).from(accounts).where(eq(accounts.id, id)).limit(1);
  return a ?? null;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function contactGate(db: any, id: string): Promise<Gate | null> {
  const [c] = await db.select({ ownerId: contacts.ownerId, createdBy: contacts.createdBy }).from(contacts).where(eq(contacts.id, id)).limit(1);
  return c ?? null;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function oppGate(db: any, id: string): Promise<Gate | null> {
  const [o] = await db
    .select({ ownerId: opportunities.ownerId, createdBy: opportunities.createdBy, stageSystemRole: opportunityStages.systemRole })
    .from(opportunities)
    .leftJoin(opportunityStages, eq(opportunities.stageId, opportunityStages.id))
    .where(eq(opportunities.id, id))
    .limit(1);
  return o ?? null;
}

/** Shared setup for every per-card inline-edit action in this file (see
 *  components/crm/EditableCard.tsx) — DB/session/canWrite gates, the record's owner + lock check.
 *  `gate` is one of accGate/contactGate/oppGate above. Mirrors app/o/leads/actions.ts's
 *  beginLeadEdit. */
async function beginBubbleEdit(
  id: string,
  gate: (db: ReturnType<typeof getDb>, id: string) => Promise<Gate | null>,
  notFoundError: string
): Promise<{ ok: true; u: NonNullable<Awaited<ReturnType<typeof actor>>> } | { ok: false; error: string }> {
  if (!hasDb()) return { ok: false, error: "Connect a database to edit records." };
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot edit records." };
  const db = getDb();
  const record = await gate(db, id);
  if (!record) return { ok: false, error: notFoundError };
  if (!canEditRecord(u.role, u.id, record.ownerId)) return { ok: false, error: "You don't have permission to edit this record." };
  if (isSystemLocked(record.createdBy, u.role)) return { ok: false, error: "This record was created automatically (no signed-in actor) — only an Admin can edit it." };
  // M168 — Sachin/Rakesh review item 15: once an opportunity is Closed Won, only the org's one
  // named editor (Settings -> Closed Won editor) may keep editing it; unset defaults to
  // Admin-only. Every per-bubble opportunity edit (including custom fields via saveBubbleFields)
  // routes through here, so this is the single chokepoint for the lock.
  if (record.stageSystemRole === "closed_won" && !isAdmin(u.role)) {
    const editorId = await getCurrentClosedWonEditorUserId();
    if (u.id !== editorId) return { ok: false, error: "This deal is Closed Won and locked. Only the designated editor (Settings) can change it." };
  }
  return { ok: true, u };
}

/** Shared "Created date" gate for the three edit actions below — same rule as leads: only Admins
 *  may change it, checked here (not just via the edit form's disabled input) so a client-side
 *  bypass can't sneak it through. */
function parseCreatedAtEdit(fd: FormData, role: Role): { ok: true; value?: Date } | { ok: false; error: string } {
  const s = str(fd, "createdAt");
  if (!s) return { ok: true };
  if (!isAdmin(role)) return { ok: false, error: "Only Admins can edit the created date." };
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return { ok: false, error: "Invalid created date." };
  return { ok: true, value: d };
}

const ACTIVITY_TYPES = new Set(["call", "email", "meeting", "note", "sms"]);
function parseActivityFields(fd: FormData): { ok: true; type: ActivityType; direction: ActivityDirection; occurredAt: Date } | { ok: false; error: string } {
  const type = str(fd, "type");
  if (!type || !ACTIVITY_TYPES.has(type)) return { ok: false, error: "Pick an activity type." };
  const occurredAtStr = str(fd, "occurredAt");
  const occurredAt = occurredAtStr ? new Date(occurredAtStr) : new Date();
  if (Number.isNaN(occurredAt.getTime())) return { ok: false, error: "Invalid date." };
  const direction: ActivityDirection = str(fd, "direction") === "inbound" ? "inbound" : "outbound";
  return { ok: true, type: type as ActivityType, direction, occurredAt };
}

export async function createAccount(fd: FormData): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot create records." };
  const name = str(fd, "name");
  if (!name) return { ok: false, error: "Company name is required." };
  // Members always own what they create; Managers/Admins may assign to another member.
  const requested = str(fd, "ownerId");
  const ownerId = requested && canEditAny(u.role) ? requested : u.id;
  try {
    const db = getDb();
    const domain = str(fd, "domain");
    if (domain && str(fd, "force") !== "1") {
      const dupe = await findAccountByDomain(db, domain);
      if (dupe) {
        return {
          ok: false,
          error: `An account with this domain already exists: ${dupe.name}.`,
          duplicate: { label: dupe.name, href: `/d/accounts/${dupe.id}` },
        };
      }
    }
    const cf = parseCustomFields(fd, await listFieldDefs(db, "account"), "account", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "account", null, { ...cf.values, lifecycleStatus: str(fd, "lifecycleStatus") });
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    const { id } = await createAccountRecord(db, {
      name, domain, lifecycleStatus: str(fd, "lifecycleStatus"), ownerId,
      customFields: cf.values,
    }, u.id);
    await logAudit(db, { actorId: u.id, action: "account.created", entityType: "account", entityId: id, summary: `Created account ${name}` });
    revalidatePath("/d/accounts");
    return { ok: true, message: `Added ${name}.` };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export async function updateAccount(id: string, fd: FormData): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot edit records." };
  const name = str(fd, "name");
  if (!name) return { ok: false, error: "Company name is required." };
  try {
    const db = getDb();
    const gate = await accGate(db, id);
    if (!gate) return { ok: false, error: "Account not found." };
    if (!canEditRecord(u.role, u.id, gate.ownerId)) {
      return { ok: false, error: "You don't have permission to edit this account." };
    }
    // Still reachable via EnrichAccount even though the plain "Edit" button is gone — a
    // system-created account needs the same lock here as every EditableCard bubble.
    if (isSystemLocked(gate.createdBy, u.role)) {
      return { ok: false, error: "This account was created automatically (no signed-in actor) — only an Admin can edit it." };
    }
    const createdAt = parseCreatedAtEdit(fd, u.role);
    if (!createdAt.ok) return createdAt;
    // M135 — same "only fire on an actual transition" guard updateAccountDetails has; this is the
    // other real write path that can change lifecycleStatus (via EnrichAccount).
    const [before] = await db.select({ lifecycleStatus: accounts.lifecycleStatus }).from(accounts).where(eq(accounts.id, id)).limit(1);
    // sector/hq/fit_score/linkedin_company_page are RESERVED — this form never renders inputs for
    // them (they're edited via EnrichAccount's own dedicated fields instead) — excluding their
    // defs here keeps parseCustomFields from reading "no input" as "clear it", now that the write
    // layer merges by key instead of replacing the whole customFields column.
    const accountDefs = (await listFieldDefs(db, "account")).filter((d) => !RESERVED_FIELD_KEYS.account.has(d.key));
    const cf = parseCustomFields(fd, accountDefs, "account", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const lifecycleStatus = str(fd, "lifecycleStatus");
    const validation = await runValidationRules(db, "account", id, { ...cf.values, lifecycleStatus });
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateAccountRecord(db, id, {
      name, domain: str(fd, "domain"), lifecycleStatus,
      customFields: cf.values, createdAt: createdAt.value,
    });
    await logAudit(db, { actorId: u.id, action: "account.updated", entityType: "account", entityId: id, summary: `Updated account ${name}` });
    if (lifecycleStatus && before && lifecycleStatus !== before.lifecycleStatus) {
      await runWorkflowRules(db, {
        entityType: "account", toStatus: lifecycleStatus, entityId: id,
        ownerId: gate.ownerId, recordLabel: name, href: `/d/accounts/${id}`, actorId: u.id,
      });
    }
    revalidatePath(`/d/accounts/${id}`);
    revalidatePath("/d/accounts");
    return { ok: true, message: `Saved ${name}.` };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** "Details" card (components/crm/EditableCard.tsx) — name/domain/lifecycleStatus are typed
 *  columns; sector/hq/linkedin_company_page are RESERVED customFields keys with their own
 *  dedicated inputs here (not the generic Additional Details path) — same fields EnrichAccount
 *  already writes, just via this card's own smaller form instead of a PDL lookup. */
export async function updateAccountDetails(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, accGate, "Account not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  const name = str(fd, "name");
  if (!name) return { ok: false, error: "Company name is required." };
  try {
    const db = getDb();
    // M135 — fetched before the write so the workflow-rules call below only fires on a genuine
    // lifecycleStatus change, the same "only on an actual transition" guard
    // updateOpportunityStage already has for Opportunity stage.
    const [before] = await db.select({ lifecycleStatus: accounts.lifecycleStatus, ownerId: accounts.ownerId }).from(accounts).where(eq(accounts.id, id)).limit(1);
    // M127: must match app/d/accounts/[id]/page.tsx's detailsFieldDefs exactly — a field this
    // action doesn't know about but the page rendered an input for would get silently dropped.
    const reservedDefs = (await listFieldDefs(db, "account")).filter((d) => RESERVED_FIELD_KEYS.account.has(d.key) || d.section === "account.details");
    const cf = parseCustomFields(fd, reservedDefs, "account", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const lifecycleStatus = str(fd, "lifecycleStatus");
    const validation = await runValidationRules(db, "account", id, { ...cf.values, lifecycleStatus });
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateAccountRecord(db, id, { name, domain: str(fd, "domain"), lifecycleStatus, customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: "account.updated", entityType: "account", entityId: id, summary: `Updated ${name}'s details` });
    if (lifecycleStatus && before && lifecycleStatus !== before.lifecycleStatus) {
      await runWorkflowRules(db, {
        entityType: "account", toStatus: lifecycleStatus, entityId: id,
        ownerId: before.ownerId, recordLabel: name, href: `/d/accounts/${id}`, actorId: u.id,
      });
    }
    revalidatePath(`/d/accounts/${id}`);
    revalidatePath("/d/accounts");
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** "Additional details" card — every account custom field except the RESERVED ones (Details owns
 *  those). Admin-only "Created date" edit lives here too since Additional Details is the closest
 *  remaining bubble to where it used to be on the old modal. */
export async function updateAccountAdditionalDetails(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, accGate, "Account not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  const createdAt = parseCreatedAtEdit(fd, u.role);
  if (!createdAt.ok) return createdAt;
  try {
    const db = getDb();
    // M127/M154: must match app/d/accounts/[id]/page.tsx's additionalDetailsFields exactly.
    const ACCOUNT_ADDITIVE_SECTIONS = new Set(["account.details", "account.activity", "account.contacts", "account.opportunities", "account.timeline"]);
    const accountDefs = (await listFieldDefs(db, "account")).filter(
      (d) => !RESERVED_FIELD_KEYS.account.has(d.key) && (!d.section || !ACCOUNT_ADDITIVE_SECTIONS.has(d.section))
    );
    const cf = parseCustomFields(fd, accountDefs, "account", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "account", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateAccountRecord(db, id, { customFields: cf.values, createdAt: createdAt.value });
    await logAudit(db, { actorId: u.id, action: "account.updated", entityType: "account", entityId: id, summary: "Updated additional details" });
    revalidatePath(`/d/accounts/${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** M154 — Activity/Contacts/Opportunities/Timeline cards' admin-assigned extra fields. Each card's
 *  own fixed content (tile counts, the contacts/opportunities list, the timeline log) is unrelated
 *  and untouched here; this only ever writes fields pointed at that card's section, same additive
 *  mechanism as updateOpportunityActivityFields etc. */
export async function updateAccountActivityFields(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, accGate, "Account not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  try {
    const db = getDb();
    const defs = (await listFieldDefs(db, "account")).filter((d) => d.section === "account.activity");
    const cf = parseCustomFields(fd, defs, "account", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "account", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateAccountRecord(db, id, { customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: "account.updated", entityType: "account", entityId: id, summary: "Updated Activity fields" });
    revalidatePath(`/d/accounts/${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export async function updateAccountContactsFields(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, accGate, "Account not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  try {
    const db = getDb();
    const defs = (await listFieldDefs(db, "account")).filter((d) => d.section === "account.contacts");
    const cf = parseCustomFields(fd, defs, "account", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "account", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateAccountRecord(db, id, { customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: "account.updated", entityType: "account", entityId: id, summary: "Updated Contacts fields" });
    revalidatePath(`/d/accounts/${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export async function updateAccountOpportunitiesFields(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, accGate, "Account not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  try {
    const db = getDb();
    const defs = (await listFieldDefs(db, "account")).filter((d) => d.section === "account.opportunities");
    const cf = parseCustomFields(fd, defs, "account", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "account", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateAccountRecord(db, id, { customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: "account.updated", entityType: "account", entityId: id, summary: "Updated Opportunities fields" });
    revalidatePath(`/d/accounts/${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export async function updateAccountTimelineFields(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, accGate, "Account not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  try {
    const db = getDb();
    const defs = (await listFieldDefs(db, "account")).filter((d) => d.section === "account.timeline");
    const cf = parseCustomFields(fd, defs, "account", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "account", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateAccountRecord(db, id, { customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: "account.updated", entityType: "account", entityId: id, summary: "Updated Timeline fields" });
    revalidatePath(`/d/accounts/${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** Manually log a call/email/meeting/note against an account — as opposed to the webhook-driven
 *  paths (lib/dialer/ingest.ts, lib/lemlist/ingest.ts) that create interactions automatically. */
export async function logAccountActivity(accountId: string, fd: FormData): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot log activity." };
  const activity = parseActivityFields(fd);
  if (!activity.ok) return activity;
  try {
    const db = getDb();
    if (!canEditRecord(u.role, u.id, await accOwner(db, accountId))) {
      return { ok: false, error: "You don't have permission to log activity on this account." };
    }
    await logManualInteraction(db, {
      type: activity.type, direction: activity.direction, occurredAt: activity.occurredAt,
      subject: str(fd, "subject"), body: str(fd, "body"), accountId,
    });
    await logAudit(db, { actorId: u.id, action: "account.activity_logged", entityType: "account", entityId: accountId, summary: `Logged a ${activity.type}` });
    revalidatePath(`/d/accounts/${accountId}`);
    return { ok: true, message: "Logged." };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** Edit a manually-logged account activity entry — gated the same way as logging one. */
export async function updateAccountActivity(accountId: string, interactionId: string, fd: FormData): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot edit activity." };
  const activity = parseActivityFields(fd);
  if (!activity.ok) return activity;
  try {
    const db = getDb();
    if (!canEditRecord(u.role, u.id, await accOwner(db, accountId))) {
      return { ok: false, error: "You don't have permission to edit activity on this account." };
    }
    const [existing] = await db.select().from(interactions).where(eq(interactions.id, interactionId)).limit(1);
    if (!existing || existing.accountId !== accountId) return { ok: false, error: "Activity not found." };
    const result = await updateManualInteraction(db, interactionId, {
      type: activity.type, direction: activity.direction, occurredAt: activity.occurredAt,
      subject: str(fd, "subject"), body: str(fd, "body"),
    });
    if (!result) return { ok: false, error: "Only manually logged activity can be edited." };
    await logAudit(db, { actorId: u.id, action: "account.activity_updated", entityType: "account", entityId: accountId, summary: "Edited an activity entry" });
    revalidatePath(`/d/accounts/${accountId}`);
    return { ok: true, message: "Saved." };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** Delete a manually-logged account activity entry — same gating as updateAccountActivity. */
export async function deleteAccountActivity(accountId: string, interactionId: string): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot delete activity." };
  try {
    const db = getDb();
    if (!canEditRecord(u.role, u.id, await accOwner(db, accountId))) {
      return { ok: false, error: "You don't have permission to delete activity on this account." };
    }
    const [existing] = await db.select().from(interactions).where(eq(interactions.id, interactionId)).limit(1);
    if (!existing || existing.accountId !== accountId) return { ok: false, error: "Activity not found." };
    const deleted = await deleteManualInteraction(db, interactionId);
    if (!deleted) return { ok: false, error: "Only manually logged activity can be deleted." };
    await logAudit(db, { actorId: u.id, action: "account.activity_deleted", entityType: "account", entityId: accountId, summary: "Deleted an activity entry" });
    revalidatePath(`/d/accounts/${accountId}`);
    return { ok: true, message: "Deleted." };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** Read-only — resolves Prospeo fields for pre-fill (mirrors app/o/leads/actions.ts's
 *  enrichLeadByEmail). Gated on the account too (not just canWrite) so a rep can't burn a Prospeo
 *  credit enriching a contact for an account they don't own — createContact re-checks this same
 *  gate independently at actual write time. */
export async function enrichContactByEmail(accountId: string, email: string): Promise<EnrichContactResult> {
  if (!(await prospeoConfigured())) return { ok: false, error: "Prospeo isn't connected — ask an admin to configure it." };
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot enrich contacts." };
  if (!hasDb()) return { ok: false, error: "Connect a database first." };
  try {
    const db = getDb();
    if (!canEditRecord(u.role, u.id, await accOwner(db, accountId))) {
      return { ok: false, error: "You can only enrich contacts for accounts you own." };
    }
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  try {
    const profile = await enrichPersonByEmail(email);
    if (!profile) return { ok: true, found: false };
    return { ok: true, found: true, fields: mapProspeoToContactFields(profile) };
  } catch (e) {
    const message = e instanceof ProspeoError ? e.message : e instanceof Error ? e.message : "Enrichment failed.";
    return { ok: false, error: message };
  }
}

/** Shared lookup + gate for enriching an EXISTING contact (as opposed to enrichContactByEmail
 *  above, which enriches during contact CREATION and so has no contact row yet to own). Reads the
 *  contact's own name and its account's domain server-side rather than trusting client-supplied
 *  values, same reasoning as enrichAccount() below — a rep shouldn't be able to point a vendor
 *  lookup at arbitrary text via a tampered form field. Gated on the CONTACT's own owner (mirrors
 *  updateContact's own ownership gate), not the account's, since a contact can be reassigned
 *  independently of its account. */
async function contactEnrichContext(
  contactId: string,
  u: { role: Role; id: string }
): Promise<{ ok: true; firstName: string; lastName: string; companyWebsite: string } | { ok: false; error: string }> {
  const db = getDb();
  const [row] = await db
    .select({ firstName: contacts.firstName, lastName: contacts.lastName, ownerId: contacts.ownerId, domain: accounts.domain })
    .from(contacts)
    .leftJoin(accounts, eq(contacts.accountId, accounts.id))
    .where(eq(contacts.id, contactId))
    .limit(1);
  if (!row) return { ok: false, error: "Contact not found." };
  if (!canEditRecord(u.role, u.id, row.ownerId)) {
    return { ok: false, error: "You can only enrich contacts you own." };
  }
  if (!row.lastName || !row.domain) {
    return { ok: false, error: "Needs a last name and the account's domain on file to search." };
  }
  return { ok: true, firstName: row.firstName, lastName: row.lastName, companyWebsite: row.domain };
}

async function personEnrichContext(contactId: string, u: { role: Role; id: string }): Promise<{ ok: true; data: Record<string, string> } | { ok: false; error: string }> {
  const [row] = await getDb().select({ firstName: contacts.firstName, lastName: contacts.lastName, email: contacts.email, customFields: contacts.customFields, ownerId: contacts.ownerId, domain: accounts.domain }).from(contacts).leftJoin(accounts, eq(contacts.accountId, accounts.id)).where(eq(contacts.id, contactId)).limit(1);
  if (!row) return { ok: false, error: "Contact not found." };
  if (!canEditRecord(u.role, u.id, row.ownerId)) return { ok: false, error: "You can only enrich contacts you own." };
  const cf = (row.customFields ?? {}) as Record<string, unknown>;
  const data: Record<string, string> = {};
  if (row.email) data.email = row.email;
  if (typeof cf.linkedin === "string" && cf.linkedin.trim()) data.linkedin_url = cf.linkedin.trim();
  if (row.firstName) data.first_name = row.firstName;
  if (row.lastName) data.last_name = row.lastName;
  if (row.domain) data.company_website = row.domain;
  if (!data.email && !data.linkedin_url && !(data.first_name && data.last_name && data.company_website)) return { ok: false, error: "Add an email, LinkedIn URL, or name and account domain first." };
  return { ok: true, data };
}

/** Looks up an existing contact by first name + last name + its account's domain via Prospeo —
 *  the Contact detail page's "Enrich" button, Vendor 1 (mirrors the New Lead modal's two-vendor
 *  name+company flow, applied to a record that already exists instead of one being created).
 *  Read-only — the returned fields only pre-fill the review form; updateContact() re-validates
 *  everything at actual save time. */
export async function enrichContactProspeo(contactId: string): Promise<EnrichContactResult> {
  if (!(await prospeoConfigured())) return { ok: false, error: "Prospeo isn't connected — ask an admin to configure it." };
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot enrich contacts." };
  if (!hasDb()) return { ok: false, error: "Connect a database first." };
  let ctx: Awaited<ReturnType<typeof personEnrichContext>>;
  try {
    ctx = await personEnrichContext(contactId, u);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  if (!ctx.ok) return ctx;
  try {
    const profile = await enrichPerson(ctx.data, "Prospeo");
    if (!profile) return { ok: true, found: false };
    return { ok: true, found: true, fields: mapProspeoToContactFields(profile) };
  } catch (e) {
    const message = e instanceof ProspeoError ? e.message : e instanceof Error ? e.message : "Enrichment failed.";
    return { ok: false, error: message };
  }
}

export async function enrichContactTreg(contactId: string): Promise<EnrichContactResult> {
  const u = await actor();
  if (!u || !canWrite(u.role)) return { ok: false, error: "You cannot enrich contacts." };
  if (!hasDb()) return { ok: false, error: "Connect a database first." };
  try {
    const ctx = await personEnrichContext(contactId, u);
    if (!ctx.ok) return ctx;
    const profile = await enrichPerson(ctx.data, "Treg");
    return profile ? { ok: true, found: true, fields: mapProspeoToContactFields(profile) } : { ok: true, found: false };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Enrichment failed." }; }
}

/** Same as enrichContactProspeo() above, Vendor 2 (Lusha) instead. */
export async function enrichContactLusha(contactId: string): Promise<EnrichContactResult> {
  if (!(await lushaConfigured())) return { ok: false, error: "Lusha isn't connected — ask an admin to configure it." };
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot enrich contacts." };
  if (!hasDb()) return { ok: false, error: "Connect a database first." };
  let ctx: Awaited<ReturnType<typeof contactEnrichContext>>;
  try {
    ctx = await contactEnrichContext(contactId, u);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  if (!ctx.ok) return ctx;
  try {
    const profile = await lushaEnrichByNameAndCompany(ctx.firstName, ctx.lastName, ctx.companyWebsite);
    if (!profile) return { ok: true, found: false };
    return { ok: true, found: true, fields: mapLushaToContactFields(profile) };
  } catch (e) {
    const message = e instanceof LushaError ? e.message : e instanceof Error ? e.message : "Enrichment failed.";
    return { ok: false, error: message };
  }
}

/** Read-only — resolves PDL company fields for an existing account's enrich-preview flow.
 *  Lookup key mirrors convert.ts's own account-resolution order: domain first (the app's natural
 *  dedup key), falling back to name only when there's no domain on file. Gated on account
 *  ownership like enrichContactByEmail above, so a rep can't burn a PDL credit on an account they
 *  don't own. */
export async function enrichAccount(accountId: string): Promise<EnrichAccountResult> {
  if (!(await pdlConfigured())) return { ok: false, error: "PDL isn't connected — ask an admin to configure it." };
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot enrich accounts." };
  if (!hasDb()) return { ok: false, error: "Connect a database first." };
  let account: { name: string; domain: string | null; ownerId: string | null } | undefined;
  try {
    const db = getDb();
    [account] = await db
      .select({ name: accounts.name, domain: accounts.domain, ownerId: accounts.ownerId })
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .limit(1);
    if (!account) return { ok: false, error: "Account not found." };
    if (!canEditRecord(u.role, u.id, account.ownerId)) {
      return { ok: false, error: "You can only enrich accounts you own." };
    }
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  try {
    const profile = await enrichCompany(account.domain ? { domain: account.domain } : { name: account.name });
    if (!profile) return { ok: true, found: false };
    return { ok: true, found: true, fields: mapPDLToAccountFields(profile) };
  } catch (e) {
    const message = e instanceof PDLError ? e.message : e instanceof Error ? e.message : "Enrichment failed.";
    return { ok: false, error: message };
  }
}

export async function createContact(fd: FormData): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot create records." };
  const firstName = str(fd, "firstName");
  const accountId = str(fd, "accountId");
  const email = str(fd, "email");
  if (!firstName) return { ok: false, error: "First name is required." };
  if (!accountId) return { ok: false, error: "Pick an account." };
  // Enforced here (not just client-side) since not every contact originates from the "Add
  // contact" modal's own email-first flow — e.g. a future bulk-import or API path would otherwise
  // slip through with no email at all.
  if (!email) return { ok: false, error: "Email is required." };
  try {
    const db = getDb();
    if (!canEditRecord(u.role, u.id, await accOwner(db, accountId))) {
      return { ok: false, error: "You can only add contacts to accounts you own." };
    }
    if (str(fd, "force") !== "1") {
      const dupe = await findContactByEmail(db, email, accountId);
      if (dupe) {
        return {
          ok: false,
          error: `A contact with this email already exists on this account: ${dupe.firstName}${dupe.lastName ? " " + dupe.lastName : ""}.`,
          duplicate: { label: `${dupe.firstName}${dupe.lastName ? " " + dupe.lastName : ""}`, href: `/d/contacts/${dupe.id}` },
        };
      }
    }
    const cf = parseCustomFields(fd, await listFieldDefs(db, "contact"), "contact", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "contact", null, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    // Prospeo-derived verifiedEmail has no typed column on Contact (unlike Lead) — it's a
    // customFields key by design, matching what lib/db/convert.ts's Lead→Contact path already
    // writes under this exact key. Not a `cf_<key>` form field since there's no admin-defined
    // field def for it to validate against; merged in directly instead.
    const verifiedEmail = str(fd, "verifiedEmail");
    const customFields = verifiedEmail ? { ...cf.values, verifiedEmail } : cf.values;
    const { id } = await createContactRecord(db, {
      firstName, lastName: str(fd, "lastName"), email, accountId,
      customFields,
    }, u.id);
    await logAudit(db, { actorId: u.id, action: "contact.created", entityType: "contact", entityId: id, summary: `Created contact ${firstName}` });
    revalidatePath("/d/contacts");
    revalidatePath(`/d/accounts/${accountId}`);
    return { ok: true, message: `Added ${firstName}.` };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export async function updateContact(id: string, fd: FormData): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot edit records." };
  const firstName = str(fd, "firstName");
  const email = str(fd, "email");
  if (!firstName) return { ok: false, error: "First name is required." };
  if (!email) return { ok: false, error: "Email is required." };
  try {
    const db = getDb();
    const gate = await contactGate(db, id);
    if (!gate) return { ok: false, error: "Contact not found." };
    if (!canEditRecord(u.role, u.id, gate.ownerId)) {
      return { ok: false, error: "You don't have permission to edit this contact." };
    }
    // Still reachable via EnrichContact even though the plain "Edit" button is gone — a
    // system-created contact needs the same lock here as every EditableCard bubble.
    if (isSystemLocked(gate.createdBy, u.role)) {
      return { ok: false, error: "This contact was created automatically (no signed-in actor) — only an Admin can edit it." };
    }
    const createdAt = parseCreatedAtEdit(fd, u.role);
    if (!createdAt.ok) return createdAt;
    // Only last_name is excluded here (it duplicates the typed lastName column and has no input
    // on this form at all — see RESERVED_FIELD_KEYS.contact's own comment) — unlike Account,
    // phone/linkedin DO have inputs on this form (app/d/contacts/[id]/page.tsx's
    // editableFieldDefs), so they must stay in scope or a real edit to them here would silently
    // be dropped by the merge instead of just not-included.
    const contactDefs = (await listFieldDefs(db, "contact")).filter((d) => d.key !== "last_name");
    const cf = parseCustomFields(fd, contactDefs, "contact", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "contact", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateContactRecord(db, id, {
      firstName, lastName: str(fd, "lastName"), email,
      customFields: cf.values, createdAt: createdAt.value,
    });
    await logAudit(db, { actorId: u.id, action: "contact.updated", entityType: "contact", entityId: id, summary: `Updated contact ${firstName}` });
    revalidatePath(`/d/contacts/${id}`);
    revalidatePath("/d/contacts");
    return { ok: true, message: `Saved ${firstName}.` };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** "Contact details" card — firstName/lastName/email are typed columns; phone/linkedin are
 *  RESERVED customFields keys that live in this bubble specifically (they have no typed column of
 *  their own, but also no other card to belong to — same fixed placement as before this rework). */
export async function updateContactDetails(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, contactGate, "Contact not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  const firstName = str(fd, "firstName");
  const email = str(fd, "email");
  if (!firstName) return { ok: false, error: "First name is required." };
  if (!email) return { ok: false, error: "Email is required." };
  try {
    const db = getDb();
    // M127: must match app/d/contacts/[id]/page.tsx's contactDetailsFieldDefs exactly.
    const defs = (await listFieldDefs(db, "contact")).filter((d) => ["phone", "linkedin"].includes(d.key) || d.section === "contact.contact_details");
    const cf = parseCustomFields(fd, defs, "contact", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "contact", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateContactRecord(db, id, { firstName, lastName: str(fd, "lastName"), email, customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: "contact.updated", entityType: "contact", entityId: id, summary: `Updated ${firstName}'s contact details` });
    revalidatePath(`/d/contacts/${id}`);
    revalidatePath("/d/contacts");
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** "Additional details" card — every contact custom field except last_name (dead, see
 *  RESERVED_FIELD_KEYS.contact) and phone/linkedin (Contact details owns those). */
export async function updateContactAdditionalDetails(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, contactGate, "Contact not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  const createdAt = parseCreatedAtEdit(fd, u.role);
  if (!createdAt.ok) return createdAt;
  try {
    const db = getDb();
    const EXCLUDE = new Set(["last_name", "phone", "linkedin"]);
    const normalizesToLinkedin = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "").includes("linkedin");
    const CONTACT_ADDITIVE_SECTIONS = new Set(["contact.contact_details", "contact.activity", "contact.opportunities", "contact.timeline"]);
    // M127/M154: must match app/d/contacts/[id]/page.tsx's additionalDetailsFieldDefs exactly.
    const defs = (await listFieldDefs(db, "contact")).filter(
      (d) =>
        !EXCLUDE.has(d.key) &&
        (!d.section || !CONTACT_ADDITIVE_SECTIONS.has(d.section)) &&
        !normalizesToLinkedin(d.key) &&
        !normalizesToLinkedin(d.label)
    );
    const cf = parseCustomFields(fd, defs, "contact", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "contact", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateContactRecord(db, id, { customFields: cf.values, createdAt: createdAt.value });
    await logAudit(db, { actorId: u.id, action: "contact.updated", entityType: "contact", entityId: id, summary: "Updated additional details" });
    revalidatePath(`/d/contacts/${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** M154 — Activity/Opportunities/Timeline cards' admin-assigned extra fields. Each card's own
 *  fixed content is unrelated and untouched here; this only ever writes fields pointed at that
 *  card's section, same additive mechanism as updateAccountActivityFields etc. */
export async function updateContactActivityFields(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, contactGate, "Contact not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  try {
    const db = getDb();
    const defs = (await listFieldDefs(db, "contact")).filter((d) => d.section === "contact.activity");
    const cf = parseCustomFields(fd, defs, "contact", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "contact", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateContactRecord(db, id, { customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: "contact.updated", entityType: "contact", entityId: id, summary: "Updated Activity fields" });
    revalidatePath(`/d/contacts/${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export async function updateContactOpportunitiesFields(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, contactGate, "Contact not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  try {
    const db = getDb();
    const defs = (await listFieldDefs(db, "contact")).filter((d) => d.section === "contact.opportunities");
    const cf = parseCustomFields(fd, defs, "contact", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "contact", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateContactRecord(db, id, { customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: "contact.updated", entityType: "contact", entityId: id, summary: "Updated Opportunities fields" });
    revalidatePath(`/d/contacts/${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export async function updateContactTimelineFields(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, contactGate, "Contact not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  try {
    const db = getDb();
    const defs = (await listFieldDefs(db, "contact")).filter((d) => d.section === "contact.timeline");
    const cf = parseCustomFields(fd, defs, "contact", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "contact", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateContactRecord(db, id, { customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: "contact.updated", entityType: "contact", entityId: id, summary: "Updated Timeline fields" });
    revalidatePath(`/d/contacts/${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** Manually log a call/email/meeting/note against a contact — as opposed to the webhook-driven
 *  paths (lib/dialer/ingest.ts, lib/lemlist/ingest.ts) that create interactions automatically.
 *  Also stamps the contact's accountId, same as the webhook paths do, so it rolls up onto the
 *  account's timeline too. */
export async function logContactActivity(contactId: string, fd: FormData): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot log activity." };
  const activity = parseActivityFields(fd);
  if (!activity.ok) return activity;
  try {
    const db = getDb();
    const [contact] = await db.select({ ownerId: contacts.ownerId, accountId: contacts.accountId }).from(contacts).where(eq(contacts.id, contactId)).limit(1);
    if (!contact) return { ok: false, error: "Contact not found." };
    if (!canEditRecord(u.role, u.id, contact.ownerId)) {
      return { ok: false, error: "You don't have permission to log activity on this contact." };
    }
    await logManualInteraction(db, {
      type: activity.type, direction: activity.direction, occurredAt: activity.occurredAt,
      subject: str(fd, "subject"), body: str(fd, "body"), contactId, accountId: contact.accountId,
      providerMessageId: str(fd, "providerMessageId"),
    });
    await logAudit(db, { actorId: u.id, action: "contact.activity_logged", entityType: "contact", entityId: contactId, summary: `Logged a ${activity.type}` });
    revalidatePath(`/d/contacts/${contactId}`);
    if (contact.accountId) revalidatePath(`/d/accounts/${contact.accountId}`);
    return { ok: true, message: "Logged." };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** Edit a manually-logged contact activity entry — gated the same way as logging one. */
export async function updateContactActivity(contactId: string, interactionId: string, fd: FormData): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot edit activity." };
  const activity = parseActivityFields(fd);
  if (!activity.ok) return activity;
  try {
    const db = getDb();
    const [contact] = await db.select({ ownerId: contacts.ownerId, accountId: contacts.accountId }).from(contacts).where(eq(contacts.id, contactId)).limit(1);
    if (!contact) return { ok: false, error: "Contact not found." };
    if (!canEditRecord(u.role, u.id, contact.ownerId)) {
      return { ok: false, error: "You don't have permission to edit activity on this contact." };
    }
    const [existing] = await db.select().from(interactions).where(eq(interactions.id, interactionId)).limit(1);
    if (!existing || existing.contactId !== contactId) return { ok: false, error: "Activity not found." };
    const result = await updateManualInteraction(db, interactionId, {
      type: activity.type, direction: activity.direction, occurredAt: activity.occurredAt,
      subject: str(fd, "subject"), body: str(fd, "body"),
    });
    if (!result) return { ok: false, error: "Only manually logged activity can be edited." };
    await logAudit(db, { actorId: u.id, action: "contact.activity_updated", entityType: "contact", entityId: contactId, summary: "Edited an activity entry" });
    revalidatePath(`/d/contacts/${contactId}`);
    if (contact.accountId) revalidatePath(`/d/accounts/${contact.accountId}`);
    return { ok: true, message: "Saved." };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** Delete a manually-logged contact activity entry — same gating as updateContactActivity. */
export async function deleteContactActivity(contactId: string, interactionId: string): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot delete activity." };
  try {
    const db = getDb();
    const [contact] = await db.select({ ownerId: contacts.ownerId, accountId: contacts.accountId }).from(contacts).where(eq(contacts.id, contactId)).limit(1);
    if (!contact) return { ok: false, error: "Contact not found." };
    if (!canEditRecord(u.role, u.id, contact.ownerId)) {
      return { ok: false, error: "You don't have permission to delete activity on this contact." };
    }
    const [existing] = await db.select().from(interactions).where(eq(interactions.id, interactionId)).limit(1);
    if (!existing || existing.contactId !== contactId) return { ok: false, error: "Activity not found." };
    const deleted = await deleteManualInteraction(db, interactionId);
    if (!deleted) return { ok: false, error: "Only manually logged activity can be deleted." };
    await logAudit(db, { actorId: u.id, action: "contact.activity_deleted", entityType: "contact", entityId: contactId, summary: "Deleted an activity entry" });
    revalidatePath(`/d/contacts/${contactId}`);
    if (contact.accountId) revalidatePath(`/d/accounts/${contact.accountId}`);
    return { ok: true, message: "Deleted." };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export async function createOpportunity(fd: FormData): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot create records." };
  const name = str(fd, "name");
  const primaryContactId = str(fd, "primaryContactId");
  if (!name) return { ok: false, error: "Opportunity name is required." };
  if (!primaryContactId) return { ok: false, error: "Pick a primary contact." };
  try {
    const db = getDb();
    const [contact] = await db
      .select({ accountId: contacts.accountId })
      .from(contacts)
      .where(and(eq(contacts.id, primaryContactId), isNull(contacts.deletedAt)))
      .limit(1);
    if (!contact) return { ok: false, error: "Contact not found." };
    if (!contact.accountId) return { ok: false, error: "This contact needs an account before an opportunity can be opened." };
    if (!canEditRecord(u.role, u.id, await accOwner(db, contact.accountId))) {
      return { ok: false, error: "You can only open opportunities on accounts you own." };
    }
    const cf = parseCustomFields(fd, await listFieldDefs(db, "opportunity"), "opportunity", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "opportunity", null, { ...cf.values, stage: str(fd, "stageLabel"), estimatedValue: num(fd, "estimatedValue") });
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    const { id } = await createOpportunityRecord(db, {
      name, accountId: contact.accountId, primaryContactId, stageLabel: str(fd, "stageLabel"), sourceLabel: str(fd, "sourceLabel"), estimatedValue: num(fd, "estimatedValue"),
      customFields: cf.values,
    }, u.id);
    await logAudit(db, { actorId: u.id, action: "opportunity.created", entityType: "opportunity", entityId: id, summary: `Created opportunity ${name}` });
    revalidatePath("/d/opportunities");
    revalidatePath("/d");
    revalidatePath(`/d/contacts/${primaryContactId}`);
    return { ok: true, message: `Created ${name}.` };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

async function beginOpportunityContactEdit(opportunityId: string) {
  return beginBubbleEdit(opportunityId, oppGate, "Opportunity not found.");
}

export async function addOpportunityContact(opportunityId: string, fd: FormData): Promise<Result> {
  const begin = await beginOpportunityContactEdit(opportunityId);
  if (!begin.ok) return begin;
  try {
    const db = getDb();
    const contactId = str(fd, "contactId");
    await addOpportunityContactLink(db, opportunityId, contactId);
    await logAudit(db, { actorId: begin.u.id, action: "opportunity.contact_added", entityType: "opportunity", entityId: opportunityId, summary: "Added a contact" });
    revalidatePath(`/d/opportunities/${opportunityId}`);
    if (contactId) revalidatePath(`/d/contacts/${contactId}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export async function makeOpportunityContactPrimary(opportunityId: string, contactId: string): Promise<Result> {
  const begin = await beginOpportunityContactEdit(opportunityId);
  if (!begin.ok) return begin;
  try {
    const db = getDb();
    await setOpportunityPrimaryContact(db, opportunityId, contactId);
    await logAudit(db, { actorId: begin.u.id, action: "opportunity.primary_contact", entityType: "opportunity", entityId: opportunityId, summary: "Changed the primary contact" });
    revalidatePath(`/d/opportunities/${opportunityId}`);
    revalidatePath(`/d/contacts/${contactId}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export async function removeOpportunityContact(opportunityId: string, contactId: string): Promise<Result> {
  const begin = await beginOpportunityContactEdit(opportunityId);
  if (!begin.ok) return begin;
  try {
    const db = getDb();
    await removeOpportunityContactLink(db, opportunityId, contactId);
    await logAudit(db, { actorId: begin.u.id, action: "opportunity.contact_removed", entityType: "opportunity", entityId: opportunityId, summary: "Removed a contact" });
    revalidatePath(`/d/opportunities/${opportunityId}`);
    revalidatePath(`/d/contacts/${contactId}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** Native <form action> wrappers — Next expects void, not Result. */
async function throwUnlessOk(r: Result): Promise<void> {
  if (!r.ok) throw new Error(r.error);
}

export async function addOpportunityContactForm(opportunityId: string, fd: FormData): Promise<void> {
  await throwUnlessOk(await addOpportunityContact(opportunityId, fd));
}
export async function makeOpportunityContactPrimaryForm(opportunityId: string, contactId: string): Promise<void> {
  await throwUnlessOk(await makeOpportunityContactPrimary(opportunityId, contactId));
}
export async function removeOpportunityContactForm(opportunityId: string, contactId: string): Promise<void> {
  await throwUnlessOk(await removeOpportunityContact(opportunityId, contactId));
}

/** "Overview" card — name + estimated value. Stage stays exclusively on StageSelect
 *  (updateOpportunityStage below), never touched here). Any admin field pointed at the
 *  "Overview" section rides along in this same form/save — same additive mechanism as
 *  updateOpportunityMeddpicc below.
 *
 *  M169 item 8 — "Next step" is a real column (nextStep/nextStepDue on opportunities), not a
 *  custom field: it needs a rolling history, and a custom field's generic save path has no
 *  per-field change hook to build one from. When the value actually changes and the old one
 *  wasn't blank, the old value gets rolled into an interactions note (same attach-to-
 *  primary-contact logic logOpportunityActivity uses below) so it shows up on the existing
 *  Timeline card instead of just being silently overwritten. */
export async function updateOpportunityOverview(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, oppGate, "Opportunity not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  const name = str(fd, "name");
  if (!name) return { ok: false, error: "Opportunity name is required." };
  const nextStep = str(fd, "nextStep");
  const nextStepDue = str(fd, "nextStepDue");
  try {
    const db = getDb();
    const overviewDefs = (await listFieldDefs(db, "opportunity")).filter((d) => d.section === "opportunity.overview");
    const cf = parseCustomFields(fd, overviewDefs, "opportunity", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "opportunity", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };

    const [current] = await db.select({ nextStep: opportunities.nextStep, accountId: opportunities.accountId }).from(opportunities).where(eq(opportunities.id, id)).limit(1);
    if (current?.nextStep && current.nextStep !== nextStep) {
      const [primary] = await db
        .select({ contactId: opportunityContacts.contactId })
        .from(opportunityContacts)
        .where(and(eq(opportunityContacts.opportunityId, id), eq(opportunityContacts.isPrimary, true)))
        .limit(1);
      let contactId = primary?.contactId ?? null;
      if (!contactId) {
        const [any] = await db.select({ contactId: opportunityContacts.contactId }).from(opportunityContacts).where(eq(opportunityContacts.opportunityId, id)).limit(1);
        contactId = any?.contactId ?? null;
      }
      await logManualInteraction(db, {
        type: "note", direction: "outbound", occurredAt: new Date(),
        subject: "Next step completed", body: `Next step completed: "${current.nextStep}"`,
        contactId, accountId: current.accountId ?? null, opportunityId: id,
      });
    }

    await updateOpportunityRecord(db, id, {
      name,
      sourceLabel: str(fd, "sourceLabel"),
      estimatedValue: num(fd, "estimatedValue"),
      expectedCloseDate: str(fd, "expectedCloseDate") || null,
      lossReason: str(fd, "lossReason") || null,
      nextStep,
      nextStepDue,
      customFields: cf.values,
    });
    await logAudit(db, { actorId: u.id, action: "opportunity.updated", entityType: "opportunity", entityId: id, summary: `Updated ${name}'s overview` });
    revalidatePath(`/d/opportunities/${id}`);
    revalidatePath("/d/opportunities");
    revalidatePath("/d");
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** "MEDDPICC" card — all 8 fields, one bubble, one action. */
export async function updateOpportunityMeddpicc(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, oppGate, "Opportunity not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  try {
    const db = getDb();
    // M127: any admin field pointed at the "MEDDPICC" section rides along in this same form/save
    // (see app/d/opportunities/[id]/page.tsx's meddpiccFieldDefs) — the 8 rows above are real
    // typed columns and stay a dedicated write; a section-tagged custom field is a normal
    // parseCustomFields/customFields merge, same mechanism every other card's edit action uses.
    const meddpiccDefs = (await listFieldDefs(db, "opportunity")).filter((d) => d.section === "opportunity.meddpicc");
    const cf = parseCustomFields(fd, meddpiccDefs, "opportunity", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const meddpicc = {
      meddpiccMetrics: str(fd, "meddpiccMetrics"),
      meddpiccEconomicBuyerContactId: str(fd, "meddpiccEconomicBuyerContactId"),
      meddpiccDecisionCriteria: str(fd, "meddpiccDecisionCriteria"),
      meddpiccDecisionProcess: str(fd, "meddpiccDecisionProcess"),
      meddpiccPaperProcess: str(fd, "meddpiccPaperProcess"),
      meddpiccIdentifyPain: str(fd, "meddpiccIdentifyPain"),
      meddpiccChampionContactId: str(fd, "meddpiccChampionContactId"),
      meddpiccCompetition: str(fd, "meddpiccCompetition"),
    };
    const validation = await runValidationRules(db, "opportunity", id, { ...cf.values, ...meddpicc });
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateOpportunityRecord(db, id, {
      meddpicc: {
        metrics: meddpicc.meddpiccMetrics,
        economicBuyerContactId: meddpicc.meddpiccEconomicBuyerContactId,
        decisionCriteria: meddpicc.meddpiccDecisionCriteria,
        decisionProcess: meddpicc.meddpiccDecisionProcess,
        paperProcess: meddpicc.meddpiccPaperProcess,
        identifyPain: meddpicc.meddpiccIdentifyPain,
        championContactId: meddpicc.meddpiccChampionContactId,
        competition: meddpicc.meddpiccCompetition,
      },
      customFields: cf.values,
    });
    await logAudit(db, { actorId: u.id, action: "opportunity.updated", entityType: "opportunity", entityId: id, summary: "Updated MEDDPICC" });
    revalidatePath(`/d/opportunities/${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** "Commercial" card — Money chain/MSA are derived read-only links (no typed inputs of their
 *  own), so this only ever writes admin fields pointed at the "Commercial" section — same
 *  additive mechanism as updateOpportunityMeddpicc/updateOpportunityOverview above. */
export async function updateOpportunityCommercial(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, oppGate, "Opportunity not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  try {
    const db = getDb();
    const commercialDefs = (await listFieldDefs(db, "opportunity")).filter((d) => d.section === "opportunity.commercial");
    const cf = parseCustomFields(fd, commercialDefs, "opportunity", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "opportunity", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateOpportunityRecord(db, id, { customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: "opportunity.updated", entityType: "opportunity", entityId: id, summary: "Updated Commercial" });
    revalidatePath(`/d/opportunities/${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** "Commercial" card's product multi-select (M169, items 9-10) — separate from
 *  updateOpportunityCommercial above since products are a real relation (opportunity_products),
 *  not a custom field this card's generic field-form can drive. Validates every id against real,
 *  active products before writing (never trust the client-submitted id list). */
export async function updateOpportunityProducts(opportunityId: string, productIds: string[]): Promise<Result> {
  const begin = await beginBubbleEdit(opportunityId, oppGate, "Opportunity not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  try {
    const db = getDb();
    if (productIds.length > 0) {
      const validRows = await db.select({ id: products.id }).from(products).where(and(inArray(products.id, productIds), eq(products.active, true)));
      const validIds = new Set(validRows.map((r) => r.id));
      const unknown = productIds.filter((id) => !validIds.has(id));
      if (unknown.length > 0) return { ok: false, error: "One or more selected products are unknown or inactive." };
    }
    await setOpportunityProducts(db, opportunityId, productIds);
    await logAudit(db, { actorId: u.id, action: "opportunity.products_changed", entityType: "opportunity", entityId: opportunityId, summary: `Set products (${productIds.length})` });
    revalidatePath(`/d/opportunities/${opportunityId}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** "Attachments" card's admin-assigned extra fields — the file/link CRUD above
 *  (createOpportunityAttachment/deleteOpportunityAttachment) is unrelated; this only writes
 *  fields pointed at the "Attachments" section, same additive mechanism as Commercial/Overview. */
export async function updateOpportunityAttachmentFields(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, oppGate, "Opportunity not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  try {
    const db = getDb();
    const attachmentsDefs = (await listFieldDefs(db, "opportunity")).filter((d) => d.section === "opportunity.attachments");
    const cf = parseCustomFields(fd, attachmentsDefs, "opportunity", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "opportunity", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateOpportunityRecord(db, id, { customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: "opportunity.updated", entityType: "opportunity", entityId: id, summary: "Updated Attachments fields" });
    revalidatePath(`/d/opportunities/${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** "Activity" card's admin-assigned extra fields — the tile grid itself has no data of its own to
 *  write (it's a pure derived count of timeline items), so this only ever writes fields pointed
 *  at the "Activity" section, same additive mechanism as Commercial/Attachments. */
export async function updateOpportunityActivityFields(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, oppGate, "Opportunity not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  try {
    const db = getDb();
    const activityDefs = (await listFieldDefs(db, "opportunity")).filter((d) => d.section === "opportunity.activity");
    const cf = parseCustomFields(fd, activityDefs, "opportunity", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "opportunity", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateOpportunityRecord(db, id, { customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: "opportunity.updated", entityType: "opportunity", entityId: id, summary: "Updated Activity fields" });
    revalidatePath(`/d/opportunities/${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** "Timeline" card's admin-assigned extra fields — logOpportunityActivity/updateOpportunityActivity/
 *  deleteOpportunityActivity above manage individual timeline entries; this is unrelated, only
 *  writing fields pointed at the "Timeline" section, same additive mechanism as Activity/Commercial. */
export async function updateOpportunityTimelineFields(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, oppGate, "Opportunity not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  try {
    const db = getDb();
    const timelineDefs = (await listFieldDefs(db, "opportunity")).filter((d) => d.section === "opportunity.timeline");
    const cf = parseCustomFields(fd, timelineDefs, "opportunity", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "opportunity", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateOpportunityRecord(db, id, { customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: "opportunity.updated", entityType: "opportunity", entityId: id, summary: "Updated Timeline fields" });
    revalidatePath(`/d/opportunities/${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** "Additional details" card — every opportunity custom field (RESERVED_FIELD_KEYS.opportunity is
 *  empty, nothing to exclude) plus the admin-only Created date. */
export async function updateOpportunityAdditionalDetails(id: string, fd: FormData): Promise<Result> {
  const begin = await beginBubbleEdit(id, oppGate, "Opportunity not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  const createdAt = parseCreatedAtEdit(fd, u.role);
  if (!createdAt.ok) return createdAt;
  try {
    const db = getDb();
    // M127: must match app/d/opportunities/[id]/page.tsx's additionalDetailsFieldDefs exactly —
    // MEDDPICC-section fields are handled by updateOpportunityMeddpicc instead.
    const defs = (await listFieldDefs(db, "opportunity")).filter((d) => d.section !== "opportunity.meddpicc");
    const cf = parseCustomFields(fd, defs, "opportunity", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "opportunity", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateOpportunityRecord(db, id, { customFields: cf.values, createdAt: createdAt.value });
    await logAudit(db, { actorId: u.id, action: "opportunity.updated", entityType: "opportunity", entityId: id, summary: "Updated additional details" });
    revalidatePath(`/d/opportunities/${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** "Attachments" card — records a file (already uploaded straight to Vercel Blob from the
 *  browser, see app/api/attachments/upload/route.ts + components/deals/AttachmentsCard.tsx) or a
 *  plain hyperlink. Scheme-restricted to http(s) — this URL is later rendered as a real <a href>
 *  for every viewer of the opportunity, so a javascript:/data: URL slipping in here would be a
 *  stored-XSS vector, not just a bad link. */
export async function createOpportunityAttachment(
  opportunityId: string,
  input: { kind: AttachmentKind; name: string; url: string; fileType?: string | null; fileSize?: number | null; category?: AttachmentCategory | null }
): Promise<Result> {
  const begin = await beginBubbleEdit(opportunityId, oppGate, "Opportunity not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Name is required." };
  const url = input.url.trim();
  if (!url) return { ok: false, error: "URL is required." };
  if (!/^https:\/\//i.test(url) && !/^http:\/\//i.test(url)) {
    return { ok: false, error: "URL must start with http:// or https://." };
  }
  // M169 — item 13: MSA/order-form category tag, validated server-side (not just a trusted
  // client-picked value) same as every other form field here.
  if (input.category != null && !ATTACHMENT_CATEGORIES.includes(input.category)) {
    return { ok: false, error: "Unknown attachment category." };
  }
  try {
    const db = getDb();
    await createAttachment(db, {
      opportunityId,
      kind: input.kind,
      name,
      url,
      fileType: input.fileType ?? null,
      fileSize: input.fileSize ?? null,
      category: input.category ?? null,
      actorId: u.id,
    });
    await logAudit(db, {
      actorId: u.id,
      action: "opportunity.attachment_added",
      entityType: "opportunity",
      entityId: opportunityId,
      summary: `Added ${input.kind === "link" ? "a link" : "a file"}: "${name}"`,
    });
    revalidatePath(`/d/opportunities/${opportunityId}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export async function deleteOpportunityAttachment(opportunityId: string, attachmentId: string): Promise<Result> {
  const begin = await beginBubbleEdit(opportunityId, oppGate, "Opportunity not found.");
  if (!begin.ok) return begin;
  const { u } = begin;
  try {
    const db = getDb();
    const deleted = await deleteAttachment(db, opportunityId, attachmentId);
    if (!deleted) return { ok: false, error: "Attachment not found." };
    await logAudit(db, { actorId: u.id, action: "opportunity.attachment_deleted", entityType: "opportunity", entityId: opportunityId, summary: "Removed an attachment" });
    revalidatePath(`/d/opportunities/${opportunityId}`);
    return { ok: true };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** Manually log a call/email/meeting/note against an opportunity. interactions has no
 *  opportunityId column (see lib/data/deals.ts) — the opportunity's own timeline is always
 *  derived from its linked contacts, so this attaches to the primary contact (falling back to
 *  any linked contact) + the account, and the entry shows up on the opportunity's timeline the
 *  same way any other contact activity already does. */
export async function logOpportunityActivity(opportunityId: string, fd: FormData): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot log activity." };
  const activity = parseActivityFields(fd);
  if (!activity.ok) return activity;
  try {
    const db = getDb();
    if (!canEditRecord(u.role, u.id, await oppOwner(db, opportunityId))) {
      return { ok: false, error: "You don't have permission to log activity on this opportunity." };
    }
    const [opp] = await db.select({ accountId: opportunities.accountId }).from(opportunities).where(eq(opportunities.id, opportunityId)).limit(1);
    if (!opp) return { ok: false, error: "Opportunity not found." };

    const [primary] = await db
      .select({ contactId: opportunityContacts.contactId })
      .from(opportunityContacts)
      .where(and(eq(opportunityContacts.opportunityId, opportunityId), eq(opportunityContacts.isPrimary, true)))
      .limit(1);
    let contactId = primary?.contactId ?? null;
    if (!contactId) {
      const [any] = await db.select({ contactId: opportunityContacts.contactId }).from(opportunityContacts).where(eq(opportunityContacts.opportunityId, opportunityId)).limit(1);
      contactId = any?.contactId ?? null;
    }

    await logManualInteraction(db, {
      type: activity.type, direction: activity.direction, occurredAt: activity.occurredAt,
      subject: str(fd, "subject"), body: str(fd, "body"), contactId, accountId: opp.accountId,
      opportunityId,
    });
    await logAudit(db, { actorId: u.id, action: "opportunity.activity_logged", entityType: "opportunity", entityId: opportunityId, summary: `Logged a ${activity.type}` });
    revalidatePath(`/d/opportunities/${opportunityId}`);
    return { ok: true, message: "Logged." };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** Edit a manually-logged opportunity activity entry — gated the same way as logging one. */
export async function updateOpportunityActivity(opportunityId: string, interactionId: string, fd: FormData): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot edit activity." };
  const activity = parseActivityFields(fd);
  if (!activity.ok) return activity;
  try {
    const db = getDb();
    if (!canEditRecord(u.role, u.id, await oppOwner(db, opportunityId))) {
      return { ok: false, error: "You don't have permission to edit activity on this opportunity." };
    }
    const [existing] = await db.select().from(interactions).where(eq(interactions.id, interactionId)).limit(1);
    if (!existing || existing.opportunityId !== opportunityId) return { ok: false, error: "Activity not found." };
    const result = await updateManualInteraction(db, interactionId, {
      type: activity.type, direction: activity.direction, occurredAt: activity.occurredAt,
      subject: str(fd, "subject"), body: str(fd, "body"),
    });
    if (!result) return { ok: false, error: "Only manually logged activity can be edited." };
    await logAudit(db, { actorId: u.id, action: "opportunity.activity_updated", entityType: "opportunity", entityId: opportunityId, summary: "Edited an activity entry" });
    revalidatePath(`/d/opportunities/${opportunityId}`);
    return { ok: true, message: "Saved." };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** Delete a manually-logged opportunity activity entry — same gating as updateOpportunityActivity. */
export async function deleteOpportunityActivity(opportunityId: string, interactionId: string): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot delete activity." };
  try {
    const db = getDb();
    if (!canEditRecord(u.role, u.id, await oppOwner(db, opportunityId))) {
      return { ok: false, error: "You don't have permission to delete activity on this opportunity." };
    }
    const [existing] = await db.select().from(interactions).where(eq(interactions.id, interactionId)).limit(1);
    if (!existing || existing.opportunityId !== opportunityId) return { ok: false, error: "Activity not found." };
    const deleted = await deleteManualInteraction(db, interactionId);
    if (!deleted) return { ok: false, error: "Only manually logged activity can be deleted." };
    await logAudit(db, { actorId: u.id, action: "opportunity.activity_deleted", entityType: "opportunity", entityId: opportunityId, summary: "Deleted an activity entry" });
    revalidatePath(`/d/opportunities/${opportunityId}`);
    return { ok: true, message: "Deleted." };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export async function createQuote(fd: FormData): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot create records." };
  const opportunityId = str(fd, "opportunityId");
  if (!opportunityId) return { ok: false, error: "Pick an opportunity." };
  try {
    const db = getDb();
    if (!canEditRecord(u.role, u.id, await oppOwner(db, opportunityId))) {
      return { ok: false, error: "You can only add documents to opportunities you own." };
    }
    const currency = str(fd, "currency") || (await getDefaultCurrency(db));
    if (!CURRENCIES.some((option) => option.code === currency)) {
      return { ok: false, error: "Choose a supported currency." };
    }
    const { id } = await createQuoteRecord(db, {
      opportunityId, status: str(fd, "status"), documentNumber: str(fd, "documentNumber"), subtotal: num(fd, "subtotal"),
      currency,
    }, u.id);
    await logAudit(db, { actorId: u.id, action: "document.created", entityType: "document", entityId: id, summary: `Created ${str(fd, "status") || "Quote"} on an opportunity` });
    revalidatePath("/d/quote");
    return { ok: true, message: "Quote created." };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export async function createMsa(fd: FormData): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot create records." };
  const opportunityId = str(fd, "opportunityId");
  if (!opportunityId) return { ok: false, error: "Pick an opportunity." };
  try {
    const db = getDb();
    if (!canEditRecord(u.role, u.id, await oppOwner(db, opportunityId))) {
      return { ok: false, error: "You can only add MSAs to opportunities you own." };
    }
    const { id } = await createMsaRecord(db, {
      opportunityId, title: str(fd, "title"), status: str(fd, "status"),
      termMonths: num(fd, "termMonths"), contractValue: num(fd, "contractValue"), documentNumber: str(fd, "documentNumber"),
    }, u.id);
    await logAudit(db, { actorId: u.id, action: "msa.created", entityType: "msa", entityId: id, summary: "Created an MSA on an opportunity" });
    revalidatePath("/d/msas");
    return { ok: true, message: "MSA created." };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** Move an opportunity to a different stage — the only write path onto opportunities.stageId
 *  (Sales Pipeline Progression). Logs the transition to statusChangeLogs so "time in stage" /
 *  stagnant-deal alerts have something to read; a no-op re-post of the current stage skips the
 *  log write to avoid a false "just moved" timestamp. */
export async function updateOpportunityStage(opportunityId: string, newStageId: string): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot move opportunities." };
  if (!opportunityId || !newStageId) return { ok: false, error: "Missing opportunity or stage." };
  try {
    const db = getDb();
    const [current] = await db
      .select({ stageId: opportunities.stageId, name: opportunities.name, ownerId: opportunities.ownerId })
      .from(opportunities)
      .where(eq(opportunities.id, opportunityId))
      .limit(1);
    if (!current) return { ok: false, error: "Opportunity not found." };
    if (!canEditRecord(u.role, u.id, current.ownerId)) {
      return { ok: false, error: "You can only move opportunities you own." };
    }
    const [toStage] = await db.select().from(opportunityStages).where(eq(opportunityStages.id, newStageId)).limit(1);
    if (!toStage) return { ok: false, error: "Unknown stage." };
    if (current.stageId === newStageId) return { ok: true, message: `Already at ${toStage.label}.` };

    const [fromStage] = current.stageId
      ? await db.select().from(opportunityStages).where(eq(opportunityStages.id, current.stageId)).limit(1)
      : [];

    // M172 — approval processes. Sits BEFORE the M168 gate below on purpose: a workspace with no
    // configured process matches nothing here, returns null, and falls through to exactly the
    // behaviour it had before this shipped.
    const pending = await getPendingApproval(db, "opportunity", opportunityId);
    if (pending) {
      return { ok: false, error: "This deal is awaiting approval. Recall the request or wait for a decision before moving it." };
    }
    const process = await findMatchingProcess(db, opportunityId, toStage.systemRole, { stage: toStage.label });
    // A Manager/Admin IS an approver, so their own move needs no round trip — which is also
    // precisely the M168 behaviour below, preserved rather than re-litigated. This is the same
    // branch the approve action re-enters through once a request is settled.
    if (process && !atLeast(u.role, "Manager")) {
      const request = await submitApprovalRequest(db, {
        processId: process.id,
        entityType: "opportunity",
        entityId: opportunityId,
        targetStageId: newStageId,
        submittedBy: u.id,
      });
      const approvers = await listApproverIds(db);
      await Promise.all(
        approvers.map((id) =>
          notifyApproval(db, {
            recipientId: id, actorId: u.id, entityType: "opportunity", entityId: opportunityId,
            title: `${current.name} — ${u.name} is requesting ${toStage.label}`,
            href: `/d/opportunities/${opportunityId}`,
          })
        )
      );
      await logAudit(db, {
        actorId: u.id, action: "approval.submitted", entityType: "opportunity", entityId: opportunityId,
        summary: `Requested ${toStage.label}`, meta: { requestId: request.id, process: process.name },
      });
      revalidatePath(`/d/opportunities/${opportunityId}`);
      revalidatePath("/d/opportunities");
      return { ok: true, message: `Submitted for approval — ${toStage.label} needs a Manager's sign-off.` };
    }

    // M168 — Sachin/Rakesh review item 16: closing a deal (entering Closed Won) needs
    // Manager-or-above approval — a rep alone can't mark it won. Checked by systemRole, not the
    // admin-renameable label, same reasoning as every other stage check in this file.
    // Still the fallback when no approval process covers closed_won: without it, removing the
    // last process would silently hand every rep the ability to close their own deals.
    if (toStage.systemRole === "closed_won" && !atLeast(u.role, "Manager")) {
      return { ok: false, error: "Only a Manager or Admin can mark a deal Closed Won." };
    }
    // M168 item 15's other half: reopening a Closed Won deal (moving OFF it) requires the same
    // named editor as editing one — otherwise the post-close field lock is trivially bypassed by
    // reopen -> edit -> re-close. Admins always pass (isSystemLocked/beginBubbleEdit precedent).
    if (fromStage?.systemRole === "closed_won" && !isAdmin(u.role)) {
      const editorId = await getCurrentClosedWonEditorUserId();
      if (u.id !== editorId) return { ok: false, error: "This deal is Closed Won and locked. Only the designated editor (Settings) can reopen it." };
    }

    // M159 — live rules, not the stale static fallback: an admin-renamed/reordered/added stage
    // (Admin → Pipeline) must be reflected here immediately, not just in the board's own dimming.
    const liveRules = buildOpportunityStageRules(await listStageRows(db));
    const check = validateTransition("opportunity", fromStage?.label ?? null, toStage.label, liveRules);
    if (!check.ok) return { ok: false, error: check.reason };

    // Direct ask: let an admin require fields to be filled before a deal can advance to a given
    // stage (Admin → Validation), same condition-tree engine as every other save path — a rule
    // like "stage != 'Proposal' OR Economic Buyer is not empty" blocks entering Proposal without
    // it set, expressed as an OR the same way every other implication-shaped rule here already is.
    // Every other opportunity save action already runs this (see this file's own call sites); the
    // stage change action was the one write path that never did.
    const validation = await runValidationRules(db, "opportunity", opportunityId, { stage: toStage.label });
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };

    await db.update(opportunities).set({ stageId: newStageId, updatedAt: new Date() }).where(eq(opportunities.id, opportunityId));
    void emitWebhook(db, "opportunity", "updated", opportunityId);
    await db.insert(statusChangeLogs).values({
      parentType: "opportunity",
      parentId: opportunityId,
      fromStatus: fromStage?.label ?? null,
      toStatus: toStage.label,
      changedBy: u.id,
    });
    await logAudit(db, {
      actorId: u.id,
      action: "opportunity.stage_changed",
      entityType: "opportunity",
      entityId: opportunityId,
      summary: `Moved to ${toStage.label}`,
      meta: { from: fromStage?.label ?? null, to: toStage.label },
    });
    await runWorkflowRules(db, {
      entityType: "opportunity", toStatus: toStage.label, entityId: opportunityId,
      ownerId: current.ownerId, recordLabel: current.name, href: `/d/opportunities/${opportunityId}`, actorId: u.id,
    });
    revalidatePath(`/d/opportunities/${opportunityId}`);
    revalidatePath("/d/opportunities");
    revalidatePath("/d");
    return { ok: true, message: `Moved to ${toStage.label}.` };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/* ---- M172: deciding an approval request ----
   decide-then-apply, in that order: the pending row is what locks the record, so it has to be
   settled before updateOpportunityStage will let the stage write through. Approving re-enters
   that same action rather than writing the stage directly, so a rubber-stamped move still has to
   satisfy transition rules, validation rules and workflow rules like any other. */

/** Approve a pending request and apply the stage change it asked for. Manager/Admin only. */
export async function approveRequest(requestId: string, note?: string): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!atLeast(u.role, "Manager")) return { ok: false, error: "Only a Manager or Admin can approve." };
  try {
    const db = getDb();
    const [request] = await db.select().from(approvalRequests).where(eq(approvalRequests.id, requestId)).limit(1);
    if (!request) return { ok: false, error: "Request not found." };
    if (request.status !== "pending") return { ok: false, error: "That request has already been decided." };
    if (!request.targetStageId) return { ok: false, error: "This request has no target stage to apply." };

    await decideApprovalRequest(db, requestId, "approved", u.id, note);

    // Now that nothing is pending, the normal path is unblocked — and `u` is a Manager, so the
    // interception above lets them straight through.
    const applied = await updateOpportunityStage(request.entityId, request.targetStageId);
    if (!applied.ok) {
      // The approval stands but the move was refused (a validation rule, a transition rule). Say
      // so precisely rather than claiming success — the deal did NOT move.
      return { ok: false, error: `Approved, but the stage change was blocked: ${applied.error}` };
    }

    if (request.submittedBy) {
      await notifyApproval(db, {
        recipientId: request.submittedBy, actorId: u.id, entityType: "opportunity", entityId: request.entityId,
        title: `Approved by ${u.name}`, href: `/d/opportunities/${request.entityId}`,
      });
    }
    await logAudit(db, {
      actorId: u.id, action: "approval.approved", entityType: "opportunity", entityId: request.entityId,
      summary: "Approved a pending request", meta: { requestId },
    });
    revalidatePath(`/d/opportunities/${request.entityId}`);
    return { ok: true, message: "Approved." };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** Reject a pending request. The record simply stays where it is — no stage write at all. */
export async function rejectRequest(requestId: string, note?: string): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!atLeast(u.role, "Manager")) return { ok: false, error: "Only a Manager or Admin can reject." };
  try {
    const db = getDb();
    const [request] = await db.select().from(approvalRequests).where(eq(approvalRequests.id, requestId)).limit(1);
    if (!request) return { ok: false, error: "Request not found." };

    await decideApprovalRequest(db, requestId, "rejected", u.id, note);
    if (request.submittedBy) {
      await notifyApproval(db, {
        recipientId: request.submittedBy, actorId: u.id, entityType: "opportunity", entityId: request.entityId,
        title: `Rejected by ${u.name}${note ? ` — ${note}` : ""}`, href: `/d/opportunities/${request.entityId}`,
      });
    }
    await logAudit(db, {
      actorId: u.id, action: "approval.rejected", entityType: "opportunity", entityId: request.entityId,
      summary: "Rejected a pending request", meta: { requestId, note: note ?? null },
    });
    revalidatePath(`/d/opportunities/${request.entityId}`);
    return { ok: true, message: "Rejected." };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** The submitter withdrawing their own request, unlocking the deal. Managers/Admins may also
 *  recall anyone's — same "can edit any record" authority they already have everywhere else. */
export async function recallRequest(requestId: string): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  try {
    const db = getDb();
    const [request] = await db.select().from(approvalRequests).where(eq(approvalRequests.id, requestId)).limit(1);
    if (!request) return { ok: false, error: "Request not found." };
    if (request.submittedBy !== u.id && !canEditAny(u.role)) {
      return { ok: false, error: "You can only recall your own request." };
    }
    await recallApprovalRequest(db, requestId, u.id);
    await logAudit(db, {
      actorId: u.id, action: "approval.recalled", entityType: "opportunity", entityId: request.entityId,
      summary: "Recalled a pending request", meta: { requestId },
    });
    revalidatePath(`/d/opportunities/${request.entityId}`);
    return { ok: true, message: "Request recalled." };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** Reassign an account (and its whole book) to another member. Owner or Manager/Admin only. */
export async function setAccountOwnerAction(accountId: string, newOwnerId: string): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!accountId || !newOwnerId) return { ok: false, error: "Missing account or owner." };
  try {
    const db = getDb();
    if (!canEditRecord(u.role, u.id, await accOwner(db, accountId))) {
      return { ok: false, error: "You cannot reassign an account you do not own." };
    }
    const { previousOwnerId } = await setAccountOwner(db, accountId, newOwnerId);
    await logAudit(db, { actorId: u.id, action: "account.owner_changed", entityType: "account", entityId: accountId, summary: "Reassigned account owner (book cascaded)", meta: { from: previousOwnerId, to: newOwnerId } });
    const [{ name: accountName } = { name: "An account" }] = await db.select({ name: accounts.name }).from(accounts).where(eq(accounts.id, accountId)).limit(1);
    await notifyOwnerAssigned(db, {
      recipientId: newOwnerId, actorId: u.id, entityType: "account", entityId: accountId,
      title: `${accountName} (and its book) was reassigned to you`, href: `/d/accounts/${accountId}`,
    });
    revalidatePath("/d/accounts");
    return { ok: true, message: "Owner updated." };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/* ---- bulk delete (Admin-only, from each list view's checkbox multi-select) ----
   Soft delete only — each entity sits under a NOT NULL foreign key elsewhere (see
   softDeleteContactRecord/softDeleteAccountRecord/softDeleteOpportunityRecord's own comment in
   lib/db/deals-write.ts), so a real delete isn't safely possible without cascading away real
   quotes/contracts/call history. isAdmin(), not requireAdmin() — these list views aren't under
   /admin, so a failed check returns an error the UI can show inline rather than redirecting the
   rep away from the page they were on. No cascade to a deleted Account's own Contacts/
   Opportunities — each stays independently visible/deletable. */
export async function bulkDeleteContacts(ids: string[]): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!isAdmin(u.role)) return { ok: false, error: "Only an Admin can delete contacts." };
  if (ids.length === 0) return { ok: false, error: "Pick at least one contact to delete." };

  const db = getDb();
  for (const id of ids) await softDeleteContactRecord(db, id);
  await logAudit(db, { actorId: u.id, action: "contact.bulk_deleted", entityType: "contact", entityId: u.id, summary: `Deleted ${ids.length} contact${ids.length === 1 ? "" : "s"}` });
  revalidatePath("/d/contacts");
  return { ok: true, message: `Deleted ${ids.length} contact${ids.length === 1 ? "" : "s"}.` };
}

export async function bulkDeleteAccounts(ids: string[]): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!isAdmin(u.role)) return { ok: false, error: "Only an Admin can delete accounts." };
  if (ids.length === 0) return { ok: false, error: "Pick at least one account to delete." };

  const db = getDb();
  for (const id of ids) await softDeleteAccountRecord(db, id);
  await logAudit(db, { actorId: u.id, action: "account.bulk_deleted", entityType: "account", entityId: u.id, summary: `Deleted ${ids.length} account${ids.length === 1 ? "" : "s"}` });
  revalidatePath("/d/accounts");
  return { ok: true, message: `Deleted ${ids.length} account${ids.length === 1 ? "" : "s"}.` };
}

export async function bulkDeleteOpportunities(ids: string[]): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!isAdmin(u.role)) return { ok: false, error: "Only an Admin can delete opportunities." };
  if (ids.length === 0) return { ok: false, error: "Pick at least one opportunity to delete." };

  const db = getDb();
  for (const id of ids) await softDeleteOpportunityRecord(db, id);
  await logAudit(db, { actorId: u.id, action: "opportunity.bulk_deleted", entityType: "opportunity", entityId: u.id, summary: `Deleted ${ids.length} opportunit${ids.length === 1 ? "y" : "ies"}` });
  revalidatePath("/d/opportunities");
  return { ok: true, message: `Deleted ${ids.length} opportunit${ids.length === 1 ? "y" : "ies"}.` };
}

/* ---- Mass Update: bulk owner reassignment (Manager/Admin only) ----
   EspoCRM-style, complements the "My records" scope toggle. Lighter-weight than bulk delete, so
   gated on canEditAny() (Manager+) rather than isAdmin() — same reasoning createAccountRecord's
   own owner-override select uses at create time, applied here post-creation. */
export async function bulkSetAccountOwnerAction(ids: string[], ownerId: string): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canEditAny(u.role)) return { ok: false, error: "Only a Manager or Admin can reassign accounts." };
  if (ids.length === 0) return { ok: false, error: "Pick at least one account to reassign." };
  if (!ownerId) return { ok: false, error: "Pick an owner." };

  const db = getDb();
  // Reuses setAccountOwner's own cascade (contacts + opportunities) per account — a real
  // transaction each, unlike the direct single-column bulk writes below, so this stays a loop
  // rather than one UPDATE across three tables.
  for (const id of ids) await setAccountOwner(db, id, ownerId);
  await logAudit(db, { actorId: u.id, action: "account.bulk_owner_changed", entityType: "account", entityId: u.id, summary: `Reassigned ${ids.length} account${ids.length === 1 ? "" : "s"} (book cascaded)`, meta: { to: ownerId, ids } });
  // One summary notification for the whole batch, not one per record — a bulk reassignment can
  // move hundreds of rows in a single action; per-record notifications would just be spam.
  await notifyOwnerAssigned(db, {
    recipientId: ownerId, actorId: u.id, entityType: "account", entityId: ids[0],
    title: `${ids.length} account${ids.length === 1 ? "" : "s"} (and their books) reassigned to you`, href: "/d/accounts",
  });
  revalidatePath("/d/accounts");
  return { ok: true, message: `Reassigned ${ids.length} account${ids.length === 1 ? "" : "s"}.` };
}

export async function bulkSetContactOwnerAction(ids: string[], ownerId: string): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canEditAny(u.role)) return { ok: false, error: "Only a Manager or Admin can reassign contacts." };
  if (ids.length === 0) return { ok: false, error: "Pick at least one contact to reassign." };
  if (!ownerId) return { ok: false, error: "Pick an owner." };

  const db = getDb();
  await bulkSetContactOwner(db, ids, ownerId);
  await logAudit(db, { actorId: u.id, action: "contact.bulk_owner_changed", entityType: "contact", entityId: u.id, summary: `Reassigned ${ids.length} contact${ids.length === 1 ? "" : "s"}`, meta: { to: ownerId, ids } });
  await notifyOwnerAssigned(db, {
    recipientId: ownerId, actorId: u.id, entityType: "contact", entityId: ids[0],
    title: `${ids.length} contact${ids.length === 1 ? "" : "s"} reassigned to you`, href: "/d/contacts",
  });
  revalidatePath("/d/contacts");
  return { ok: true, message: `Reassigned ${ids.length} contact${ids.length === 1 ? "" : "s"}.` };
}

export async function bulkSetOpportunityOwnerAction(ids: string[], ownerId: string): Promise<Result> {
  const guard = needDb();
  if (guard) return guard;
  const u = await actor();
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canEditAny(u.role)) return { ok: false, error: "Only a Manager or Admin can reassign opportunities." };
  if (ids.length === 0) return { ok: false, error: "Pick at least one opportunity to reassign." };
  if (!ownerId) return { ok: false, error: "Pick an owner." };

  const db = getDb();
  await bulkSetOpportunityOwner(db, ids, ownerId);
  await logAudit(db, { actorId: u.id, action: "opportunity.bulk_owner_changed", entityType: "opportunity", entityId: u.id, summary: `Reassigned ${ids.length} opportunit${ids.length === 1 ? "y" : "ies"}`, meta: { to: ownerId, ids } });
  await notifyOwnerAssigned(db, {
    recipientId: ownerId, actorId: u.id, entityType: "opportunity", entityId: ids[0],
    title: `${ids.length} opportunit${ids.length === 1 ? "y" : "ies"} reassigned to you`, href: "/d/opportunities",
  });
  revalidatePath("/d/opportunities");
  return { ok: true, message: `Reassigned ${ids.length} opportunit${ids.length === 1 ? "y" : "ies"}.` };
}

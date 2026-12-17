/* Manual lead creation/update — Frappe CRM Lead field set. Pure DB logic; the server action wraps it. */
import { eq, and, isNull, inArray } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { leads, leadStatuses, statusChangeLogs, users } from "./schema";
import { ensureLeadStatus, ensureLeadSource } from "./reference";
import { getOrCreateStatusByRole } from "./lead-statuses";
import { notifyIntegrations } from "@/lib/integrations/catalog";
import { normalizePhone } from "@/lib/leads/phone";
import { addToBlacklist } from "./phone-blacklist";
import { jsonbMerge } from "./jsonb-merge";
import { emitWebhook } from "../webhooks/outbound";
import { syncRecordToSupermemory } from "@/lib/supermemory/sync";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type NewLeadInput = {
  firstName: string;
  email?: string | null;
  statusLabel?: string | null;
  sourceLabel?: string | null;
  customFields?: Record<string, unknown>;
  lemlistLeadId?: string | null;
  lemlistCampaignId?: string | null;
  gojiberryLeadId?: string | null;
  /** From an enrichment provider (see lib/prospeo/*) — defaults preserve today's manual-entry
   *  behaviour (always "Not enriched") when omitted. */
  verifiedEmail?: string | null;
  verifiedPhone?: string | null;
  enrichmentStatus?: string | null;
  enrichmentSource?: string | null;
  /** Overrides the default "first user on file" owner assignment below. Callers that know exactly
   *  who a lead should belong to (e.g. every lemlist-sourced creation path — see
   *  resolveLemlistLeadOwnerId()) pass this explicitly rather than accepting an arbitrary default.
   *  Falsy (including omitted) falls through to the default. */
  leadOwnerId?: string | null;
  /** The signed-in user who triggered this creation (a rep submitting New Lead, importing/building
   *  a lemlist queue). Drives `createdBy` — see that field below for why this replaced the old
   *  "first user on file" fallback. Omit for genuinely unattended creation (a webhook, a sync with
   *  no session) — `createdBy` is then honestly null, which also doubles as this app's
   *  "system-created, locked from inline editing" signal. */
  actorId?: string | null;
};

const clean = (v: string | null | undefined) => {
  const t = (v ?? "").trim();
  return t ? t : null;
};

// Normalize to E.164 when parseable; otherwise keep the cleaned raw input rather than silently
// dropping what the user typed (a bad manual entry should still save, just un-dialable until fixed).
const cleanPhone = (v: string | null | undefined) => normalizePhone(v) ?? clean(v);

/** Duplicate check for the manual New Lead form (email is the natural key — same field every
 *  ingest path below already matches on). Excludes soft-deleted leads (deletedAt) so recreating a
 *  deleted lead's email isn't blocked by its own ghost. Not called from any webhook ingest path —
 *  those already do their own find-or-create matching and this would only get in the way. */
export async function findLeadByEmail(db: AnyPgDb, email: string): Promise<{ id: string; firstName: string } | null> {
  const e = clean(email);
  if (!e) return null;
  const [row] = await db
    .select({ id: leads.id, firstName: leads.firstName })
    .from(leads)
    .where(and(eq(leads.email, e), isNull(leads.deletedAt)))
    .limit(1);
  return row ?? null;
}

export async function createLeadRecord(db: AnyPgDb, input: NewLeadInput): Promise<{ id: string }> {
  const firstName = clean(input.firstName);
  if (!firstName) throw new Error("First name is required");

  const statusLabel = clean(input.statusLabel);
  const status = statusLabel ? await ensureLeadStatus(db, statusLabel, 0, "#969696") : await getOrCreateStatusByRole(db, "open");
  const source = input.sourceLabel ? await ensureLeadSource(db, input.sourceLabel) : null;
  const [owner] = await db.select().from(users).limit(1);

  const [row] = await db
    .insert(leads)
    .values({
      firstName,
      email: clean(input.email),
      statusId: status.id,
      sourceId: source?.id ?? null,
      verifiedEmail: clean(input.verifiedEmail),
      verifiedPhone: cleanPhone(input.verifiedPhone),
      enrichmentStatus: clean(input.enrichmentStatus) ?? "Not enriched",
      enrichmentSource: clean(input.enrichmentSource),
      outreachStatus: "Not started",
      leadOwnerId: input.leadOwnerId || owner?.id || null,
      // Was `owner?.id` (the same arbitrary "first user on file" row used as leadOwnerId's last
      // resort above) — meant every lead ever created through this shared function was attributed
      // to whoever happened to sort first in the users table, never the real creator. Strictly the
      // real signed-in actor, or honestly null — no fallback to leadOwnerId (a lemlist-webhook
      // create's deliberate owner assignment is a different concept from "who created this," and a
      // strict null is also the signal every automated-creation path is now locked out of inline
      // editing by, so it can't be muddied with a "close enough" attribution here).
      createdBy: input.actorId ?? null,
      customFields: input.customFields && Object.keys(input.customFields).length ? input.customFields : null,
      lemlistLeadId: clean(input.lemlistLeadId),
      lemlistCampaignId: clean(input.lemlistCampaignId),
      gojiberryLeadId: clean(input.gojiberryLeadId),
    })
    .returning();
  // Outbound sync (lib/webhooks/outbound.ts). Voided, not awaited: a subscriber being slow or
  // down must never slow down or fail the write that triggered it — emitWebhook swallows its own
  // errors and records them on the subscription row.
  void emitWebhook(db, "lead", "created", row.id);
  void syncRecordToSupermemory(db, "lead", "created", row.id);
  return { id: row.id };
}

export type UpdateLeadInput = {
  firstName?: string;
  email?: string | null;
  statusLabel?: string | null;
  sourceLabel?: string | null;
  customFields?: Record<string, unknown>;
  verifiedEmail?: string | null;
  verifiedPhone?: string | null;
  /** From an enrichment provider (see lib/prospeo/*, lib/floqer/*) — mirrors NewLeadInput's same
   *  two fields, just missing here until the Floqer enrich-existing-lead action needed to set them
   *  post-creation. Omit (not just falsy) to leave the stored value untouched. */
  enrichmentStatus?: string | null;
  enrichmentSource?: string | null;
  /** Admin-only in practice — the caller (server action) is responsible for that check; this
   *  function just writes whatever it's given. Omit to leave the stored createdAt untouched. */
  createdAt?: Date;
  /** M52 — manual toggle on the Edit Lead form. `undefined` (not present in the request) leaves
   *  the stored value untouched, so a caller that doesn't know about this field (were one ever
   *  added) can't accidentally reset it to false. Setting it true also blacklists the lead's phone
   *  — see markLeadDoNotContact()'s own comment for why the reverse isn't automatic. */
  doNotContact?: boolean;
};

/** Every field is optional and, if omitted (`undefined`), is left completely untouched — see
 *  updateAccountRecord's (lib/db/deals-write.ts) doc comment for the full reasoning; this mirrors
 *  it. `statusLabel`/`sourceLabel` used to default to "Open"/null the instant either was left out
 *  of the call, which was fine when every caller was one big form always submitting both, but
 *  would silently reset a lead's pipeline status on any bubble save that has nothing to do with
 *  status. `customFields` merges into the existing JSONB (jsonbMerge) instead of replacing it. */
export async function updateLeadRecord(db: AnyPgDb, id: string, input: UpdateLeadInput): Promise<void> {
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (input.firstName !== undefined) {
    const firstName = clean(input.firstName);
    if (!firstName) throw new Error("First name is required");
    set.firstName = firstName;
  }
  if (input.statusLabel !== undefined) {
    const statusLabel = clean(input.statusLabel);
    const status = statusLabel ? await ensureLeadStatus(db, statusLabel, 0, "#969696") : await getOrCreateStatusByRole(db, "open");
    set.statusId = status.id;
  }
  if (input.sourceLabel !== undefined) {
    const source = input.sourceLabel ? await ensureLeadSource(db, input.sourceLabel) : null;
    set.sourceId = source?.id ?? null;
  }
  if (input.email !== undefined) set.email = clean(input.email);
  if (input.verifiedEmail !== undefined) set.verifiedEmail = clean(input.verifiedEmail);
  if (input.verifiedPhone !== undefined) set.verifiedPhone = cleanPhone(input.verifiedPhone);
  if (input.enrichmentStatus !== undefined) set.enrichmentStatus = clean(input.enrichmentStatus);
  if (input.enrichmentSource !== undefined) set.enrichmentSource = clean(input.enrichmentSource);
  if (input.customFields !== undefined) set.customFields = jsonbMerge(leads.customFields, input.customFields);
  if (input.createdAt) set.createdAt = input.createdAt;
  if (input.doNotContact !== undefined) set.doNotContact = input.doNotContact;

  // Read before the write: markLeadDoNotContact only pushes to lemlist when the flag *changes*,
  // and after the update below it would already see `true`.
  const wasFlagged = input.doNotContact
    ? Boolean((await db.select({ dnc: leads.doNotContact }).from(leads).where(eq(leads.id, id)).limit(1))[0]?.dnc)
    : false;

  await db.update(leads).set(set).where(eq(leads.id, id));

  // Runs after the update above so it reads the just-saved verifiedPhone/customFields, not stale
  // pre-edit values (a rep could theoretically fix the phone number and check the box in the same
  // save). Deliberately not gated on "was it already true" — addToBlacklist() is idempotent.
  // Note: verifiedPhone above is unconditionally overwritten (unlike doNotContact/createdAt) — if
  // a caller checks doNotContact but omits/blanks verifiedPhone in the same call, the phone gets
  // cleared *before* markLeadDoNotContact runs, so there's nothing left to blacklist. Not a bug in
  // the real Edit Lead form (it always resubmits the current phone value), but worth knowing if
  // this function ever gets a second caller that doesn't.
  if (input.doNotContact) await markLeadDoNotContact(db, id, { wasFlagged });

  void emitWebhook(db, "lead", "updated", id);
  void syncRecordToSupermemory(db, "lead", "updated", id);
}

/** Auto-promotes a lead from "Open" to "Working" the moment any activity lands against it — a
 *  manual log, a real dialer call, or a lemlist sync all count, since a lead with logged activity
 *  is no longer just sitting untouched. Called from every path that attaches an interaction to a
 *  lead (lib/db/interactions-write.ts, lib/dialer/ingest.ts, lib/lemlist/ingest.ts).
 *
 *  No-op unless the lead's current status is exactly "Open" — a lead already further along
 *  (Working, Demo Booked, Pending Qualification, Disqualified) is never moved by this, so it can't
 *  undo a rep's deliberate stage change or resurrect a disqualified lead just because an old
 *  sequence email bounced back in. `changedBy` is null (system-triggered, not a specific user's
 *  action) — mirrors autoCreateLeadFromActivity's audit entries, which use the same convention for
 *  webhook-driven writes with no signed-in actor. */
export async function promoteLeadToWorking(db: AnyPgDb, leadId: string): Promise<void> {
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  if (!lead?.statusId) return;

  const [currentStatus] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, lead.statusId)).limit(1);
  if (currentStatus?.systemRole !== "open") return;

  const working = await getOrCreateStatusByRole(db, "working");
  await db.update(leads).set({ statusId: working.id, updatedAt: new Date() }).where(eq(leads.id, leadId));
  await db.insert(statusChangeLogs).values({
    parentType: "lead",
    parentId: leadId,
    fromStatus: currentStatus.label,
    toStatus: working.label,
    changedBy: null,
  });
  void emitWebhook(db, "lead", "updated", leadId);
  void syncRecordToSupermemory(db, "lead", "updated", leadId);
}

/** Generic status-setter for the workflow engine's "set_status" action (M141,
 *  lib/db/workflow-rules.ts) — replaces the old hardcoded promoteLeadToDemoBooked() (which only
 *  ever moved a lead to "Demo Booked" once a fixed pair of custom fields, product_type/demo_date,
 *  were both on file). Same statusId write + statusChangeLogs audit trail, but with no built-in
 *  "only from Open/Working" guard of its own: a "set_status" action only ever fires from a
 *  `field_condition` workflow rule the admin configured, and that rule's own `conditions` is what
 *  decides when it fires — a second hardcoded guard here would just silently override whatever
 *  the admin actually set up (e.g. an admin who deliberately wants a rule to fire from any status).
 *
 *  No-ops if the lead or the target status doesn't exist (renamed/deleted since the rule was set
 *  up — sanitizeActionConfig already checks at save time, this is just defensive at fire time
 *  too), or if the lead is already at that status (nothing to log). */
export async function setLeadStatusFromWorkflow(db: AnyPgDb, leadId: string, statusLabel: string, changedBy: string | null): Promise<void> {
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  if (!lead) return;

  const [toStatus] = await db.select().from(leadStatuses).where(eq(leadStatuses.label, statusLabel)).limit(1);
  if (!toStatus || toStatus.id === lead.statusId) return;

  const [fromStatus] = lead.statusId ? await db.select().from(leadStatuses).where(eq(leadStatuses.id, lead.statusId)).limit(1) : [];

  await db.update(leads).set({ statusId: toStatus.id, updatedAt: new Date() }).where(eq(leads.id, leadId));
  await db.insert(statusChangeLogs).values({
    parentType: "lead",
    parentId: leadId,
    fromStatus: fromStatus?.label ?? null,
    toStatus: toStatus.label,
    changedBy,
  });
  void emitWebhook(db, "lead", "updated", leadId);
  void syncRecordToSupermemory(db, "lead", "updated", leadId);
}

/** Flags a lead Do Not Contact and blacklists its phone number (M52) — called either when a call
 *  is logged with disposition Connected + outcome "Do not contact"
 *  (lib/db/interactions-write.ts's logManualInteraction, guarded on leadId same as
 *  promoteLeadToWorking above) or when a rep manually checks the Edit Lead form's Do Not Contact
 *  box (app/o/leads/actions.ts's updateLead). Self-fetches the lead so callers never need to
 *  thread a phone number through — resolves the same way getLeadDetail() displays it
 *  (verifiedPhone, falling back to the mobile/phone custom fields), since that's the number
 *  DialerDrawer actually dials.
 *
 *  Idempotent and safe to call even if the lead is already flagged (`addToBlacklist` no-ops on an
 *  already-blacklisted number). Deliberately one-directional: there is no matching "un-flag"
 *  function that also removes the number from `phone_blacklist` — a DNC entry should require a
 *  deliberate, explicit removal, not just falling out because someone unchecked a box (the same
 *  reasoning this app already applies to destructive actions elsewhere: easy to add, harder to
 *  undo by accident). No-ops quietly if the lead has no resolvable phone number. */
export async function markLeadDoNotContact(db: AnyPgDb, leadId: string, opts: { originIntegration?: string; wasFlagged?: boolean } = {}): Promise<void> {
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  if (!lead) return;

  await db.update(leads).set({ doNotContact: true, updatedAt: new Date() }).where(eq(leads.id, leadId));

  const cf = (lead.customFields as { mobile?: string; phone?: string } | null) ?? {};
  const phone = lead.verifiedPhone ?? normalizePhone(cf.mobile) ?? normalizePhone(cf.phone);
  if (phone) await addToBlacklist(db, phone, "do_not_contact", null);

  if (opts.wasFlagged ?? lead.doNotContact) return;
  const values = [lead.email, phone].filter((v): v is string => Boolean(v));
  if (values.length) {
    await notifyIntegrations((integration) => {
      if (integration.id !== opts.originIntegration) return integration.suppress?.(values);
    });
  }
}

/** Disqualifies a lead outright — same effect as manually picking "Disqualified" in the Lead
 *  Progression card (setDemoOutcome, app/o/leads/actions.ts), but callable from this pure-DB
 *  context with no session, for logManualInteraction's auto-disqualify-on-call-outcome path (M89:
 *  a call logged "Not interested" or "Do not contact" now disqualifies the lead the same way a
 *  rep manually disqualifying it would, instead of just leaving demoOutcome unset). Deliberately
 *  a separate function from setDemoOutcome rather than a shared refactor — that one is driven by
 *  UI input needing isValidDisqualifyReason() validation against a rep's own category/reason pick;
 *  this one is called with a fixed, code-chosen category/reason, so there's nothing to validate.
 *
 *  No-ops if the lead doesn't exist, is already converted (an Opportunity shouldn't get yanked
 *  back into the Lead pipeline by a stray call log), or is already Disqualified (idempotent, same
 *  reasoning markLeadDoNotContact above uses — a second "not interested" call on an already-
 *  disqualified lead shouldn't spam another status-change-log row). */
export async function disqualifyLead(
  db: AnyPgDb,
  leadId: string,
  category: string,
  reason: string,
  changedBy: string | null
): Promise<void> {
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  if (!lead || lead.converted || lead.demoOutcome === "Disqualified") return;

  const [fromStatus] = lead.statusId
    ? await db.select().from(leadStatuses).where(eq(leadStatuses.id, lead.statusId)).limit(1)
    : [];
  const toStatus = await getOrCreateStatusByRole(db, "disqualified");

  await db
    .update(leads)
    .set({
      demoOutcome: "Disqualified",
      disqualifyCategory: category,
      disqualifyReason: reason,
      disqualifyCompetitor: null,
      statusId: toStatus.id,
      updatedAt: new Date(),
    })
    .where(eq(leads.id, leadId));

  await db.insert(statusChangeLogs).values({
    parentType: "lead",
    parentId: leadId,
    fromStatus: fromStatus?.label ?? null,
    toStatus: toStatus.label,
    changedBy,
  });
  void emitWebhook(db, "lead", "updated", leadId);
  void syncRecordToSupermemory(db, "lead", "updated", leadId);
}

/** Bulk owner reassignment — Mass Update (Leads list view's checkbox multi-select), mirrors
 *  setAccountOwner's directness (lib/db/deals-write.ts) but with no cascade: a Lead owns nothing
 *  downstream the way an Account owns its book of Contacts/Opportunities. */
export async function bulkSetLeadOwner(db: AnyPgDb, leadIds: string[], newOwnerId: string): Promise<void> {
  if (leadIds.length === 0) return;
  await db.update(leads).set({ leadOwnerId: newOwnerId, updatedAt: new Date() }).where(inArray(leads.id, leadIds));
}

/** Soft delete (Admin-only, from the Leads list view — app/o/leads/actions.ts's bulkDeleteLeads).
 *  Sets deletedAt rather than removing the row — dial_queue_items.leadId is a NOT NULL foreign
 *  key, and a real delete would either throw or require cascading away real dial-queue/call
 *  history. Every list/detail query filters `deletedAt IS NULL` (lib/data/leads.ts) so a deleted
 *  lead simply stops showing up; nothing else about the row changes, and there's no restore UI
 *  yet — reversible only via a direct DB update. Idempotent: a no-op if already deleted. */
export async function softDeleteLeadRecord(db: AnyPgDb, leadId: string): Promise<void> {
  await db.update(leads).set({ deletedAt: new Date() }).where(eq(leads.id, leadId));
}

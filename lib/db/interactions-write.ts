/* Manually-logged activity — a rep recording a call/email/meeting/note themselves, as opposed to
   the webhook-driven paths (lib/lemlist/ingest.ts, lib/dialer/ingest.ts). Same `interactions`
   table, `source: "manual"` (a value the schema comment already anticipated). Mostly DB logic —
   a disposition-carrying call additionally triggers a couple of Lead-specific side effects
   (Do Not Contact flagging, lemlist push-back), same as promoteLeadToWorking already did before
   this file took on those. The server actions in app/o/leads/actions.ts and app/d/actions.ts wrap
   this with RBAC. */
import { and, eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { interactions, leads } from "./schema";
import { promoteLeadToWorking, markLeadDoNotContact } from "./leads-write";
import { mapCallOutcome, summarizeCallOutcome, CALL_OUTCOME_LABELS } from "../dialer/disposition";
import { notifyIntegrations } from "../integrations/catalog";
import { runFieldConditionWorkflowRules } from "./workflow-rules";
import { syncInteractionToSupermemory } from "@/lib/supermemory/sync";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type ActivityType = "call" | "email" | "meeting" | "note" | "sms";
export type ActivityDirection = "inbound" | "outbound";

export type ManualActivityInput = {
  type: ActivityType;
  direction?: ActivityDirection;
  subject?: string | null;
  body?: string | null;
  occurredAt?: Date;
  leadId?: string | null;
  contactId?: string | null;
  accountId?: string | null;
  opportunityId?: string | null;
  /** Call-only (M52) — same taxonomy the old S9N Power Dialer webhook already wrote onto
   *  `interactions.meta`/`kind`/`subject` (lib/dialer/disposition.ts), now capturable from the
   *  native DialerDrawer's wrap-up too so every call, regardless of provider, gets the same
   *  structured outcome instead of only the S9N-sourced ones having it. Ignored for any other
   *  `type`. */
  disposition?: string | null;
  sentiment?: string | null;
  /** Call/sms-only, native-dialer-only (docs/telnyx-dialer.md) — which backend actually placed
   *  this call or sent this text ("twilio" · "telnyx"), from DialerDrawer's per-call/per-text
   *  operator pickers. Left unset (null) for a simulated/demo send (no real provider placed it)
   *  and for every other activity type. */
  operator?: string | null;
  /** sms-only — the SID/id a real (non-simulated) send returned (sendDialerSms/sendTelnyxSms,
   *  app/o/leads/actions.ts), so a later delivery-status webhook can find this row again and
   *  update deliveryStatus. Null for a simulated send and for every non-sms type. */
  providerMessageId?: string | null;
};

const clean = (v: string | null | undefined) => {
  const t = (v ?? "").trim();
  return t ? t : null;
};

/** Maps a manually-picked type/direction onto the same (channel, kind) shape the webhook ingest
 *  paths use, so a manual entry reads identically in every timeline (kind==="meeting" takes
 *  display priority over channel; channel itself is unconstrained text, not an enum, so "meeting"/
 *  "note" are valid values even though only email/linkedin/call show up from the webhook paths). */
function kindFor(type: ActivityType, direction: ActivityDirection): string {
  return type === "meeting" ? "meeting" : type === "call" ? "call" : type === "note" ? "note" : type === "sms" ? "sms" : direction === "inbound" ? "reply" : "sent";
}

export async function logManualInteraction(db: AnyPgDb, input: ManualActivityInput): Promise<{ id: string }> {
  const direction = input.direction ?? "outbound";
  const hasDisposition = input.type === "call" && Boolean(input.disposition);
  const kind = hasDisposition ? mapCallOutcome(input.disposition, input.sentiment) : kindFor(input.type, direction);
  const [row] = await db
    .insert(interactions)
    .values({
      leadId: input.leadId ?? null,
      contactId: input.contactId ?? null,
      accountId: input.accountId ?? null,
      opportunityId: input.opportunityId ?? null,
      channel: input.type,
      direction,
      // A captured disposition takes over kind/subject the same way the old S9N webhook path
      // already produces them (lib/dialer/disposition.ts), so a call reads identically in every
      // timeline regardless of which flow logged it. Falls back to the generic manual-entry shape
      // otherwise (e.g. no disposition picked, or a non-call type).
      kind,
      subject: hasDisposition ? summarizeCallOutcome(input.disposition, input.sentiment) : clean(input.subject),
      body: clean(input.body),
      source: "manual",
      meta: hasDisposition ? { disposition: input.disposition, sentiment: input.sentiment ?? null } : null,
      operator: input.type === "call" || input.type === "sms" ? clean(input.operator) : null,
      providerMessageId: input.type === "sms" ? clean(input.providerMessageId) : null,
      occurredAt: input.occurredAt ?? new Date(),
    })
    .returning();
  if (input.leadId) {
    await promoteLeadToWorking(db, input.leadId);
    // Do Not Contact (M52) — same guard shape as promoteLeadToWorking above, only fires for a
    // Lead-attached call. Deliberately checked against the *computed* kind rather than the raw
    // sentiment string, so it fires from any path that can produce this kind, not just this one.
    // Unlike auto-disqualify below, this one stays a hard-coded guarantee rather than a rule an
    // admin could forget to configure — a phone-blacklist / Do Not Contact flag is a compliance-
    // adjacent effect, not a pipeline convenience.
    if (kind === "do_not_contact") await markLeadDoNotContact(db, input.leadId);
    // Auto-disqualify (M89, made rule-driven in M145) — "not interested" or "do not contact" used
    // to hard-code a disqualify via a fixed category/reason map. Now it's just the `callOutcome`
    // fact (lib/logic/record-facts.ts) fed into the same field_condition trigger every other Lead
    // save already fires — an admin builds "Call Outcome = Do Not Contact -> Disqualify with
    // [category/reason]" in the Rules tab instead of it being fixed in code. Gated on
    // hasDisposition (not every activity type) to match the exact scope the hardcoded version had.
    if (hasDisposition) {
      const [lead] = await db.select({ leadOwnerId: leads.leadOwnerId, firstName: leads.firstName }).from(leads).where(eq(leads.id, input.leadId)).limit(1);
      if (lead) {
        await runFieldConditionWorkflowRules(
          db,
          { entityType: "lead", entityId: input.leadId, ownerId: lead.leadOwnerId, recordLabel: lead.firstName, href: `/o/leads/${input.leadId}`, actorId: null },
          { callOutcome: CALL_OUTCOME_LABELS[kind] ?? kind }
        );
      }
    }
    if (hasDisposition) {
      const leadId = input.leadId;
      await notifyIntegrations((integration) => integration.callOutcome?.(db, leadId, kind));
    }
  }
  void syncInteractionToSupermemory({
    id: row.id,
    channel: row.channel,
    direction: row.direction,
    kind: row.kind,
    subject: row.subject,
    body: row.body,
    source: row.source,
    leadId: row.leadId,
    contactId: row.contactId,
    accountId: row.accountId,
    opportunityId: row.opportunityId,
    occurredAt: row.occurredAt,
  });
  return { id: row.id };
}

/** Edits an existing manually-logged interaction in place. Scoped to `source = "manual"` in the
 *  WHERE clause itself — a lemlist/dialer-synced entry reflects an external system's state and
 *  editing it here would just drift back out of sync on the next sync, so the update is a no-op
 *  (returns null) rather than silently rewriting synced history. */
export async function updateManualInteraction(db: AnyPgDb, id: string, input: ManualActivityInput): Promise<{ id: string } | null> {
  const direction = input.direction ?? "outbound";
  const [row] = await db
    .update(interactions)
    .set({
      channel: input.type,
      direction,
      kind: kindFor(input.type, direction),
      subject: clean(input.subject),
      body: clean(input.body),
      occurredAt: input.occurredAt ?? new Date(),
    })
    .where(and(eq(interactions.id, id), eq(interactions.source, "manual")))
    .returning();
  return row ? { id: row.id } : null;
}

/** Same `source = "manual"` guard as the update above. Returns whether a row was actually deleted. */
export async function deleteManualInteraction(db: AnyPgDb, id: string): Promise<boolean> {
  const [row] = await db
    .delete(interactions)
    .where(and(eq(interactions.id, id), eq(interactions.source, "manual")))
    .returning();
  return Boolean(row);
}

/** Shared by both providers' delivery-status webhooks (app/api/twilio/sms-status,
 *  app/api/telnyx/webhook's message.finalized branch) — finds the row this app itself created
 *  when it sent the text (interactions.providerMessageId, set via logManualInteraction above) and
 *  updates its delivery status. A miss (no matching row — a status event for a message this app
 *  didn't send, or one sent before this feature existed) is a silent no-op, not an error: these
 *  webhooks fire on a schedule outside this app's control and must never throw back at the
 *  provider over a row that simply doesn't exist here. Returns whether a row was actually updated. */
export async function updateDeliveryStatus(db: AnyPgDb, providerMessageId: string, status: string): Promise<boolean> {
  const [row] = await db
    .update(interactions)
    .set({ deliveryStatus: status })
    .where(eq(interactions.providerMessageId, providerMessageId))
    .returning({ id: interactions.id });
  return Boolean(row);
}

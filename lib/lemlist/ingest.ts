/* Ingest a lemlist activity into the interactions timeline.
   Shared by the webhook receiver (real-time) and the reconciliation poll (backstop) so both
   paths write through one idempotent code path — keyed on the lemlist activity id.

   Lemlist owns sending; we care mostly about inbound signals (replies, intent, unsub/bounce),
   plus outbound `sent` for timeline context.

   Auto-create: a reply (email or LinkedIn), a lemlist "interested" mark, an accepted LinkedIn
   connection request, or a positive call outcome, from someone with no existing Lead/Contact
   here, creates a new Lead — see AUTO_CREATE_KINDS and autoCreateLeadFromActivity below. */
import { resolveLemlistLeadOwnerId } from "@/lib/lemlist/owner";
import { and, eq, isNotNull } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { interactions, leads, contacts, leadStatuses } from "../db/schema";
import { getLeadById, listCampaigns, type LemlistLeadProfile } from "./client";
import { createLeadRecord, promoteLeadToWorking, disqualifyLead, markLeadDoNotContact } from "../db/leads-write";
import { getReasonByKey } from "../db/disqualify-reasons";
import { autoCreateFollowUpTask } from "../db/tasks-write";
import { appendToQueue } from "../db/dial-queue";
import { logAudit } from "../audit";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Activity = Record<string, any>;

type Mapping = { channel: string; direction: "inbound" | "outbound"; kind: string };

/** Map a lemlist activity `type` onto our (channel, direction, kind) triple. */
export function mapActivityType(type: string | undefined): Mapping {
  switch (type) {
    case "emailsReplied":
      return { channel: "email", direction: "inbound", kind: "reply" };
    case "linkedinReplied":
    case "linkedinVoiceNoteReplied":
      return { channel: "linkedin", direction: "inbound", kind: "reply" };
    // Types below confirmed against the ActivityType enum in lemlist's GET /activities spec
    // (crawled 2026-10-24) — previously these fell through to the default and were stored under
    // their raw lemlist name.
    case "whatsappReplied":
    case "whatsappVoiceNoteReplied":
      return { channel: "whatsapp", direction: "inbound", kind: "reply" };
    case "smsReplied":
      return { channel: "sms", direction: "inbound", kind: "reply" };
    case "linkedinInterested":
    case "aircallInterested":
    case "apiInterested":
    case "manualInterested":
      return { channel: type.startsWith("linkedin") ? "linkedin" : type.startsWith("aircall") ? "call" : "email", direction: "inbound", kind: "interested" };
    case "linkedinNotInterested":
    case "aircallNotInterested":
    case "apiNotInterested":
    case "manualNotInterested":
      return { channel: type.startsWith("linkedin") ? "linkedin" : type.startsWith("aircall") ? "call" : "email", direction: "inbound", kind: "not_interested" };
    case "linkedinInMailSent":
    case "linkedinInviteDone":
    case "linkedinVoiceNoteDone":
      return { channel: "linkedin", direction: "outbound", kind: "sent" };
    case "whatsappMessageSent":
    case "whatsappVoiceNoteSent":
      return { channel: "whatsapp", direction: "outbound", kind: "sent" };
    case "smsSent":
      return { channel: "sms", direction: "outbound", kind: "sent" };
    case "linkedinOpened":
      return { channel: "linkedin", direction: "inbound", kind: "opened" };
    case "whatsappMessageOpened":
    case "whatsappVoiceNoteOpened":
      return { channel: "whatsapp", direction: "inbound", kind: "opened" };
    case "meetingBooked":
      return { channel: "email", direction: "inbound", kind: "meeting_booked" };
    case "outOfOffice":
      return { channel: "email", direction: "inbound", kind: "out_of_office" };
    case "emailsInterested":
      return { channel: "email", direction: "inbound", kind: "interested" };
    case "emailsNotInterested":
      return { channel: "email", direction: "inbound", kind: "not_interested" };
    // Since 2026-03-30 lemlist emits entityUnsubscribed (whole contact) / variableUnsubscribed
    // (one email, phone or LinkedIn URL) for a real unsubscribe; emailsUnsubscribed now only means
    // "stopped because already on the unsub list" (and also covers api/manual unsubscribes).
    case "emailsUnsubscribed":
    case "entityUnsubscribed":
    case "variableUnsubscribed":
    case "apiUnsubscribed":
    case "manualUnsubscribed":
      return { channel: "email", direction: "inbound", kind: "unsubscribed" };
    case "emailsBounced":
    case "emailsFailed":
      return { channel: "email", direction: "inbound", kind: "bounced" };
    case "emailsOpened":
      return { channel: "email", direction: "inbound", kind: "opened" };
    case "emailsClicked":
      return { channel: "email", direction: "inbound", kind: "clicked" };
    case "emailsSent":
      return { channel: "email", direction: "outbound", kind: "sent" };
    case "linkedinSent":
      return { channel: "linkedin", direction: "outbound", kind: "sent" };
    // Best-guess type strings for "LinkedIn invite accepted" — lemlist's exact activity `type`
    // for this was not confirmed against a live account (unlike the email types and
    // linkedinReplied/linkedinSent above, which came from fetched docs); a couple of plausible
    // spellings are covered defensively. If none match, this event is still recorded (falls
    // through to the default case below) — it just won't trigger the "connected" auto-create
    // path until the real type string is confirmed and added here.
    case "linkedinInviteAccepted":
    case "linkedinConnected":
    case "linkedinAccepted":
      return { channel: "linkedin", direction: "inbound", kind: "connected" };
    default: {
      // Unknown/other activity — record it inbound so nothing is silently dropped. Calls are
      // common enough here to special-case: lemlist's call-step type strings weren't available
      // when this was written, but anything with "call"/"phone" in its type is at least labeled
      // with the right channel instead of falling through as "email".
      const t = (type ?? "").toLowerCase();
      const channel = t.includes("call") || t.includes("phone") ? "call" : "email";
      return { channel, direction: "inbound", kind: type ?? "other" };
    }
  }
}

/** Best-effort detection of a positive call outcome/disposition (e.g. lemlist's "Connected -
 *  Positive" call result). Lemlist's exact field name and value spelling for this weren't
 *  available when this was written — flagged by a user report of a lead whose call activity
 *  outcome was "Connected Positive" not triggering a Lead. Checks several plausible field names
 *  on the raw activity and normalizes the value (strip case/punctuation) rather than matching one
 *  exact string, the same defensive approach as the LinkedIn-accepted type guesses above. Takes
 *  priority over mapActivityType()'s `type`-based mapping when it fires.
 *
 *  Exported so the backfill route can re-run it against the raw payload (`interactions.meta`) of
 *  rows stored *before* this detection existed — their `kind` column was already permanently set
 *  by whatever mapActivityType() returned at ingest time (e.g. the literal lemlist `type` string
 *  like `aircallDone`), so filtering by the current `kind` value alone misses them entirely. */
export function isPositiveCallOutcome(a: Activity): boolean {
  const candidates = [a.outcome, a.callOutcome, a.disposition, a.result, a.status, a.type];
  return candidates.some((v) => {
    if (typeof v !== "string") return false;
    const norm = v.toLowerCase().replace(/[^a-z]/g, "");
    return norm.includes("connect") && norm.includes("posit");
  });
}

/** Kinds that create a new Lead when the activity's person doesn't already have a Lead/Contact
 *  here. Exported so the backfill route (app/api/admin/backfill-leads/route.ts) queries the exact
 *  same set instead of keeping its own copy in sync by hand — that's how "interested" and
 *  "call_positive" got missed the first two times this shipped. */
export const AUTO_CREATE_KINDS = ["reply", "connected", "interested", "call_positive"] as const;
const AUTO_CREATE_KINDS_SET = new Set<string>(AUTO_CREATE_KINDS);

const AUTO_CREATE_SOURCE_LABEL: Record<string, string> = {
  connected: "Lemlist — LinkedIn connected",
  interested: "Lemlist — positive reply",
  reply: "Lemlist — replied",
  call_positive: "Lemlist — positive call",
};

const AUTO_CREATE_SUMMARY_LABEL: Record<string, string> = {
  connected: "LinkedIn connection",
  interested: "positive reply",
  reply: "reply",
  call_positive: "positive call outcome",
};

/** Kinds hot enough to warrant an automatic same-day follow-up task (Sales Task Automation) —
 *  narrower than AUTO_CREATE_KINDS above: a LinkedIn connection alone isn't a signal to call
 *  someone back on, so "connected" is deliberately excluded here. */
const HOT_TASK_KINDS = new Set(["reply", "interested", "call_positive"]);
const HOT_TASK_TITLE: Record<string, string> = {
  reply: "replied — follow up",
  interested: "marked interested — follow up",
  call_positive: "positive call outcome — call back",
};

/** Creates a new Lead from a lemlist activity for someone not yet in the CRM. Re-checks for an
 *  existing lead right before inserting to narrow (not eliminate) the race between the webhook
 *  and the reconciliation poll both processing this person's first activity around the same
 *  time — same best-effort tolerance the rest of the lemlist integration accepts (no DB-level
 *  unique constraint on leads.lemlistLeadId either). Returns the new lead id, or null if a lead
 *  already exists, the lemlist profile didn't hydrate, or it hydrated without a usable
 *  firstName/email (createLeadRecord requires firstName; email is this app's other dedup key).
 *
 *  Exported (not just used from ingestLemlistActivity) so the backfill route
 *  (app/api/admin/backfill-leads/route.ts) can reuse it for activity that was ingested before
 *  this auto-create behavior existed — ingestLemlistActivity only runs it on a genuinely new
 *  interaction insert, so historical rows need this called directly. */
export async function autoCreateLeadFromActivity(
  db: AnyPgDb,
  lemlistLeadId: string,
  lemlistCampaignId: string | null,
  kind: string,
  fallbackEmail: string | null
): Promise<string | null> {
  const already = (
    await db.select({ id: leads.id }).from(leads).where(eq(leads.lemlistLeadId, lemlistLeadId)).limit(1)
  )[0];
  if (already) return null;

  const profile = await getLeadById(lemlistLeadId).catch((e) => {
    console.error(`lemlist: failed to hydrate lead ${lemlistLeadId} for auto-create`, e);
    return null;
  });

  const firstName = profile?.firstName;
  const email = profile?.email ?? fallbackEmail;
  if (!firstName || !email) return null;

  const existingByEmail = (await db.select({ id: leads.id }).from(leads).where(eq(leads.email, email)).limit(1))[0];
  if (existingByEmail) return null;

  const customFields = Object.fromEntries(
    Object.entries({
      ...profile?.extra, // everything lemlist had that isn't one of the named fields below
      last_name: profile?.lastName,
      organisation: profile?.companyName,
      job_title: profile?.jobTitle,
      website: profile?.companyDomain,
    }).filter(([, v]) => v != null && v !== "")
  );

  const { id } = await createLeadRecord(db, {
    firstName,
    email,
    // No statusLabel — createLeadRecord's own default resolves the status tagged "open" by role,
    // not a hardcoded "Open" string, so this stays correct even if Admin → Pipeline renames it.
    sourceLabel: AUTO_CREATE_SOURCE_LABEL[kind] ?? "Lemlist — activity",
    customFields,
    // Same field buildDialQueue()/importLemlistLeads() already set at creation — omitted here
    // before, which meant a lead created on this path had no phone anywhere, so the queue's own
    // no-phone auto-skip (lib/db/dial-queue.ts's resolveCurrentQueueLead) silently skipped it the
    // moment anyone opened the queue.
    verifiedPhone: profile?.phone ?? null,
    lemlistLeadId,
    lemlistCampaignId,
    leadOwnerId: await resolveLemlistLeadOwnerId(db),
  });

  await logAudit(db, {
    actorId: null,
    action: "lead.auto_created_from_lemlist",
    entityType: "lead",
    entityId: id,
    summary: `Auto-created ${firstName} from a lemlist ${AUTO_CREATE_SUMMARY_LABEL[kind] ?? "activity"}`,
  });

  return id;
}

/** Best-effort reply/body text across the field names lemlist has used. */
function extractBody(a: Activity): string | null {
  return a.text ?? a.body ?? a.message ?? a.content ?? a.messageText ?? a.snippet ?? null;
}

/** Patches a lead's company/domain/title/last-name from an already-fetched lemlist profile,
 *  filling in only currently-missing keys — mirrors the same fill-only-if-missing backfill
 *  lib/dialer/ingest.ts already does for leads it matches rather than creates, so a rep's manual
 *  edit is never clobbered. Exported so the one-off Organization backfill route
 *  (app/api/admin/backfill-lead-organisations/route.ts) can reuse the exact same patch logic for
 *  leads it hydrates via getLeadByEmail rather than getLeadById. */
export async function applyOrganisationPatch(
  db: AnyPgDb,
  leadRow: typeof leads.$inferSelect,
  profile: LemlistLeadProfile
): Promise<void> {
  const existingCf = (leadRow.customFields as Record<string, unknown> | null) ?? {};
  // Extra lemlist fields (custom CSV columns, enrichment data) fill in only the ones this lead
  // doesn't already have a value for — same no-clobber rule as organisation/website/job_title/last_name.
  const missingExtra = Object.fromEntries(Object.entries(profile.extra).filter(([k]) => !existingCf[k]));
  const patch = Object.fromEntries(
    Object.entries({
      ...missingExtra,
      organisation: existingCf.organisation ? undefined : profile.companyName,
      website: existingCf.website ? undefined : profile.companyDomain,
      job_title: existingCf.job_title ? undefined : profile.jobTitle,
      last_name: existingCf.last_name ? undefined : profile.lastName,
    }).filter(([, v]) => v != null && v !== "")
  );
  if (Object.keys(patch).length === 0) return;

  await db
    .update(leads)
    .set({ customFields: { ...existingCf, ...patch } })
    .where(eq(leads.id, leadRow.id));
}

/** Fills in a matched (not newly-created) lead's company/domain/title/last-name from lemlist when
 *  missing. Without this, a lead created without company data (manual entry, a CSV import missing
 *  a company column, or auto-created before lemlist's profile had hydrated) never gets its
 *  Organization/Website backfilled no matter how much later activity arrives, since
 *  ingestLemlistActivity only ever writes customFields on the create-new-lead path. Only hydrates
 *  lemlist (a real HTTP call) when there's actually something missing to fill — checks organisation
 *  AND website, not just organisation, so a lead that already has one but not the other (e.g. it was
 *  backfilled before website was captured) still gets picked up on its next activity. */
async function backfillLeadCompanyFields(
  db: AnyPgDb,
  leadRow: typeof leads.$inferSelect,
  lemlistLeadId: string
): Promise<void> {
  const existingCf = (leadRow.customFields as Record<string, unknown> | null) ?? {};
  if (existingCf.organisation && existingCf.website) return;

  const profile = await getLeadById(lemlistLeadId).catch((e) => {
    console.error(`lemlist: failed to hydrate lead ${lemlistLeadId} for company backfill`, e);
    return null;
  });
  if (!profile) return;

  await applyOrganisationPatch(db, leadRow, profile);
}

export type IngestResult =
  | { ok: true; status: "inserted" | "duplicate" | "ignored"; kind: string; leadMatched: boolean }
  | { ok: false; reason: string };

/**
 * Upsert one lemlist activity as an interaction.
 * Idempotent: a repeated activity id is a no-op ("duplicate").
 */
export async function ingestLemlistActivity(db: AnyPgDb, a: Activity): Promise<IngestResult> {
  const activityId: string | undefined = a._id ?? a.id ?? a.activityId;
  if (!activityId) return { ok: false, reason: "activity has no id" };

  const map = mapActivityType(a.type);
  if (isPositiveCallOutcome(a)) {
    map.channel = "call";
    map.direction = "inbound";
    map.kind = "call_positive";
  }
  const email: string | undefined = a.leadEmail ?? a.email;
  const lemlistLeadId: string | undefined = a.leadId ?? a.lead;
  const lemlistCampaignId: string | undefined = a.campaignId ?? a.campaign;

  // Resolve the local person: lemlist lead id first, then email. Lead (pre-conversion) is the
  // primary target in V1; also try to attach a contact + its account when one exists.
  let leadRow = lemlistLeadId
    ? (await db.select().from(leads).where(eq(leads.lemlistLeadId, lemlistLeadId)).limit(1))[0]
    : undefined;
  if (!leadRow && email) {
    leadRow = (await db.select().from(leads).where(eq(leads.email, email)).limit(1))[0];
  }

  let contactRow = lemlistLeadId
    ? (await db.select().from(contacts).where(eq(contacts.lemlistLeadId, lemlistLeadId)).limit(1))[0]
    : undefined;
  if (!contactRow && email) {
    contactRow = (await db.select().from(contacts).where(eq(contacts.email, email)).limit(1))[0];
  }

  const occurredAt = a.createdAt ? new Date(a.createdAt) : new Date();

  const inserted = await db
    .insert(interactions)
    .values({
      leadId: leadRow?.id ?? null,
      contactId: contactRow?.id ?? null,
      accountId: contactRow?.accountId ?? null,
      channel: map.channel,
      direction: map.direction,
      kind: map.kind,
      subject: a.subject ?? a.emailSubject ?? null,
      body: extractBody(a),
      source: "lemlist",
      lemlistActivityId: activityId,
      lemlistCampaignId: lemlistCampaignId ?? null,
      lemlistLeadId: lemlistLeadId ?? null,
      messageId: a.messageId ?? null,
      meta: a,
      occurredAt: Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt,
    })
    .onConflictDoNothing({ target: interactions.lemlistActivityId })
    .returning({ id: interactions.id });

  // An existing lead matched by this activity gets its company/title backfilled if missing
  // (imported without one, or auto-created before lemlist's profile had hydrated) — gated on a
  // genuinely new activity (not a duplicate replay); backfillLeadCompanyFields itself skips the
  // lemlist hydrate call when the lead already has a company on file.
  if (inserted.length && leadRow && lemlistLeadId) {
    await backfillLeadCompanyFields(db, leadRow, lemlistLeadId);
  }

  // A genuinely new reply or accepted LinkedIn connection from someone not yet in the CRM
  // creates a Lead — skipped on a duplicate replay (already handled the first time) and when a
  // Lead/Contact already matched above.
  let autoCreatedLeadId: string | null = null;
  if (inserted.length && lemlistLeadId && !leadRow && !contactRow && AUTO_CREATE_KINDS_SET.has(map.kind)) {
    autoCreatedLeadId = await autoCreateLeadFromActivity(
      db,
      lemlistLeadId,
      lemlistCampaignId ?? null,
      map.kind,
      email ?? null
    );
    if (autoCreatedLeadId) {
      await db.update(interactions).set({ leadId: autoCreatedLeadId }).where(eq(interactions.id, inserted[0].id));
    }
  }

  const finalLeadId = leadRow?.id ?? autoCreatedLeadId;
  // Any genuinely new activity (not a duplicate replay) against a lead still sitting at "Open"
  // promotes it to "Working" — including a freshly auto-created lead, since the activity that
  // triggered its creation already counts.
  if (inserted.length && finalLeadId) {
    await promoteLeadToWorking(db, finalLeadId);
  }

  // An unsubscribe flags the lead Do Not Contact (and blacklists its phone), so neither the
  // dialer nor a later enrolment reaches someone who opted out.
  if (inserted.length && finalLeadId && map.kind === "unsubscribed") {
    await markLeadDoNotContact(db, finalLeadId, { originIntegration: "lemlist" });
  }

  // A hot signal (reply/interested/positive-call) against a lead we already know or just
  // created gets an automatic same-day follow-up task, instead of relying on someone spotting
  // it in the activity feed.
  if (inserted.length && finalLeadId && HOT_TASK_KINDS.has(map.kind)) {
    const name =
      leadRow?.firstName ??
      (await db.select({ firstName: leads.firstName }).from(leads).where(eq(leads.id, finalLeadId)).limit(1))[0]
        ?.firstName ??
      "Lead";
    await autoCreateFollowUpTask(db, {
      title: `${name} ${HOT_TASK_TITLE[map.kind]}`,
      leadId: finalLeadId,
      ownerId: leadRow?.leadOwnerId ?? null,
    });
  }

  return {
    ok: true,
    status: inserted.length ? "inserted" : "duplicate",
    kind: map.kind,
    leadMatched: Boolean(leadRow || contactRow || autoCreatedLeadId),
  };
}

export type LeadAddedResult =
  | { ok: true; status: "created" | "matched"; leadId: string }
  | { ok: false; reason: string };

/** Gets a lead (freshly created or matched to an existing one) into its owner's queue — the whole
 *  point of pulling someone into the CRM this way is that a rep can actually call them, so neither
 *  path should leave them stranded with no queue entry. Logs (not throws) when there's no owner to
 *  queue against, the one gap in this flow: there's no "assign lead to rep" concept anywhere in
 *  this codebase today (dial_queue_items.ownerId is always whichever rep ran buildDialQueue(), or
 *  createLeadRecord()'s own "first user on file" default for a fresh create), so a lead with no
 *  leadOwnerId is simply left off any queue rather than guessing one. */
async function queueExistingLead(db: AnyPgDb, leadRow: typeof leads.$inferSelect): Promise<void> {
  if (!leadRow.leadOwnerId) {
    console.warn(`lemlist: enrolled lead ${leadRow.id} has no leadOwnerId — skipping queue append`);
    return;
  }
  await appendToQueue(db, leadRow.leadOwnerId, leadRow.id);
}

/**
 * Ingest a lemlist "lead added to campaign" enrollment event — the webhook-push replacement for
 * the manual "Import from Lemlist" browse-and-import flow (docs/lemlist-sync.md slice 4). Unlike
 * ingestLemlistActivity() above, an enrollment isn't a timeline event (no interactions row). Either
 * way — a brand-new Lead created here, or someone already in the CRM matched and campaign-linked —
 * ends with them in their owner's call queue (queueExistingLead()), so this webhook doesn't just
 * populate CRM records nobody ever calls.
 *
 * Dedup key is **email first** (per product decision — email is the definitive uniqueness key for
 * this flow), falling back to lemlistLeadId as a secondary match for people who somehow don't have
 * an email on file yet.
 */
export async function ingestLemlistLeadAdded(db: AnyPgDb, a: Activity): Promise<LeadAddedResult> {
  const lemlistLeadId: string | undefined = a.leadId ?? a.lead ?? a._id;
  const lemlistCampaignId: string | undefined = a.campaignId ?? a.campaign;
  const email: string | undefined = a.leadEmail ?? a.email;

  if (!email && !lemlistLeadId) return { ok: false, reason: "activity has no email or lead id" };

  let existing = email
    ? (await db.select().from(leads).where(eq(leads.email, email)).limit(1))[0]
    : undefined;
  if (!existing && lemlistLeadId) {
    existing = (await db.select().from(leads).where(eq(leads.lemlistLeadId, lemlistLeadId)).limit(1))[0];
  }

  if (existing) {
    // Fill-only-if-missing — never overwrite an existing campaign linkage. Note leads.lemlistCampaignId
    // is a single column, so a second enrollment for someone already tied to a different campaign
    // won't be reflected here; acceptable given the current one-campaign-per-lead schema.
    if (lemlistCampaignId && !existing.lemlistCampaignId) {
      await db.update(leads).set({ lemlistCampaignId }).where(eq(leads.id, existing.id));
    }
    await queueExistingLead(db, existing);
    return { ok: true, status: "matched", leadId: existing.id };
  }

  if (!lemlistLeadId) return { ok: false, reason: "no lead id to hydrate a new lead from" };

  const profile = await getLeadById(lemlistLeadId).catch((e) => {
    console.error(`lemlist: failed to hydrate lead ${lemlistLeadId} for enrollment auto-create`, e);
    return null;
  });

  const firstName = profile?.firstName;
  const resolvedEmail = profile?.email ?? email;
  if (!firstName || !resolvedEmail) return { ok: false, reason: "lemlist profile missing firstName/email" };

  // Re-check right before inserting — narrows (not eliminates) the race between this webhook and
  // a concurrent enrollment/activity event for the same brand-new person, same tolerance as
  // autoCreateLeadFromActivity() above.
  const raceMatch = (
    await db.select().from(leads).where(eq(leads.email, resolvedEmail)).limit(1)
  )[0];
  if (raceMatch) {
    if (lemlistCampaignId && !raceMatch.lemlistCampaignId) {
      await db.update(leads).set({ lemlistCampaignId }).where(eq(leads.id, raceMatch.id));
    }
    await queueExistingLead(db, raceMatch);
    return { ok: true, status: "matched", leadId: raceMatch.id };
  }

  const customFields = Object.fromEntries(
    Object.entries({
      ...profile?.extra,
      last_name: profile?.lastName,
      organisation: profile?.companyName,
      job_title: profile?.jobTitle,
      website: profile?.companyDomain,
    }).filter(([, v]) => v != null && v !== "")
  );

  const { id } = await createLeadRecord(db, {
    firstName,
    email: resolvedEmail,
    // No statusLabel — see autoCreateLeadFromActivity's identical comment above.
    sourceLabel: "Lemlist — campaign enrollment",
    customFields,
    // Same gap as autoCreateLeadFromActivity() above, same fix — see that comment. This is the
    // dominant path for "leads imported via lemlist never get called": queueExistingLead() below
    // DOES insert a dial_queue_items row, but with no phone anywhere on the lead, the queue itself
    // immediately auto-skips that row the first time the owner opens it — so it looked exactly
    // like the lead was never queued at all.
    verifiedPhone: profile?.phone ?? null,
    lemlistLeadId,
    lemlistCampaignId: lemlistCampaignId ?? null,
    leadOwnerId: await resolveLemlistLeadOwnerId(db),
  });

  await logAudit(db, {
    actorId: null,
    action: "lead.auto_created_from_lemlist_enrollment",
    entityType: "lead",
    entityId: id,
    summary: `Auto-created ${firstName} from a lemlist campaign enrollment webhook`,
  });

  // Get the freshly-created lead into a queue too — the earlier version of this function only
  // queued a *matched* lead, on the assumption that plain creation was "out of scope." That left a
  // real gap: a brand-new lead had no path onto any queue except a rep manually running "Build
  // Queue" and happening to select them, which defeats the point of pulling them in automatically.
  // Re-fetches the row (createLeadRecord() only returns the id) so queueExistingLead() can reuse
  // the exact same owner-check/append logic as the matched-lead path above, rather than duplicating
  // createLeadRecord()'s "first user on file" default-owner logic here.
  const [newLead] = await db.select().from(leads).where(eq(leads.id, id)).limit(1);
  if (newLead) await queueExistingLead(db, newLead);

  return { ok: true, status: "created", leadId: id };
}

/** Auto-disqualifies leads whose lemlist cadence has been archived, direct ask: a dead cadence
 *  shouldn't leave leads sitting untouched in the pipeline forever. Scoped deliberately narrow:
 *
 *  - Only "archived" counts as "over" — not "paused" (a rep might pause a campaign for a week
 *    without meaning to give up on everyone in it) and not "ended"/other terminal-sounding
 *    strings, since lemlist's exact status vocabulary beyond running/paused/archived has never
 *    been confirmed against a live account (see campaignInfoById's own comment, lib/data/leads.ts)
 *    — better to under-fire than guess wrong and disqualify active leads on a status that doesn't
 *    actually mean "over."
 *  - Only Open/Working leads are touched. A lead already at Demo Booked, Pending Qualification,
 *    Converted, or already Disqualified is left alone — real pipeline progress (or a real prior
 *    outcome) is unrelated to whether the *original* cadence that enrolled them is still running.
 *  - Goes through disqualifyLead() (lib/db/leads-write.ts), which is already idempotent (a no-op
 *    on an already-Disqualified or converted lead) — safe to call on every poll without needing
 *    its own "already handled" bookkeeping, and it's the same self-loop-safe path M89's
 *    auto-disqualify-on-call-outcome uses, so this can't reproduce the funnel self-loop bug
 *    (M96) a naive direct statusChangeLogs insert here could have.
 *
 *  changedBy: null — no signed-in actor, same convention every other webhook/cron-driven status
 *  change in this codebase uses (promoteLeadToWorking, disqualifyLead's own M89 caller). */
export async function disqualifyLeadsFromArchivedCampaigns(db: AnyPgDb): Promise<{ disqualified: number; leadIds: string[] }> {
  const campaigns = await listCampaigns();
  const archivedCampaignIds = new Set(campaigns.filter((c) => c.status?.toLowerCase() === "archived").map((c) => c.id));
  if (archivedCampaignIds.size === 0) return { disqualified: 0, leadIds: [] };

  // M146 — looked up by systemKey (lib/db/disqualify-reasons.ts), not the literal "Cadence
  // Status"/"End of Cadence" strings, so an admin renaming this reason from Admin → Pipeline
  // doesn't silently stop this path from working. No matching row (e.g. someone deleted every
  // seeded reason on a fresh, unbackfilled database) means nothing to tag leads with — skip
  // rather than fabricate a category/reason pair that was never admin-approved.
  const archivedReason = await getReasonByKey(db, "archived_cadence");
  if (!archivedReason) return { disqualified: 0, leadIds: [] };

  const rows = await db
    .select({ id: leads.id, lemlistCampaignId: leads.lemlistCampaignId, statusRole: leadStatuses.systemRole })
    .from(leads)
    .leftJoin(leadStatuses, eq(leads.statusId, leadStatuses.id))
    .where(and(eq(leads.converted, false), isNotNull(leads.lemlistCampaignId)));

  const leadIds: string[] = [];
  for (const r of rows) {
    if (!r.lemlistCampaignId || !archivedCampaignIds.has(r.lemlistCampaignId)) continue;
    if (r.statusRole !== "open" && r.statusRole !== "working") continue;
    await disqualifyLead(db, r.id, archivedReason.category, archivedReason.reason, null);
    leadIds.push(r.id);
  }
  return { disqualified: leadIds.length, leadIds };
}

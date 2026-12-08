/* Push a native DialerDrawer call disposition back to lemlist (M52 follow-up) — the missing half
   of the sync described in docs/lemlist-sync.md's table ("Engine → Lemlist: API on user action").
   Previously the only outbound push was pauseLead() on lead conversion; a call logged with a real
   disposition (lib/dialer/disposition.ts) never told lemlist anything, so a lead's campaign state
   there drifted from what actually happened on the phone. Scoped narrowly to the outcomes that
   map onto a real lemlist action — a neutral outcome (voicemail, no answer, "connected" with no
   further sentiment) has nothing meaningful to push, so this stays a no-op for those.

   Trigger set and endpoint shapes confirmed against S9N Power Dialer's real, actively-maintained
   `update.js` (read access granted directly by the user, M52 follow-up) — this originally shipped
   as an unverified guess (single "interested" endpoint with a boolean body, email-keyed,
   `not_interested` alone triggering a pause) that turned out wrong on several counts: every
   pause/interested/notInterested call is keyed by `lemlistLeadId`, not email; `bad_number`
   (wrong number / not in service) also pauses, not just `not_interested`/`do_not_contact`;
   interested/notInterested are two distinct body-less endpoints, not one with a flag.

   Deliberately NOT attempting "mark task done" here — S9N's real `update.js` does have this
   (`PATCH /tasks {id, done:true}`), simpler than assumed when this was first scoped, but it needs
   a `lemlistTaskId` this app doesn't currently fetch/store anywhere. Real fast-follow candidate,
   not bundled into this round. */
import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { leads } from "../db/schema";
import { lemlistConfigured, pauseLeadById, unsubscribeLead, markLeadInterested, markLeadNotInterested } from "./client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

const PAUSE_TRIGGER_KINDS = new Set(["bad_number", "not_interested", "do_not_contact"]);

/** Best-effort, never throws — a lemlist hiccup must never block the call log that already
 *  committed. */
export async function pushCallOutcomeToLemlist(db: AnyPgDb, leadId: string, kind: string): Promise<void> {
  if (!lemlistConfigured()) return;
  if (kind !== "do_not_contact" && kind !== "call_positive" && kind !== "not_interested" && kind !== "bad_number") return;

  const [lead] = await db
    .select({ email: leads.email, campaignId: leads.lemlistCampaignId, lemlistLeadId: leads.lemlistLeadId })
    .from(leads)
    .where(eq(leads.id, leadId))
    .limit(1);
  if (!lead?.lemlistLeadId || !lead.campaignId) return; // not a lemlist-sourced lead — nothing to push to

  try {
    if (kind === "call_positive") {
      await markLeadInterested(lead.campaignId, lead.lemlistLeadId);
      return;
    }
    if (kind === "not_interested") {
      await markLeadNotInterested(lead.campaignId, lead.lemlistLeadId);
    }
    // Every PAUSE_TRIGGER_KINDS outcome pauses — matches S9N's real breadth (bad_number covers its
    // wrong_number/not_in_service, not_interested covers its no_interest/bad_fit).
    if (PAUSE_TRIGGER_KINDS.has(kind)) {
      await pauseLeadById(lead.lemlistLeadId);
    }
    if (kind === "do_not_contact") {
      // Additionally unsubscribe — a durable, all-channel stop on top of the pause every other
      // trigger gets. Deliberate divergence from S9N (see unsubscribeLead()'s own comment).
      if (lead.email) await unsubscribeLead(lead.campaignId, lead.email);
    }
  } catch (e) {
    console.error(`lemlist pushback: failed for lead ${leadId} (kind=${kind})`, e);
  }
}

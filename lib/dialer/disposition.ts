/* Shared call disposition/sentiment taxonomy — originally the S9N Power Dialer's own vocabulary
   (lib/dialer/ingest.ts, M28/M29), pulled out into its own pure module (M52) so the native
   DialerDrawer can offer the same picker at wrap-up instead of only free-text notes. Deliberately
   no DB/server imports here — this needs to be safe to import from a "use client" component. */

export const DISP_LABELS: Record<string, string> = {
  connected: "Connected",
  left_voicemail: "Left voicemail",
  no_answer: "No answer",
  busy: "Busy",
  wrong_number: "Wrong number",
  not_in_service: "Not in service",
  rejected: "Rejected",
};

export const SENT_LABELS: Record<string, string> = {
  meeting_scheduled: "Meeting scheduled",
  demo_scheduled: "Demo scheduled",
  interested: "Interested",
  callback: "Call back",
  no_interest: "No interest",
  bad_fit: "Bad fit",
  gatekeeper: "Gatekeeper",
  existing_opp: "Existing opp",
  customer: "Customer",
  timeline_6_12: "Timeline 6-12mo",
  rescheduling: "Rescheduling",
  referred: "Referred",
  do_not_contact: "Do not contact",
};

/** Ordered {value,label} lists for a <select> — Object.entries preserves insertion order, same
 *  order as the old S9N dialer's own picker. */
export const CALL_DISPOSITIONS: { value: string; label: string }[] = Object.entries(DISP_LABELS).map(([value, label]) => ({ value, label }));
export const CALL_SENTIMENTS: { value: string; label: string }[] = Object.entries(SENT_LABELS).map(([value, label]) => ({ value, label }));

/** Only meaningful once disposition === "connected" — every other disposition is a terminal
 *  outcome with nothing further to record. */
export const SENTIMENT_APPLIES_TO = "connected";

/** Positive sentiments — a call that earned a meeting/demo or clear buying interest. Mirrors
 *  lemlist ingest's `call_positive` kind so every provider (lemlist, the old S9N webhook, and now
 *  the native DialerDrawer) lands on the same taxonomy (the Replies surface and
 *  AUTO_CREATE_KINDS already key off this string). */
const POSITIVE_SENTIMENTS = new Set(["meeting_scheduled", "demo_scheduled", "interested", "existing_opp"]);
const NEGATIVE_SENTIMENTS = new Set(["no_interest", "bad_fit"]);

/** Map a (disposition, sentiment) pair onto our interactions.kind taxonomy. */
export function mapCallOutcome(disposition: string | undefined | null, sentiment: string | undefined | null): string {
  const d = disposition ?? "";
  const s = sentiment ?? "";
  if (d === "connected") {
    if (s === "do_not_contact") return "do_not_contact";
    if (POSITIVE_SENTIMENTS.has(s)) return "call_positive";
    if (NEGATIVE_SENTIMENTS.has(s)) return "not_interested";
    return "connected"; // callback, rescheduling, gatekeeper, customer, timeline_6_12, referred, or unset
  }
  if (d === "left_voicemail") return "voicemail";
  if (d === "no_answer" || d === "busy" || d === "rejected") return "no_answer";
  if (d === "wrong_number" || d === "not_in_service") return "bad_number";
  return "call";
}

/** "Connected — Interested" / "Left voicemail" / etc — used as the interaction's subject so it
 *  reads identically in every timeline regardless of which provider logged it. */
export function summarizeCallOutcome(disposition: string | undefined | null, sentiment: string | undefined | null): string {
  const dLabel = disposition ? (DISP_LABELS[disposition] ?? disposition) : "Call logged";
  const sLabel = sentiment ? (SENT_LABELS[sentiment] ?? sentiment) : null;
  return sLabel ? `${dLabel} — ${sLabel}` : dLabel;
}

/** M145 — friendly labels for exactly the 8 values mapCallOutcome() can return. Used as the
 *  "Call Outcome" fact's option list in the Workflow Rules condition builder (lib/logic/
 *  record-facts.ts's LEAD_TYPED_CANDIDATES) and as the value written into that fact when a call
 *  is logged (lib/db/interactions-write.ts) — the same map on both ends means the value an admin
 *  picks in the UI and the value a rule actually evaluates against can never drift apart. */
export const CALL_OUTCOME_LABELS: Record<string, string> = {
  connected: "Connected",
  voicemail: "Left voicemail",
  no_answer: "No answer",
  bad_number: "Bad number",
  call_positive: "Positive outcome",
  not_interested: "Not interested",
  do_not_contact: "Do not contact",
  call: "Call logged (no outcome captured)",
};

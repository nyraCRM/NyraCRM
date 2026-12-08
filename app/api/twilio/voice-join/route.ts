/* Answer webhook for a PowerDial queue's REST-created outbound leg (see ../voice/route.ts's
   PowerDial branch) — ported from S9N-Dialer-CompanyAcct's real, currently-maintained
   voice_join.js (single-leg branch only; its Sync-doc-coordinated parallel-line branch is real
   N-simultaneous-line dialing, still out of scope, see docs/twilio-dialer.md §7).

   Twilio only reaches this once the outbound leg's synchronous AMD has already resolved
   (machineDetection: 'Enable', asyncAmd: 'false' on the REST create), so `AnsweredBy` is already
   populated on this very request — no separate poll/status round trip needed for the detection
   itself. **Human, confirmed** -> bridge into the same conference the browser already joined;
   nothing recorded here at all, this leg goes on to a real, rep-controlled call (see
   amd-status.ts's own comment for why that boundary matters). **Anything else** -> record the
   reason (M62, lib/db/dial-auto-outcomes.ts) before ending the parent (browser) call via the REST
   API and hanging up this leg; the browser's existing call.on('disconnect') handler
   (useDialerCall.ts) already reacts to the parent call ending — PowerDialQueue.tsx does one GET
   against /api/twilio/dial-outcome/[callSid] right then, finds this row, and auto-disposes as
   "No answer" + advances to the next lead instead of showing the rep a manual wrap-up for a call
   nobody was ever on.

   M63 fix: this used to bridge as human *unless* `AnsweredBy` was clearly `machine_*`/`fax` —
   which meant Twilio's third, common outcome, `unknown` (AMD couldn't conclusively classify
   within `machineDetectionTimeout`, e.g. a voicemail system that's slow to start its greeting),
   fell through to the human branch by default and sat bridged into the conference indefinitely —
   a real production report: a call to voicemail that AMD never resolved ran 1:42 with nobody on
   the line, because it was never `machine_*`, so the old check never caught it. Flipped to the
   conservative direction instead: only bridge when Twilio has *positively* confirmed
   `AnsweredBy === "human"`; every other value (machine, fax, or an inconclusive `unknown`)
   auto-disposes. This can never falsely treat a real human as "not human" — `human` is Twilio's
   own stable, documented value for a confirmed live pickup — it only stops treating "we don't
   actually know" as if it meant "yes, definitely a person." */
import twilio from "twilio";
import { validateTwilioSignature, twilioWebhookBaseUrl, getTwilioClient } from "@/lib/twilio/client";
import { hasDb, getDb } from "@/lib/db/client";
import { recordAutoOutcome, type AutoOutcomeReason } from "@/lib/db/dial-auto-outcomes";

export const runtime = "nodejs";

const MAX_CALL_SECS = 900;

function xml(twiml: InstanceType<typeof twilio.twiml.VoiceResponse>) {
  return new Response(twiml.toString(), { headers: { "Content-Type": "text/xml" } });
}

export async function POST(req: Request) {
  const form = await req.formData();
  const params: Record<string, string> = {};
  for (const [k, v] of form.entries()) params[k] = String(v);

  const baseUrl = twilioWebhookBaseUrl();
  const signature = req.headers.get("X-Twilio-Signature");
  const incoming = new URL(req.url);
  const signedUrl = baseUrl ? baseUrl.replace(/\/$/, "") + incoming.pathname + incoming.search : req.url;
  if (!validateTwilioSignature(signature, signedUrl, params)) {
    return new Response("invalid signature", { status: 403 });
  }

  const confName = incoming.searchParams.get("conf") ?? "";
  const parentCallSid = incoming.searchParams.get("parentCallSid") ?? "";
  const answeredBy = params.AnsweredBy || "";
  const isHuman = answeredBy === "human";
  const isMachine = answeredBy.startsWith("machine") || answeredBy === "fax";
  const reason: AutoOutcomeReason = isMachine ? "machine" : "unknown"; // unknown covers AMD's genuine "unknown" result and any other unexpected value

  const twiml = new twilio.twiml.VoiceResponse();

  if (!isHuman) {
    if (parentCallSid) {
      if (hasDb()) {
        try {
          await recordAutoOutcome(getDb(), parentCallSid, reason);
        } catch (e) {
          console.error("voice-join: failed to record auto-outcome", e);
        }
      }
      try {
        await getTwilioClient().calls(parentCallSid).update({ status: "completed" });
      } catch (e) {
        console.error("voice-join: failed to end parent call after a non-human answer", e);
      }
    }
    twiml.hangup();
    return xml(twiml);
  }

  // Human, positively confirmed — bridge into the conference the browser is already sitting in.
  // waitUrl:"" (M64, same as ../voice/route.ts's own join) — silences Twilio's default hold music
  // rather than playing it to this leg for the brief moment before it's bridged to the rep; has no
  // effect at all once both legs are present, so the real call audio is untouched either way.
  const dial = twiml.dial({ timeLimit: MAX_CALL_SECS });
  dial.conference({ startConferenceOnEnter: true, endConferenceOnExit: true, waitUrl: "" }, confName);
  return xml(twiml);
}

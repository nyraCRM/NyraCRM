/* Status callback for a PowerDial queue's REST-created outbound leg (see ../voice/route.ts) —
   ported from S9N-Dialer-CompanyAcct's real, currently-maintained amd_status.js. Only fires for
   terminal non-connects (no-answer/failed/busy/canceled — the statusCallbackEvent list the outbound
   call was created with, including the 55s ring timeout set there) — a leg that gets answered and
   AMD-resolved goes through voice-join instead, not here. Records the reason (M62,
   lib/db/dial-auto-outcomes.ts) then ends the parent (browser) call via the REST API so the
   browser's existing call.on('disconnect') handler (useDialerCall.ts) fires and PowerDialQueue can
   auto-dispose as "No answer" + advance, same as when voice-join kills it for a detected machine —
   a call was never connected here, so there's nothing for the rep to manually disposition. */
import twilio from "twilio";
import { validateTwilioSignature, twilioWebhookBaseUrl, getTwilioClient } from "@/lib/twilio/client";
import { hasDb, getDb } from "@/lib/db/client";
import { recordAutoOutcome, type AutoOutcomeReason } from "@/lib/db/dial-auto-outcomes";

export const runtime = "nodejs";

// Twilio's raw CallStatus values -> our own reason vocabulary (the "no-answer" -> "no_answer"
// underscore swap is the only actual rename; kept as an explicit map rather than a
// string-replace so an unrecognized future CallStatus value fails loudly instead of silently
// coercing into something wrong).
const STATUS_REASON: Record<string, AutoOutcomeReason> = {
  "no-answer": "no_answer",
  failed: "failed",
  busy: "busy",
  canceled: "canceled",
};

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

  const twiml = new twilio.twiml.VoiceResponse();
  const reason = STATUS_REASON[params.CallStatus || ""];
  if (!reason) {
    return new Response(twiml.toString(), { headers: { "Content-Type": "text/xml" } });
  }

  const parentCallSid = incoming.searchParams.get("parentCallSid") ?? "";
  if (parentCallSid) {
    if (hasDb()) {
      try {
        await recordAutoOutcome(getDb(), parentCallSid, reason);
      } catch (e) {
        console.error("amd-status: failed to record auto-outcome", e);
      }
    }
    try {
      await getTwilioClient().calls(parentCallSid).update({ status: "completed" });
    } catch (e) {
      console.error("amd-status: failed to end parent call after a terminal outbound status", e);
    }
  }

  return new Response(twiml.toString(), { headers: { "Content-Type": "text/xml" } });
}

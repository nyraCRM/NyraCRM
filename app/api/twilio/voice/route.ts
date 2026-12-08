/* Outbound TwiML — the Voice Access Token's TwiML App points its Voice Request URL here.
   Direct-dial branch ported from S9N-Dialer-CompanyAcct's voice.js in Phase 1 (M50). The
   PowerDial branch below (Phase 2 queue, docs/twilio-dialer.md) is also ported from the real,
   currently-maintained voice.js — read access to that repo was used directly this round, not
   guessed: browser joins a named conference, a REST-created outbound leg with synchronous AMD
   (machineDetection: 'Enable', asyncAmd: 'false' — Twilio blocks the outbound leg's own connection
   for ~1-2s until detection resolves, then routes straight to voice-join with AnsweredBy already
   populated, no separate polling needed) either bridges into that same conference (human) or gets
   killed (machine, see voice-join/route.ts).

   Twilio POSTs application/x-www-form-urlencoded with the params device.connect({ params })
   sent from the browser (see components/crm/useDialerCall.ts), plus its own call metadata
   (CallSid, From, etc.). Security: Twilio HMAC-signs every request via X-Twilio-Signature,
   validated against the exact public URL it POSTed to (TWILIO_WEBHOOK_BASE_URL, not req.url,
   since a proxy/host header can't be trusted to match what Twilio actually signed). */
import twilio from "twilio";
import { hasDb, getDb } from "@/lib/db/client";
import { validateTwilioSignature, twilioCallerNumber, twilioWebhookBaseUrl, getTwilioClient } from "@/lib/twilio/client";
import { isPhoneBlacklisted } from "@/lib/db/phone-blacklist";
import { normalizePhone } from "@/lib/leads/phone";

export const runtime = "nodejs";

// Hard cap on any single leg (Twilio's default is 4h) — prevents a stuck/forgotten call leak.
const MAX_CALL_SECS = 900;
// How long to let a call ring before Twilio gives up and reports no-answer (M60: raised from 45s
// per direct instruction — an unanswered call should auto-cut-off at 55s, not sooner). Applies to
// both the direct-dial branch (Dial's own `timeout`) and the PowerDial branch (the REST-created
// outbound leg's `timeout`) below, so the cutoff is consistent regardless of which path a call
// takes.
const RING_TIMEOUT_SECS = 55;

function xml(twiml: InstanceType<typeof twilio.twiml.VoiceResponse>) {
  return new Response(twiml.toString(), { headers: { "Content-Type": "text/xml" } });
}

export async function POST(req: Request) {
  const form = await req.formData();
  const params: Record<string, string> = {};
  for (const [k, v] of form.entries()) params[k] = String(v);

  const baseUrl = twilioWebhookBaseUrl();
  const signature = req.headers.get("X-Twilio-Signature");
  const signedUrl = baseUrl ? baseUrl.replace(/\/$/, "") + "/api/twilio/voice" : req.url;
  if (!validateTwilioSignature(signature, signedUrl, params)) {
    return new Response("invalid signature", { status: 403 });
  }

  const twiml = new twilio.twiml.VoiceResponse();
  const to = normalizePhone(params.To);
  const record = params.Record === "1";

  // M67: both reject branches used to be silent — a rejected call surfaces to the browser as the
  // exact same opaque ConnectionError/31005 "gateway HANGUP" the M66 PowerDial fix produces for a
  // genuinely-expected auto-disposed call, with no way to tell "bad phone data" apart from a real
  // signaling problem without a server-side breadcrumb. Logging the raw To value here (not PII
  // beyond what's already in the DB/CRM UI itself) is the fast path to diagnosing which case a
  // given "call fails instantly" report actually is.
  if (!to) {
    console.warn(`voice route: rejecting call, To did not normalize to E.164: ${JSON.stringify(params.To)}`);
    twiml.reject();
    return xml(twiml);
  }

  if (hasDb() && (await isPhoneBlacklisted(getDb(), to))) {
    console.warn(`voice route: rejecting call, ${to} is on the phone_blacklist`);
    twiml.reject();
    return xml(twiml);
  }

  // Real-time transcription (Phase 3, docs/twilio-dialer.md §7) — separate from `record` above
  // and always on for every real call: Twilio transcribes both legs live and posts each
  // finalized utterance to /api/twilio/transcription, with no audio ever recorded or stored.
  // <Start> is non-blocking and must come before <Dial> so the transcription session is running
  // by the time the call connects. Silently skipped if TWILIO_WEBHOOK_BASE_URL isn't set — same
  // posture as the `record` branch below, which needs it too.
  if (baseUrl) {
    twiml.start().transcription({
      track: "both_tracks",
      partialResults: false,
      enableAutomaticPunctuation: true,
      statusCallbackUrl: baseUrl.replace(/\/$/, "") + "/api/twilio/transcription",
      statusCallbackMethod: "POST",
    });
  }

  // PowerDial (Phase 2, native queue — components/crm/PowerDialQueue.tsx sends this custom param,
  // DialerDrawer's ad-hoc single call never does) — browser joins a named conference instead of
  // being directly <Dial>ed to the number; a REST-created outbound leg with sync AMD either
  // bridges in (human) or gets killed (machine/no-answer), both handled by voice-join/amd-status
  // below. Requires baseUrl (to build the voice-join/amd-status callback URLs) and CallSid (to
  // name the conference/tag the parent call) — falls through to a direct dial if either is
  // missing rather than silently doing the wrong thing.
  const callerNumber = twilioCallerNumber();
  if (params.PowerDial === "1" && baseUrl && params.CallSid && callerNumber) {
    const confName = "pd_" + params.CallSid;
    const base = baseUrl.replace(/\/$/, "");
    try {
      await getTwilioClient().calls.create({
        to,
        from: callerNumber,
        url: `${base}/api/twilio/voice-join?conf=${encodeURIComponent(confName)}&parentCallSid=${encodeURIComponent(params.CallSid)}`,
        machineDetection: "Enable",
        asyncAmd: "false",
        machineDetectionTimeout: 30,
        timeout: RING_TIMEOUT_SECS,
        statusCallback: `${base}/api/twilio/amd-status?parentCallSid=${encodeURIComponent(params.CallSid)}`,
        statusCallbackMethod: "POST",
        // M66 fix: StatusCallbackEvent only accepts initiated/ringing/answered/completed — Twilio
        // does NOT have "no-answer"/"failed"/"busy"/"canceled" as event names (those are CallStatus
        // *values*, reported inside a "completed" event's payload, not event names themselves).
        // The previous list here was never a valid Twilio enum, so this statusCallback silently
        // never fired for an unanswered leg — the outbound call would still stop ringing at 55s at
        // the telecom level, but amd-status/route.ts (the only code that ends the rep's browser/
        // conference leg and auto-disposes "No answer") was never invoked, leaving the call sitting
        // uncut. amd-status/route.ts already discriminates the real reason via CallStatus.
        statusCallbackEvent: ["completed"],
      });
    } catch (e) {
      console.error("PowerDial: failed to create outbound leg", e);
      twiml.reject();
      return xml(twiml);
    }
    const dial = twiml.dial({ timeLimit: MAX_CALL_SECS });
    // waitUrl:"" (M64) — Twilio's own default for a conference with only one participant so far
    // is to play generic hold music to them while they wait. That participant here is the rep's
    // own browser leg, joining the instant it dials in, well before the REST-created outbound leg
    // has actually rung through to a person — so without this, every call opened with Twilio's
    // stock ringback music playing in the rep's ear the whole time it's dialing. Silence instead.
    // Scoped to exactly that waiting period: once a second participant (voice-join.ts's human
    // branch, below) actually joins this same conference, waitUrl has no further effect at all —
    // real two-way call audio is untouched.
    dial.conference({ startConferenceOnEnter: true, endConferenceOnExit: true, waitUrl: "" }, confName);
    return xml(twiml);
  }

  const dial = twiml.dial({
    callerId: twilioCallerNumber() ?? undefined,
    timeout: RING_TIMEOUT_SECS,
    timeLimit: MAX_CALL_SECS,
    record: record ? "record-from-answer-dual" : undefined,
  });
  if (record && baseUrl) {
    // Whisper the recording notice to the callee before bridging — see rec-notice/route.ts.
    dial.number({ url: baseUrl.replace(/\/$/, "") + "/api/twilio/rec-notice" }, to);
  } else {
    dial.number(to);
  }
  return xml(twiml);
}

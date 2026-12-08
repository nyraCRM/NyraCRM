/* Thin Telnyx wrapper — an alternate telephony backend alongside Twilio (lib/twilio/client.ts),
   which this mirrors closely on purpose so DialerDrawer's per-call operator picker (Phase 1,
   docs/telnyx-dialer.md) can treat the two symmetrically. Telnyx's own Node SDK ("telnyx" on npm,
   the official client generated from their OpenAPI spec) is used server-side for minting a
   browser WebRTC login token; the browser itself uses the separate "@telnyx/webrtc" package
   (components/crm/useDialerCall.ts), analogous to how @twilio/voice-sdk is the browser half of
   the Twilio integration.

   Unlike Twilio (Account SID + Auth Token, or an API Key SID/Secret pair), Telnyx auth is a
   single bearer API key for every REST call — see missing/configured below. */
import Telnyx from "telnyx";

/** Same trim-on-read reasoning as lib/twilio/client.ts's envVar() — a copy-pasted credential with
 *  stray whitespace still passes a bare Boolean(x) presence check but gets rejected by Telnyx's
 *  servers as malformed once it's actually sent. */
function envVar(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

const REQUIRED_VOICE_VARS = ["TELNYX_API_KEY", "TELNYX_CREDENTIAL_ID", "TELNYX_CALLER_NUMBER"] as const;

/** Which of the required voice env vars are missing/empty right now — mirrors
 *  missingTwilioVoiceVars(); no values are ever returned, just which names are unset. */
export function missingTelnyxVoiceVars(): string[] {
  return REQUIRED_VOICE_VARS.filter((k) => !envVar(k));
}

/** Required for any outbound call placed via Telnyx (WebRTC login-token minting). */
export function telnyxConfigured(): boolean {
  return missingTelnyxVoiceVars().length === 0;
}

/** Lazy REST client — throws if the API key isn't set, same posture as getTwilioClient(). Used
 *  for minting the short-lived login token (app/o/leads/actions.ts's mintTelnyxToken()) and every
 *  Call Control REST action (dial/hangup/conference create+join). NOT used for webhook signature
 *  verification anymore — the SDK's own `client.webhooks.unwrap()` delegates to a library that
 *  implements a different signing scheme than what Telnyx actually sends (see
 *  lib/telnyx/verifyWebhook.ts's own comment for the full story); app/api/telnyx/webhook uses
 *  that file's verifyTelnyxSignature() + telnyxPublicKey() below instead. */
export function getTelnyxClient(): Telnyx {
  const apiKey = envVar("TELNYX_API_KEY");
  if (!apiKey) throw new Error("TELNYX_API_KEY is not set");
  return new Telnyx({ apiKey });
}

export function telnyxCredentialId(): string | undefined {
  return envVar("TELNYX_CREDENTIAL_ID");
}

export function telnyxPublicKey(): string | undefined {
  return envVar("TELNYX_PUBLIC_KEY");
}

export function telnyxCallerNumber(): string | null {
  return envVar("TELNYX_CALLER_NUMBER") ?? null;
}

export function telnyxConnectionId(): string | undefined {
  return envVar("TELNYX_CONNECTION_ID");
}

/** Layered on top of telnyxConfigured() — ad-hoc Phase 1 calling (the browser dialing straight
 *  out) never needed a Call Control connection_id, so this stays a separate gate rather than
 *  folding into REQUIRED_VOICE_VARS, which would wrongly break already-configured ad-hoc-only
 *  setups. PowerDial (docs/telnyx-dialer.md) needs it to REST-dial the AMD-gated PSTN leg via
 *  calls.dial({ connection_id, ... }). */
export function telnyxPowerDialConfigured(): boolean {
  return telnyxConfigured() && Boolean(telnyxConnectionId());
}

/** Independent of voice (telnyxConfigured() above) — texting only needs the API key plus a way to
 *  identify the sender, same relationship twilioSmsConfigured() has to twilioConfigured(). A
 *  Messaging Profile id, a dedicated SMS number, or (the common case — one Telnyx number handling
 *  both voice and SMS) the same TELNYX_CALLER_NUMBER voice already uses all satisfy this — must
 *  stay in sync with sendTelnyxSms()'s own from-number fallback order, since this gate exists so
 *  the picker/send path only ever appears when that call would actually have a sender to use. */
export function telnyxSmsConfigured(): boolean {
  return Boolean(envVar("TELNYX_API_KEY") && (envVar("TELNYX_MESSAGING_PROFILE_ID") || envVar("TELNYX_SMS_NUMBER") || envVar("TELNYX_CALLER_NUMBER")));
}

export function telnyxMessagingProfileId(): string | undefined {
  return envVar("TELNYX_MESSAGING_PROFILE_ID");
}

export function telnyxSmsNumber(): string | undefined {
  return envVar("TELNYX_SMS_NUMBER");
}

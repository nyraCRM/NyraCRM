/* Thin Twilio wrapper — real Voice SDK (browser softphone) + SMS calling, replacing the
   simulated call/text flow DialerDrawer used before. Ported from S9N-Dialer-CompanyAcct's
   working token.js/voice.js (a standalone Twilio Serverless app this engine used to just embed
   as an iframe at /o/calls) — see docs/twilio-dialer.md for the full architecture writeup and
   the env var table below.

   Mirrors lib/lemlist/client.ts's xConfigured() gate pattern: every caller checks the relevant
   *Configured() before using this, and degrades gracefully (hidden UI / a "not connected" note)
   when false, the same way lemlistConfigured()/prospeoConfigured() already do elsewhere. */
import twilio from "twilio";

/** Every Twilio env var read goes through this — a copy-pasted credential with a trailing
 *  newline/space (easy to pick up from the Twilio Console) would still pass a plain `Boolean(x)`
 *  presence check, but embeds verbatim into a JWT claim or API call and Twilio's servers reject
 *  it as malformed. Trimming once, here, means every caller gets the same clean value instead of
 *  each one needing to remember to trim its own `process.env.X` read. */
function envVar(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

const REQUIRED_VOICE_VARS = [
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_API_KEY_SID",
  "TWILIO_API_KEY_SECRET",
  "TWILIO_TWIML_APP_SID",
  "TWILIO_CALLER_NUMBER",
] as const;

/** Which of the required voice env vars are missing/empty right now — the same list
 *  twilioConfigured() checks, but itemized. Used by /api/twilio/status so a "why is it still
 *  showing the simulated demo" question has a one-request answer instead of a guessing game
 *  over chat (no values are ever returned, just which names are unset). */
export function missingTwilioVoiceVars(): string[] {
  return REQUIRED_VOICE_VARS.filter((k) => !envVar(k));
}

/** Names of set vars whose raw value has leading/trailing whitespace — a copy-paste from the
 *  Twilio Console is the usual source. Every read in this module already trims (envVar() above),
 *  so this doesn't affect correctness going forward, but it's worth surfacing so the value gets
 *  cleaned up at the source in Vercel rather than relying on every future reader remembering to
 *  trim too. Never returns the value itself, just which names are affected. */
export function twilioVarsWithWhitespace(): string[] {
  return [...REQUIRED_VOICE_VARS, "TWILIO_MESSAGING_SERVICE_SID", "TWILIO_SMS_NUMBER", "TWILIO_WEBHOOK_BASE_URL"].filter((k) => {
    const raw = process.env[k];
    return Boolean(raw && raw !== raw.trim());
  });
}

/** Required for any outbound call (Voice SDK token minting + the /voice TwiML webhook). */
export function twilioConfigured(): boolean {
  return missingTwilioVoiceVars().length === 0;
}

/** Additionally required to send SMS — a deployment can have voice wired before messaging. */
export function twilioSmsConfigured(): boolean {
  return Boolean(twilioConfigured() && (envVar("TWILIO_MESSAGING_SERVICE_SID") || envVar("TWILIO_SMS_NUMBER")));
}

/** Lazy REST client — throws if the core credentials aren't set, same posture as
 *  lib/lemlist/client.ts's lemlistFetch() refusing to run unconfigured. */
export function getTwilioClient() {
  const accountSid = envVar("TWILIO_ACCOUNT_SID");
  const authToken = envVar("TWILIO_AUTH_TOKEN");
  if (!accountSid || !authToken) {
    throw new Error("TWILIO_ACCOUNT_SID/TWILIO_AUTH_TOKEN are not set");
  }
  return twilio(accountSid, authToken);
}

/** Validate an inbound Twilio webhook's X-Twilio-Signature. Twilio HMAC-signs every request it
 *  sends (unlike the S9N dialer's bare ?token= pattern, since Twilio itself supports this
 *  natively) — see https://www.twilio.com/docs/usage/security#validating-requests.
 *  `url` must be the exact public URL Twilio was configured to POST to (TWILIO_WEBHOOK_BASE_URL +
 *  the route path), including query string if any. */
export function validateTwilioSignature(signature: string | null, url: string, params: Record<string, string>): boolean {
  const authToken = envVar("TWILIO_AUTH_TOKEN");
  if (!authToken || !signature) return false;
  return twilio.validateRequest(authToken, signature, url, params);
}

export function twilioWebhookBaseUrl(): string | null {
  return envVar("TWILIO_WEBHOOK_BASE_URL") ?? null;
}

export function twilioCallerNumber(): string | null {
  return envVar("TWILIO_CALLER_NUMBER") ?? null;
}

export function twilioAccountSid(): string | undefined {
  return envVar("TWILIO_ACCOUNT_SID");
}

export function twilioApiKeySid(): string | undefined {
  return envVar("TWILIO_API_KEY_SID");
}

export function twilioApiKeySecret(): string | undefined {
  return envVar("TWILIO_API_KEY_SECRET");
}

export function twilioTwimlAppSid(): string | undefined {
  return envVar("TWILIO_TWIML_APP_SID");
}

export function twilioMessagingServiceSid(): string | undefined {
  return envVar("TWILIO_MESSAGING_SERVICE_SID");
}

export function twilioSmsNumber(): string | undefined {
  return envVar("TWILIO_SMS_NUMBER");
}

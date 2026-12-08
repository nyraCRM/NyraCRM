/* Admin-only diagnostic — visit this URL logged in as Admin to see exactly which Twilio env vars
   Vercel's currently-running deployment actually has, instead of guessing over chat. Never
   returns values, only which required names are set/missing, so it's safe to share the output
   directly. See docs/twilio-dialer.md. */
import { NextResponse } from "next/server";
import twilioSdk from "twilio";
import { getCurrentUser } from "@/lib/auth/dal";
import { isAdmin } from "@/lib/auth/rbac";
import {
  twilioConfigured,
  twilioSmsConfigured,
  missingTwilioVoiceVars,
  twilioVarsWithWhitespace,
  twilioWebhookBaseUrl,
  twilioMessagingServiceSid,
  twilioSmsNumber,
  twilioAccountSid,
  twilioApiKeySid,
  twilioApiKeySecret,
  twilioTwimlAppSid,
} from "@/lib/twilio/client";

export const runtime = "nodejs";

/** SIDs (unlike the Auth Token / API Key Secret) aren't secret — they're identifiers, not
 *  credentials on their own. Safe to return in full for debugging format issues (wrong prefix,
 *  wrong length, a value copied from the wrong Console field entirely). */
function sidCheck(sid: string | undefined, expectedPrefix: string) {
  if (!sid) return { value: null, validFormat: false, note: "not set" };
  const validFormat = new RegExp(`^${expectedPrefix}[0-9a-f]{32}$`, "i").test(sid);
  return { value: sid, validFormat, length: sid.length };
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user.role)) {
    return NextResponse.json({ ok: false, error: "Admin only" }, { status: 403 });
  }

  // Decode a freshly-minted token's own payload (not the signed JWT itself — that's a live,
  // immediately-usable call credential for up to an hour, unlike its claims) so we can see
  // exactly what ended up in the grants, independent of the account/secret being right.
  let tokenClaims: unknown = null;
  let tokenError: string | null = null;
  if (twilioConfigured()) {
    try {
      const token = new twilioSdk.jwt.AccessToken(twilioAccountSid()!, twilioApiKeySid()!, twilioApiKeySecret()!, {
        identity: "diagnostic-check",
        ttl: 60,
      });
      token.addGrant(new twilioSdk.jwt.AccessToken.VoiceGrant({ outgoingApplicationSid: twilioTwimlAppSid()!, incomingAllow: false }));
      const jwt = token.toJwt();
      const payload = jwt.split(".")[1];
      tokenClaims = JSON.parse(Buffer.from(payload, "base64").toString());
    } catch (e) {
      tokenError = e instanceof Error ? e.message : String(e);
    }
  }

  return NextResponse.json({
    voice: {
      configured: twilioConfigured(),
      missing: missingTwilioVoiceVars(), // exact env var names still unset — no values ever returned
    },
    sms: {
      configured: twilioSmsConfigured(),
      hasMessagingServiceSid: Boolean(twilioMessagingServiceSid()),
      hasSmsNumber: Boolean(twilioSmsNumber()),
    },
    // Set but with leading/trailing whitespace — reads are trimmed automatically so this doesn't
    // break anything, but worth cleaning up at the source in Vercel. Names only, never values.
    varsWithStrayWhitespace: twilioVarsWithWhitespace(),
    webhookBaseUrl: twilioWebhookBaseUrl(), // not a secret — sanity-check it matches your prod host, no trailing slash
    // SID format check — value shown in full (SIDs aren't secret), but never the Auth Token or
    // API Key Secret themselves.
    sidFormats: {
      accountSid: sidCheck(twilioAccountSid(), "AC"),
      apiKeySid: sidCheck(twilioApiKeySid(), "SK"),
      twimlAppSid: sidCheck(twilioTwimlAppSid(), "AP"),
    },
    // Decoded claims of a real, freshly-minted 60s throwaway token — shows exactly what's going
    // into the grants Twilio's signaling server receives, not just what env vars are present.
    mintedTokenClaims: tokenClaims,
    mintedTokenError: tokenError,
  });
}

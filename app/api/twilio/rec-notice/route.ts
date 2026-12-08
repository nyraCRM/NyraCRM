/* Consent whisper played to the callee before bridging into a recorded call — ported from
   S9N-Dialer-CompanyAcct's rec_notice.js. Only reached when voice/route.ts's <Dial><Number>
   passes a url (i.e. only when Record=1), so there's no separate opt-in check needed here. */
import twilio from "twilio";
import { validateTwilioSignature, twilioWebhookBaseUrl } from "@/lib/twilio/client";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const form = await req.formData();
  const params: Record<string, string> = {};
  for (const [k, v] of form.entries()) params[k] = String(v);

  const baseUrl = twilioWebhookBaseUrl();
  const signature = req.headers.get("X-Twilio-Signature");
  const signedUrl = baseUrl ? baseUrl.replace(/\/$/, "") + "/api/twilio/rec-notice" : req.url;
  if (!validateTwilioSignature(signature, signedUrl, params)) {
    return new Response("invalid signature", { status: 403 });
  }

  const twiml = new twilio.twiml.VoiceResponse();
  twiml.say({ voice: "Polly.Joanna" }, "This call may be recorded for quality and training purposes.");
  return new Response(twiml.toString(), { headers: { "Content-Type": "text/xml" } });
}

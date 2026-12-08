/* Inbound SMS webhook — set as the Messaging Service's (or number's) "A message comes in" webhook
   in the Twilio Console, pointed at https://<host>/api/twilio/sms. Twilio POSTs
   application/x-www-form-urlencoded with From/Body/MessageSid; validated via X-Twilio-Signature
   the same way as app/api/twilio/voice. Idempotent on MessageSid (interactions.twilioMessageSid).

   Returning empty TwiML tells Twilio not to auto-reply — this app doesn't send an automated
   response to inbound texts. */
import twilio from "twilio";
import { hasDb, getDb } from "@/lib/db/client";
import { validateTwilioSignature, twilioWebhookBaseUrl } from "@/lib/twilio/client";
import { ingestInboundSms } from "@/lib/twilio/ingest";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const form = await req.formData();
  const params: Record<string, string> = {};
  for (const [k, v] of form.entries()) params[k] = String(v);

  const baseUrl = twilioWebhookBaseUrl();
  const signature = req.headers.get("X-Twilio-Signature");
  const signedUrl = baseUrl ? baseUrl.replace(/\/$/, "") + "/api/twilio/sms" : req.url;
  if (!validateTwilioSignature(signature, signedUrl, params)) {
    return new Response("invalid signature", { status: 403 });
  }

  if (hasDb() && params.MessageSid && params.From) {
    await ingestInboundSms(getDb(), {
      messageSid: params.MessageSid,
      from: params.From,
      body: params.Body ?? null,
    }).catch(() => {}); // best-effort — never fail the Twilio response over a DB hiccup
  }

  const twiml = new twilio.twiml.MessagingResponse();
  return new Response(twiml.toString(), { headers: { "Content-Type": "text/xml" } });
}

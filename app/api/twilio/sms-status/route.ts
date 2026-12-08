/* Outbound SMS delivery-status webhook — set as the `statusCallback` on every message this app
   sends (sendDialerSms, app/o/leads/actions.ts), pointed at https://<host>/api/twilio/sms-status.
   Twilio POSTs application/x-www-form-urlencoded with MessageSid/MessageStatus on each state
   transition (queued -> sent -> delivered/undelivered/failed); validated via X-Twilio-Signature
   the same way as app/api/twilio/sms (the inbound counterpart this mirrors). Idempotent by
   design — repeatedly writing the same status to the same row is a harmless no-op, not something
   that needs its own dedup key the way inbound message ingestion does. */
import { hasDb, getDb } from "@/lib/db/client";
import { validateTwilioSignature, twilioWebhookBaseUrl } from "@/lib/twilio/client";
import { updateDeliveryStatus } from "@/lib/db/interactions-write";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const form = await req.formData();
  const params: Record<string, string> = {};
  for (const [k, v] of form.entries()) params[k] = String(v);

  const baseUrl = twilioWebhookBaseUrl();
  const signature = req.headers.get("X-Twilio-Signature");
  const signedUrl = baseUrl ? baseUrl.replace(/\/$/, "") + "/api/twilio/sms-status" : req.url;
  if (!validateTwilioSignature(signature, signedUrl, params)) {
    return new Response("invalid signature", { status: 403 });
  }

  if (hasDb() && params.MessageSid && params.MessageStatus) {
    await updateDeliveryStatus(getDb(), params.MessageSid, params.MessageStatus).catch(() => {}); // best-effort — never fail the Twilio response over a DB hiccup
  }

  return new Response(null, { status: 204 });
}

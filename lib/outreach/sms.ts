/* The engine's SMS / WhatsApp sender, over whichever provider the dialer already uses (Twilio
   first, then Telnyx — same order as app/o/leads/actions.ts). WhatsApp goes through Twilio only
   and needs TWILIO_WHATSAPP_NUMBER (an approved sender). Returns null when nothing is configured,
   so the engine stops those steps with a clear reason instead of failing silently. */
import { getTwilioClient, twilioSmsConfigured, twilioCallerNumber, twilioWebhookBaseUrl } from "@/lib/twilio/client";
import { telnyxSmsConfigured, getTelnyxClient, telnyxMessagingProfileId, telnyxSmsNumber, telnyxCallerNumber } from "@/lib/telnyx/client";
import { TransientSendError } from "./providers";
import type { SmsSender } from "./engine";

const transient = (e: unknown) => {
  const status = (e as { status?: number })?.status;
  return status === 429 || (typeof status === "number" && status >= 500) ? new TransientSendError(e instanceof Error ? e.message : String(e)) : e;
};

export function smsSender(): SmsSender | null {
  const twilio = twilioSmsConfigured();
  const telnyx = telnyxSmsConfigured();
  if (!twilio && !telnyx && !process.env.TWILIO_WHATSAPP_NUMBER) return null;
  return async (channel, to, body) => {
    try {
      if (channel === "whatsapp") {
        const from = process.env.TWILIO_WHATSAPP_NUMBER;
        if (!from) throw new Error("WhatsApp isn't configured (TWILIO_WHATSAPP_NUMBER).");
        const m = await getTwilioClient().messages.create({ to: `whatsapp:${to}`, from: `whatsapp:${from}`, body });
        return { id: m.sid };
      }
      if (twilio) {
        const sid = process.env.TWILIO_MESSAGING_SERVICE_SID;
        const base = twilioWebhookBaseUrl();
        const m = await getTwilioClient().messages.create({
          to,
          body,
          ...(sid ? { messagingServiceSid: sid } : { from: twilioCallerNumber() ?? process.env.TWILIO_SMS_NUMBER! }),
          ...(base ? { statusCallback: base.replace(/\/$/, "") + "/api/twilio/sms-status" } : {}),
        });
        return { id: m.sid };
      }
      if (!telnyx) throw new Error("SMS isn't configured.");
      const profile = telnyxMessagingProfileId();
      const r = await getTelnyxClient().messages.send({ to, text: body, ...(profile ? { messaging_profile_id: profile } : { from: telnyxSmsNumber() ?? telnyxCallerNumber()! }) });
      if (!r.data?.id) throw new Error("Telnyx returned no message id.");
      return { id: r.data.id };
    } catch (e) {
      throw transient(e);
    }
  };
}

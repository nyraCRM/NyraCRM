/* Outbound email — Twilio SendGrid, plain fetch against SendGrid's v3 Mail Send API. No SDK
   dependency, same posture as lib/twilio/client.ts and lib/telnyx/client.ts (both call their
   provider's REST API directly rather than pulling in a wrapper package). Only caller today is
   lib/db/notifications.ts's insertNotification(), gated on the recipient's resolved email
   preference (lib/db/notification-prefs.ts). */

export function emailConfigured(): boolean {
  return Boolean(process.env.SENDGRID_API_KEY && process.env.SENDGRID_FROM_EMAIL);
}

export async function sendEmail(to: string, subject: string, html: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const apiKey = process.env.SENDGRID_API_KEY;
  const from = process.env.SENDGRID_FROM_EMAIL;
  if (!apiKey || !from) return { ok: false, error: "SendGrid not configured" };

  const res = await fetch("https://api.sendgrid.com/v3/mail/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      personalizations: [{ to: [{ email: to }] }],
      from: { email: from },
      subject,
      content: [{ type: "text/html", value: html }],
    }),
  });

  if (!res.ok) return { ok: false, error: `SendGrid ${res.status}: ${await res.text().catch(() => "")}` };
  return { ok: true };
}

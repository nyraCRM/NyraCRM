/* Ingest an inbound SMS reply (app/api/twilio/sms) into the interactions timeline. Mirrors
   lib/dialer/ingest.ts's lead-resolution shape (phone, then email) — Twilio inbound SMS only
   ever gives us a phone number, so that's the sole match key here. */
import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { interactions, leads } from "../db/schema";
import { promoteLeadToWorking } from "../db/leads-write";
import { stopOnTextReply } from "../outreach/engine";
import { normalizePhone } from "../leads/phone";
import { notifySmsReceived } from "../db/notifications";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type InboundSmsPayload = {
  messageSid: string;
  from: string;
  body: string | null;
};

export type InboundSmsResult =
  | { ok: true; status: "inserted" | "duplicate"; leadMatched: boolean }
  | { ok: false; reason: string };

export async function ingestInboundSms(db: AnyPgDb, p: InboundSmsPayload): Promise<InboundSmsResult> {
  const phone = normalizePhone(p.from);
  if (!phone) return { ok: false, reason: "unparseable From number" };

  // Contacts have no typed phone column (it lives in customFields JSON) — same known gap
  // lib/dialer/ingest.ts's ingestDialerCall() already documents for the call-side match, so only
  // Leads resolve here.
  const leadRow = (await db.select().from(leads).where(eq(leads.verifiedPhone, phone)).limit(1))[0];

  const inserted = await db
    .insert(interactions)
    .values({
      leadId: leadRow?.id ?? null,
      channel: "sms",
      direction: "inbound",
      kind: "reply",
      subject: "Text received",
      body: p.body || null,
      source: "twilio",
      operator: "twilio",
      twilioMessageSid: p.messageSid,
      occurredAt: new Date(),
    })
    .onConflictDoNothing({ target: interactions.twilioMessageSid })
    .returning({ id: interactions.id });

  if (inserted.length && leadRow) {
    await promoteLeadToWorking(db, leadRow.id);
    // A text back stops the lead's engine sequences. Best-effort: never break inbound ingest.
    await stopOnTextReply(db, leadRow.id).catch((e) => console.error("outreach: stopOnTextReply failed", e));
    // Best-effort, direct ask — never let a notification hiccup break inbound SMS ingest, same
    // posture as every other side-effect in this app (insertNotification's own try/catch already
    // guards the DB write itself; this just guards the call site too).
    if (leadRow.leadOwnerId) {
      await notifySmsReceived(db, {
        recipientId: leadRow.leadOwnerId,
        actorId: null,
        entityType: "lead",
        entityId: leadRow.id,
        title: `New text from ${leadRow.firstName}`,
        href: `/o/leads/${leadRow.id}`,
      }).catch(() => {});
    }
  }

  return { ok: true, status: inserted.length ? "inserted" : "duplicate", leadMatched: Boolean(leadRow) };
}

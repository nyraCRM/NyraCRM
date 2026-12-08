/* Ingest an inbound SMS reply (app/api/telnyx/webhook's message.received handling) into the
   interactions timeline. Mirrors lib/twilio/ingest.ts's ingestInboundSms() exactly — same
   phone-only lead-resolution shape, same idempotent-insert pattern — just keyed on Telnyx's own
   message id/webhook payload shape instead of Twilio's. */
import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { interactions, leads } from "../db/schema";
import { promoteLeadToWorking } from "../db/leads-write";
import { stopOnTextReply } from "../outreach/engine";
import { normalizePhone } from "../leads/phone";
import { notifySmsReceived } from "../db/notifications";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type InboundTelnyxSmsPayload = {
  messageId: string;
  from: string;
  body: string | null;
};

export type InboundTelnyxSmsResult =
  | { ok: true; status: "inserted" | "duplicate"; leadMatched: boolean }
  | { ok: false; reason: string };

export async function ingestInboundTelnyxSms(db: AnyPgDb, p: InboundTelnyxSmsPayload): Promise<InboundTelnyxSmsResult> {
  const phone = normalizePhone(p.from);
  if (!phone) return { ok: false, reason: "unparseable From number" };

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
      source: "telnyx",
      operator: "telnyx",
      telnyxMessageId: p.messageId,
      occurredAt: new Date(),
    })
    .onConflictDoNothing({ target: interactions.telnyxMessageId })
    .returning({ id: interactions.id });

  if (inserted.length && leadRow) {
    await promoteLeadToWorking(db, leadRow.id);
    // A text back stops the lead's engine sequences. Best-effort: never break inbound ingest.
    await stopOnTextReply(db, leadRow.id).catch((e) => console.error("outreach: stopOnTextReply failed", e));
    // Best-effort — see lib/twilio/ingest.ts's identical block for the reasoning.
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

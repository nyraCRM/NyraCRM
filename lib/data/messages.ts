/* Messages view — every logged SMS (sent from the DialerDrawer today, inbound replies once a
   Twilio SMS webhook lands — see docs/twilio-dialer.md) across all leads, newest first. Mirrors
   lib/data/replies.ts's shape/DB-vs-demo split. */
import { and, desc, eq } from "drizzle-orm";
import { hasDb, getDb } from "@/lib/db/client";
import { interactions, leads } from "@/lib/db/schema";

export type MessageView = {
  id: string;
  leadId: string | null;
  name: string;
  company: string;
  phone: string | null;
  direction: "inbound" | "outbound";
  when: string;
  text: string;
  /** Human label for interactions.deliveryStatus (Twilio/Telnyx webhooks, see
   *  app/api/twilio/sms-status and app/api/telnyx/webhook's message.finalized branch) — null for
   *  an inbound row (status doesn't apply), a message sent before this existed, or an outbound
   *  send whose status webhook hasn't landed yet. See deliveryStatusLabel() below. */
  deliveryStatusLabel: string | null;
};

export type MessageThreadItem = {
  id: string;
  text: string;
  direction: "inbound" | "outbound";
  occurredAt: Date;
  deliveryStatusLabel: string | null;
};

/** Twilio and Telnyx use different vocabularies for the same underlying states (Twilio:
 *  queued/sent/delivered/undelivered/failed; Telnyx: queued/sending/sent/delivered/
 *  sending_failed/delivery_failed/delivery_unconfirmed) — normalized here into one small set of
 *  labels for display rather than surfacing either provider's raw string verbatim. Returns null
 *  for "sent" too, not just unset: a live-optimistic bubble already says "Sent" the moment the
 *  API call returns 200 (MessagesFeed.tsx/DialerDrawer.tsx's own pendingLocal state) — this only
 *  needs to speak up once the real status moves past that guess, either confirming (Delivered) or
 *  correcting it (Failed). */
function deliveryStatusLabel(status: string | null): string | null {
  if (!status) return null;
  if (status === "delivered") return "Delivered";
  if (["undelivered", "failed", "sending_failed", "delivery_failed"].includes(status)) return "Failed to deliver";
  return null; // queued/sending/sent/delivery_unconfirmed — no more informative than the optimistic "Sent" already shown
}

/** Shared by lib/data/leads.ts's getLeadDetail and lib/data/deals.ts's getContactDetail — both
 *  already fetch a capped, newest-first `interactions` timeline for callSentimentHistory's sake;
 *  this just filters that same query to channel === "sms" instead of a second DB round trip.
 *  Reversed to oldest-first, since a message thread reads top-to-bottom like a chat, unlike the
 *  timeline/callSentimentHistory lists this is derived alongside (both newest-first). */
export function deriveMessageThread(
  tl: { id: string; channel: string; direction: string; body: string | null; occurredAt: Date; deliveryStatus: string | null }[]
): MessageThreadItem[] {
  return tl
    .filter((i) => i.channel === "sms")
    .map((i) => ({
      id: i.id,
      text: i.body ?? "",
      direction: i.direction === "inbound" ? ("inbound" as const) : ("outbound" as const),
      occurredAt: i.occurredAt,
      deliveryStatusLabel: i.direction === "outbound" ? deliveryStatusLabel(i.deliveryStatus) : null,
    }))
    .reverse();
}

function timeAgo(d: Date): string {
  const mins = Math.floor((Date.now() - new Date(d).getTime()) / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

async function fromDb(limit: number): Promise<MessageView[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: interactions.id,
      leadId: interactions.leadId,
      direction: interactions.direction,
      body: interactions.body,
      deliveryStatus: interactions.deliveryStatus,
      occurredAt: interactions.occurredAt,
      firstName: leads.firstName,
      customFields: leads.customFields,
      verifiedPhone: leads.verifiedPhone,
    })
    .from(interactions)
    .innerJoin(leads, eq(interactions.leadId, leads.id))
    .where(and(eq(interactions.channel, "sms")))
    .orderBy(desc(interactions.occurredAt))
    .limit(limit);

  return rows.map((r) => {
    const cf = (r.customFields as { last_name?: string; organisation?: string; phone?: string; mobile?: string } | null) ?? {};
    return {
      id: r.id,
      leadId: r.leadId,
      name: [r.firstName, cf.last_name].filter(Boolean).join(" ") || "Unknown",
      company: cf.organisation ?? "—",
      phone: r.verifiedPhone ?? cf.mobile ?? cf.phone ?? null,
      direction: r.direction === "inbound" ? "inbound" : "outbound",
      when: timeAgo(r.occurredAt),
      text: r.body ?? "",
      deliveryStatusLabel: r.direction === "outbound" ? deliveryStatusLabel(r.deliveryStatus) : null,
    };
  });
}

export async function listMessageViews(limit = 50): Promise<MessageView[]> {
  return hasDb() ? fromDb(limit) : [];
}

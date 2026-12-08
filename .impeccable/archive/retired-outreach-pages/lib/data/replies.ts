/* Replies view — DB-backed from the interactions timeline when DATABASE_URL is set,
   otherwise mapped from the demo dataset. Mirrors lib/data/leads.ts. */
import { and, desc, eq, inArray } from "drizzle-orm";
import { hasDb, getDb } from "@/lib/db/client";
import { interactions, leads, opportunities } from "@/lib/db/schema";
import { replies as demoReplies, pById, coById } from "@/lib/crm-data";

export type ReplyKind = "meeting" | "positive" | "neutral" | "negative";

export type ReplyView = {
  id: string;
  leadId: string | null;
  name: string;
  company: string;
  kind: ReplyKind;
  when: string;
  text: string;
  canConvert: boolean;
  opportunityId: string | null;
};

const KIND_MAP: Record<string, ReplyKind> = {
  interested: "positive",
  meeting_request: "meeting",
  not_now: "neutral",
  not_interested: "negative",
  reply: "neutral",
};

function fromDemo(): ReplyView[] {
  return demoReplies.map((r, i) => {
    const p = pById(r.contact);
    const co = coById(p.company);
    return {
      id: `demo-${i}`,
      // Not a real id — convertReply() checks hasDb() before it's ever used, so the button
      // stays visible in demo mode and surfaces the same "connect a database" message as
      // every other write action instead of silently disappearing.
      leadId: "demo",
      name: p.name,
      company: co.name,
      kind: r.kind,
      when: r.when,
      text: r.text,
      canConvert: r.kind === "meeting" || r.kind === "positive",
      opportunityId: null,
    };
  });
}

function timeAgo(d: Date): string {
  const days = Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

async function fromDb(limit: number): Promise<ReplyView[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: interactions.id,
      leadId: interactions.leadId,
      kind: interactions.kind,
      body: interactions.body,
      occurredAt: interactions.occurredAt,
      firstName: leads.firstName,
      customFields: leads.customFields,
      converted: leads.converted,
    })
    .from(interactions)
    .innerJoin(leads, eq(interactions.leadId, leads.id))
    .where(
      and(eq(interactions.direction, "inbound"), inArray(interactions.kind, Object.keys(KIND_MAP)))
    )
    .orderBy(desc(interactions.occurredAt))
    .limit(limit);

  const convertedLeadIds = rows.filter((r) => r.converted).map((r) => r.leadId!);
  const oppByLead = new Map<string, string>();
  if (convertedLeadIds.length) {
    const opps = await db
      .select({ id: opportunities.id, leadId: opportunities.leadId })
      .from(opportunities)
      .where(inArray(opportunities.leadId, convertedLeadIds));
    for (const o of opps) if (o.leadId) oppByLead.set(o.leadId, o.id);
  }

  return rows.map((r) => {
    const cf = (r.customFields as { last_name?: string; organisation?: string } | null) ?? {};
    return {
      id: r.id,
      leadId: r.leadId,
      name: [r.firstName, cf.last_name].filter(Boolean).join(" ") || "Unknown",
      company: cf.organisation ?? "—",
      kind: KIND_MAP[r.kind] ?? "neutral",
      when: timeAgo(r.occurredAt),
      text: r.body ?? "(no message text captured)",
      canConvert: !r.converted,
      opportunityId: r.converted ? (oppByLead.get(r.leadId!) ?? null) : null,
    };
  });
}

export async function listReplyViews(limit = 30): Promise<ReplyView[]> {
  return hasDb() ? fromDb(limit) : fromDemo();
}

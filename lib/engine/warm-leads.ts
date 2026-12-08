/* Engine → Warm leads (docs/oxygen-gap.md): one ranked list of the people who showed interest in
   the last few days, warmest first, so someone reaches them the same day. OXYGEN's
   `signals leads-today`, rebuilt on the interactions every integration already writes (engine,
   lemlist, Gojiberry, Traxio, dialers) — no new table, nothing is sent.

   Rank by the strongest signal, then by how recent it is. Opens are left out (Apple Mail and
   scanners fake them). A lead drops out on a no, an unsubscribe, a booked meeting, Do Not Contact,
   conversion, deletion or a disqualified status. Someone already written to after the signal
   stays on the list, marked "followed up", below the people still waiting. */
import { and, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { getDb, hasDb } from "@/lib/db/client";
import { interactions, leads, leadStatuses } from "@/lib/db/schema";
import { leadVars } from "@/lib/outreach/template";

/** Strongest first. Kinds not listed here are ignored. */
export const SIGNALS: Record<string, { weight: number; label: string }> = {
  meeting_request: { weight: 100, label: "Asked for a call" },
  interested: { weight: 90, label: "Said they're interested" },
  reply: { weight: 70, label: "Replied" },
  not_now: { weight: 40, label: "Said not now" },
  clicked: { weight: 60, label: "Clicked a link" },
  gojiberry_lead_created: { weight: 50, label: "Showed intent on LinkedIn" },
  connected: { weight: 45, label: "Accepted on LinkedIn" },
};
/** Any of these in the window takes the lead off the list. */
const DROP = new Set(["not_interested", "unsubscribed", "meeting_booked", "bounced"]);

export type SignalRow = { leadId: string; direction: string; kind: string; channel: string; body: string | null; occurredAt: Date };
export type WarmLead = {
  leadId: string;
  signal: string;
  kind: string;
  channel: string;
  at: Date;
  snippet: string | null;
  signals: number; // distinct signal events in the window
  followedUp: boolean; // something went out to them after their strongest signal
};

/** Pure ranking over a lead's interactions — scripts/warm-leads-smoke.ts checks it. */
export function rankWarmLeads(rows: SignalRow[]): WarmLead[] {
  const byLead = new Map<string, SignalRow[]>();
  for (const r of rows) byLead.set(r.leadId, [...(byLead.get(r.leadId) ?? []), r]);
  const out: WarmLead[] = [];
  for (const [leadId, rs] of byLead) {
    if (rs.some((r) => r.direction === "inbound" && DROP.has(r.kind))) continue;
    const sig = rs.filter((r) => r.direction === "inbound" && SIGNALS[r.kind]);
    if (!sig.length) continue;
    const top = sig.reduce((a, b) => (SIGNALS[b.kind].weight > SIGNALS[a.kind].weight || (SIGNALS[b.kind].weight === SIGNALS[a.kind].weight && b.occurredAt > a.occurredAt) ? b : a));
    out.push({
      leadId,
      signal: SIGNALS[top.kind].label,
      kind: top.kind,
      channel: top.channel,
      at: top.occurredAt,
      snippet: top.body?.replace(/\s+/g, " ").trim().slice(0, 180) || null,
      signals: sig.length,
      followedUp: rs.some((r) => r.direction === "outbound" && r.occurredAt > top.occurredAt),
    });
  }
  return out.sort((a, b) => Number(a.followedUp) - Number(b.followedUp) || SIGNALS[b.kind].weight - SIGNALS[a.kind].weight || b.at.getTime() - a.at.getTime());
}

export type WarmLeadView = WarmLead & { name: string; title: string; company: string; email: string | null; linkedin: string | null; status: string };

export async function listWarmLeads(withinDays = 7, limit = 50): Promise<WarmLeadView[]> {
  return hasDb() ? queryWarmLeads(getDb(), withinDays, limit) : [];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function queryWarmLeads(db: PgDatabase<any, any, any>, withinDays: number, limit: number, now = new Date()): Promise<WarmLeadView[]> {
  const since = new Date(now.getTime() - withinDays * 86_400_000);
  const rows = await db
    .select({ leadId: interactions.leadId, direction: interactions.direction, kind: interactions.kind, channel: interactions.channel, body: interactions.body, occurredAt: interactions.occurredAt })
    .from(interactions)
    .where(and(gte(interactions.occurredAt, since), inArray(interactions.kind, [...Object.keys(SIGNALS), ...DROP, "sent"])))
    .orderBy(desc(interactions.occurredAt))
    .limit(5000); // ponytail: cap on one window's activity; page by lead if a week ever exceeds it
  const ranked = rankWarmLeads(rows.filter((r): r is SignalRow => Boolean(r.leadId)));
  if (!ranked.length) return [];

  const people = await db
    .select({ id: leads.id, firstName: leads.firstName, email: leads.email, verifiedEmail: leads.verifiedEmail, customFields: leads.customFields, status: leadStatuses.label, role: leadStatuses.systemRole })
    .from(leads)
    .innerJoin(leadStatuses, eq(leadStatuses.id, leads.statusId))
    .where(and(inArray(leads.id, ranked.map((r) => r.leadId)), isNull(leads.deletedAt), eq(leads.doNotContact, false), eq(leads.converted, false)));
  const byId = new Map(people.filter((p) => p.role !== "disqualified").map((p) => [p.id, p]));
  return ranked
    .filter((r) => byId.has(r.leadId))
    .slice(0, limit)
    .map((r) => {
      const p = byId.get(r.leadId)!;
      const v = leadVars(p);
      const cf = (p.customFields as Record<string, unknown> | null) ?? {};
      const linkedin = [cf.linkedin, cf.linkedinUrl, cf.linkedin_url].find((x): x is string => typeof x === "string" && x.startsWith("http")) ?? null;
      return { ...r, name: [v.firstName, v.lastName].filter(Boolean).join(" ") || v.email || "Unknown", title: v.title, company: v.company, email: v.email || null, linkedin, status: p.status };
    });
}

/* My Calendar (app/o/calendar) — read-only aggregation of one signed-in user's own dated records:
   tasks they own, opportunities they own (by expected close date), leads they own with a demo
   date set, and meetings logged against either of those. A stepping stone toward a future
   meeting-scheduler feature, not a replacement for one — no event creation here.

   Calendar entries come from the signed-in user’s records. The page displays an informational
   message when no database is configured. */
import { eq, and, isNull, isNotNull, or, inArray } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { tasks, opportunities, leads, interactions } from "../db/schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type CalendarEventType = "task" | "opportunity" | "meeting" | "demo";

export type CalendarEvent = {
  id: string;
  date: string; // YYYY-MM-DD
  title: string;
  type: CalendarEventType;
  done?: boolean;
  href: string;
};

function toDateKey(d: Date | string): string {
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toISOString().slice(0, 10);
}

export async function getMyCalendarEvents(db: AnyPgDb, userId: string): Promise<CalendarEvent[]> {
  const events: CalendarEvent[] = [];

  const myTasks = await db
    .select({ id: tasks.id, title: tasks.title, dueAt: tasks.dueAt, done: tasks.done })
    .from(tasks)
    .where(and(eq(tasks.ownerId, userId), isNotNull(tasks.dueAt)));
  for (const t of myTasks) {
    if (!t.dueAt) continue;
    events.push({ id: `task-${t.id}`, date: toDateKey(t.dueAt), title: t.title, type: "task", done: t.done, href: "/o/tasks" });
  }

  const myOpps = await db
    .select({ id: opportunities.id, name: opportunities.name, expectedCloseDate: opportunities.expectedCloseDate })
    .from(opportunities)
    .where(and(eq(opportunities.ownerId, userId), isNotNull(opportunities.expectedCloseDate), isNull(opportunities.deletedAt)));
  for (const o of myOpps) {
    if (!o.expectedCloseDate) continue;
    events.push({ id: `opp-${o.id}`, date: toDateKey(o.expectedCloseDate), title: `${o.name} — expected close`, type: "opportunity", href: `/d/opportunities/${o.id}` });
  }

  const myLeads = await db
    .select({ id: leads.id, firstName: leads.firstName, customFields: leads.customFields })
    .from(leads)
    .where(and(eq(leads.leadOwnerId, userId), isNull(leads.deletedAt)));
  const leadIds: string[] = [];
  for (const l of myLeads) {
    leadIds.push(l.id);
    const cf = (l.customFields as { demo_date?: string } | null) ?? {};
    if (cf.demo_date) events.push({ id: `demo-${l.id}`, date: toDateKey(cf.demo_date), title: `${l.firstName} — demo`, type: "demo", href: `/o/leads/${l.id}` });
  }

  const oppIds = myOpps.map((o) => o.id);
  if (leadIds.length || oppIds.length) {
    const meetingFilters = [];
    if (leadIds.length) meetingFilters.push(inArray(interactions.leadId, leadIds));
    if (oppIds.length) meetingFilters.push(inArray(interactions.opportunityId, oppIds));
    const myMeetings = await db
      .select({ id: interactions.id, subject: interactions.subject, occurredAt: interactions.occurredAt, leadId: interactions.leadId, opportunityId: interactions.opportunityId })
      .from(interactions)
      .where(and(eq(interactions.kind, "meeting"), or(...meetingFilters)));
    for (const m of myMeetings) {
      const href = m.leadId ? `/o/leads/${m.leadId}` : m.opportunityId ? `/d/opportunities/${m.opportunityId}` : "/o/calendar";
      events.push({ id: `meeting-${m.id}`, date: toDateKey(m.occurredAt), title: m.subject || "Meeting", type: "meeting", href });
    }
  }

  return events;
}

/* Task list view — DB-backed when DATABASE_URL is set, otherwise mapped from the demo dataset
   (otasks) so the app works with no database connected. Mirrors lib/data/leads.ts. Feeds
   app/o/tasks/page.tsx and the "needs you today" strip on app/o/page.tsx. */
import { eq, desc } from "drizzle-orm";
import { hasDb, getDb } from "@/lib/db/client";
import { tasks as tasksTbl, leads, contacts, opportunities } from "@/lib/db/schema";
import { tasks as demoDealTasks, otasks as demoTasks, pById, oById, seqById, type Task as DemoTask } from "@/lib/crm-data";

export type TaskView = {
  id: string;
  title: string;
  due: string;
  bucket: "today" | "over" | "up";
  done: boolean;
  contactId: string | null; // demo-mode contact link
  contactName: string | null;
  secondary: string | null; // opportunity/sequence name
  auto: boolean; // auto-created off a hot lemlist signal, vs. manually added
  avatarSeed: number;
};

function demoView(t: DemoTask, i: number): TaskView {
  const p = t.contact ? pById(t.contact) : null;
  const o = t.opp ? oById(t.opp) : null;
  const seq = t.seq ? seqById(t.seq) : null;
  return {
    id: t.id,
    title: t.title,
    due: t.due,
    bucket: t.bucket,
    done: t.done,
    contactId: t.contact ?? null,
    contactName: p?.name ?? null,
    secondary: o?.name ?? seq?.name ?? null,
    auto: !!t.auto,
    avatarSeed: i,
  };
}

function fromDemo(): TaskView[] {
  return demoTasks.map(demoView);
}

/** Outreach + Deals demo tasks for one contact — used by the (still demo-only) Outreach contact
 *  detail page, which has no DB-backed path at all yet (out of scope here). */
export function demoTaskViewsForContact(contactId: string): TaskView[] {
  return [...demoDealTasks, ...demoTasks].filter((t) => t.contact === contactId).map(demoView);
}

function bucketOf(due: Date | null): "today" | "over" | "up" {
  if (!due) return "up";
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const diffDays = Math.floor((new Date(due).getTime() - startOfToday.getTime()) / 86_400_000);
  if (diffDays < 0) return "over";
  if (diffDays === 0) return "today";
  return "up";
}

function fmtDue(due: Date | null): string {
  if (!due) return "—";
  const bucket = bucketOf(due);
  if (bucket === "today") return "Today";
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const diffDays = Math.floor((new Date(due).getTime() - startOfToday.getTime()) / 86_400_000);
  if (bucket === "over") return diffDays === -1 ? "Yesterday" : `${Math.abs(diffDays)} days ago`;
  return new Date(due).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

async function fromDb(): Promise<TaskView[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: tasksTbl.id,
      title: tasksTbl.title,
      dueAt: tasksTbl.dueAt,
      done: tasksTbl.done,
      source: tasksTbl.source,
      leadFirstName: leads.firstName,
      leadCustomFields: leads.customFields,
      contactFirstName: contacts.firstName,
      contactLastName: contacts.lastName,
      oppName: opportunities.name,
    })
    .from(tasksTbl)
    .leftJoin(leads, eq(tasksTbl.leadId, leads.id))
    .leftJoin(contacts, eq(tasksTbl.contactId, contacts.id))
    .leftJoin(opportunities, eq(tasksTbl.opportunityId, opportunities.id))
    .orderBy(desc(tasksTbl.createdAt))
    .limit(200);

  return rows.map((r, i) => {
    const cf = (r.leadCustomFields as { last_name?: string } | null) ?? {};
    const contactName = r.contactFirstName
      ? [r.contactFirstName, r.contactLastName].filter(Boolean).join(" ")
      : r.leadFirstName
        ? [r.leadFirstName, cf.last_name].filter(Boolean).join(" ")
        : null;
    return {
      id: r.id,
      title: r.title,
      due: fmtDue(r.dueAt),
      bucket: bucketOf(r.dueAt),
      done: r.done,
      contactId: null,
      contactName,
      secondary: r.oppName ?? null,
      auto: r.source === "auto",
      avatarSeed: i,
    };
  });
}

export async function listTaskViews(): Promise<TaskView[]> {
  return hasDb() ? fromDb() : fromDemo();
}

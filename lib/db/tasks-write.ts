/* Task creation + completion — pure DB logic; server actions in app/o/tasks/actions.ts wrap these.
   `autoCreateFollowUpTask` is also called from lib/lemlist/ingest.ts on a hot reply signal. */
import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { tasks } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

const clean = (v: string | null | undefined) => {
  const t = (v ?? "").trim();
  return t ? t : null;
};

export type NewTaskInput = {
  title: string;
  leadId?: string | null;
  contactId?: string | null;
  opportunityId?: string | null;
  dueAt?: Date | null;
  ownerId?: string | null;
  source?: "manual" | "auto";
};

export async function createTaskRecord(
  db: AnyPgDb,
  input: NewTaskInput,
  actorId: string | null
): Promise<{ id: string }> {
  const title = clean(input.title);
  if (!title) throw new Error("Task title is required");
  const [row] = await db
    .insert(tasks)
    .values({
      title,
      leadId: input.leadId ?? null,
      contactId: input.contactId ?? null,
      opportunityId: input.opportunityId ?? null,
      dueAt: input.dueAt ?? null,
      ownerId: input.ownerId ?? actorId,
      source: input.source ?? "manual",
      createdBy: actorId,
    })
    .returning();
  return { id: row.id };
}

export async function setTaskDone(db: AnyPgDb, id: string, done: boolean): Promise<void> {
  await db.update(tasks).set({ done }).where(eq(tasks.id, id));
}

/** Called from the lemlist ingest path when a reply/interested/positive-call activity resolves
 *  to an existing lead — surfaces the hot signal as a same-day follow-up rather than requiring
 *  someone to notice it in the activity feed. Due today, `source: "auto"`. */
export async function autoCreateFollowUpTask(
  db: AnyPgDb,
  input: { title: string; leadId: string; ownerId: string | null }
): Promise<void> {
  await db.insert(tasks).values({
    title: input.title,
    leadId: input.leadId,
    dueAt: new Date(),
    ownerId: input.ownerId,
    source: "auto",
  });
}

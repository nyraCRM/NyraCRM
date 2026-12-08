/* Shared reconciliation-poll logic — one implementation, two callers: the scheduled cron
   (app/api/cron/lemlist-poll/route.ts, CRON_SECRET-guarded, runs once/day on Vercel Hobby) and the
   Outreach dashboard's manual "Sync Lemlist" button (app/o/dashboard-actions.ts's syncLemlistNow,
   signed-in-user-guarded instead). Neither caller duplicates the cursor/fetch/ingest logic — this
   is the one place it lives, matching this codebase's lib/*.ts-is-the-source-of-truth convention.
   Pure data logic only: no revalidatePath here (a Next.js app-layer concern) — each caller decides
   what to revalidate off the returned summary, same split every other lib/db/*.ts write function
   already follows. */
import { desc, eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { interactions } from "../db/schema";
import { ingestLemlistActivity, disqualifyLeadsFromArchivedCampaigns } from "./ingest";
import { listActivities } from "./client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type LemlistPollResult = {
  since: string;
  fetched: number;
  inserted: number;
  disqualifiedForEndedCadence: number;
  disqualifiedLeadIds: string[];
};

async function lastLemlistCursor(db: AnyPgDb): Promise<string> {
  const [row] = await db
    .select({ occurredAt: interactions.occurredAt })
    .from(interactions)
    .where(eq(interactions.source, "lemlist"))
    .orderBy(desc(interactions.occurredAt))
    .limit(1);
  if (row) return row.occurredAt.toISOString();
  return new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
}

export async function runLemlistPoll(db: AnyPgDb): Promise<LemlistPollResult> {
  const since = await lastLemlistCursor(db);
  const activities = await listActivities({ since, limit: 100 });

  const results: { ok?: boolean; status?: string; reason?: string }[] = [];
  for (const activity of activities) {
    try {
      results.push(await ingestLemlistActivity(db, activity));
    } catch (err) {
      results.push({ ok: false, reason: (err as Error).message });
    }
  }
  const inserted = results.filter((r) => r.status === "inserted").length;

  // Best-effort: a failure here shouldn't turn an otherwise-successful activity poll into a
  // thrown error, since the two are unrelated concerns sharing one poll cycle (M97).
  let disqualifiedForEndedCadence = 0;
  let disqualifiedLeadIds: string[] = [];
  try {
    const cleanup = await disqualifyLeadsFromArchivedCampaigns(db);
    disqualifiedForEndedCadence = cleanup.disqualified;
    disqualifiedLeadIds = cleanup.leadIds;
  } catch (err) {
    console.error("disqualifyLeadsFromArchivedCampaigns failed:", (err as Error).message);
  }

  return { since, fetched: activities.length, inserted, disqualifiedForEndedCadence, disqualifiedLeadIds };
}

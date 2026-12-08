"use server";
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth/dal";
import { canWrite } from "@/lib/auth/rbac";
import { hasDb, getDb } from "@/lib/db/client";
import { lemlistConfigured } from "@/lib/lemlist/client";
import { runLemlistPoll, type LemlistPollResult } from "@/lib/lemlist/poll";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** Manual "Sync Lemlist" trigger (components/crm/SyncLemlistButton.tsx) — the webhook is still the
 *  real, primary path; this exists so a rep isn't stuck waiting for the daily reconciliation cron
 *  (app/api/cron/lemlist-poll/route.ts, once/day on Vercel's Hobby plan) when they want fresh data
 *  right now. Shares runLemlistPoll() with the cron route rather than duplicating it — same
 *  cursor/fetch/ingest logic either way, just a different trigger and a different guard (a signed-
 *  in write-capable user here, CRON_SECRET there). */
export async function syncLemlistNow(): Promise<Result<LemlistPollResult>> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to sync." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot trigger a sync." };
  if (!lemlistConfigured()) return { ok: false, error: "LEMLIST_API_KEY is not set." };

  try {
    const result = await runLemlistPoll(getDb());
    if (result.inserted > 0 || result.disqualifiedForEndedCadence > 0) {
      revalidatePath("/o");
      revalidatePath("/o/leads");
    }
    for (const leadId of result.disqualifiedLeadIds) revalidatePath(`/o/leads/${leadId}`);
    return { ok: true, data: result };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Sync failed." };
  }
}

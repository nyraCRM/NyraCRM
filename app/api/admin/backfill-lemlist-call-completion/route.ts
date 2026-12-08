/* One-off backfill (2026-08-05, date range 2026-07-25..2026-08-05 per direct user instruction):
   for every call logged in that window against a lemlist-sourced lead, mark the corresponding
   lemlist phone task done and (re-)push the call's sentiment outcome. Covers the window where
   fetchLemlistCampaignLeads()'s task/lead id join was broken (M65 shipped it wrong, M70 fixed the
   join itself) — a queue-built call in this window never had a usable lemlistTaskId to mark done
   with at call time. This route re-derives it now instead: fetches each involved campaign's
   still-PENDING phone tasks (the same listPhoneTasks() the live path now uses, M70) and matches
   by lead.lemlistLeadId. A task lemlist has already auto-expired/removed (or a genuine earlier
   completion) simply won't show up here — nothing to mark done for that lead, not an error.

   Sentiment (pushCallOutcomeToLemlist — interested/not-interested/pause/unsubscribe) has been
   wired into every real-disposition call since M52, independent of the mark-task-done bug — this
   is mostly cheap re-confirmation insurance (idempotent: marking someone interested twice is
   harmless), not expected to be the main gap. Uses each lead's MOST RECENT qualifying call in the
   window (not every call) so the final lemlist state reflects the true latest outcome, not an
   out-of-order blast of every intermediate disposition.

   Auth matches the other admin backfill routes: Authorization: Bearer $CRON_SECRET.
   GET is a read-only dry run — no writes, safe to call repeatedly. POST executes. */
import { getDb, hasDb } from "@/lib/db/client";
import { findQualifyingCalls, RANGE_START, RANGE_END } from "@/lib/db/backfill-queries";
import { listPhoneTasks, markTaskDone, lemlistConfigured } from "@/lib/lemlist/client";
import { pushCallOutcomeToLemlist } from "@/lib/lemlist/pushback";

export const runtime = "nodejs";
export const maxDuration = 60;

const SENTIMENT_KINDS = new Set(["call_positive", "not_interested", "bad_number", "do_not_contact"]);

/** One listPhoneTasks() call per distinct campaign among the qualifying leads, rate-limited the
 *  same way hydrateLeads() already paces campaign-lead hydration (lemlist's 20-req/2s cap). */
async function taskMapsByCampaign(campaignIds: string[]): Promise<Map<string, Map<string, string>>> {
  const out = new Map<string, Map<string, string>>();
  for (let i = 0; i < campaignIds.length; i++) {
    const campaignId = campaignIds[i];
    try {
      const tasks = await listPhoneTasks(campaignId);
      out.set(campaignId, new Map(tasks.map((t) => [t.leadId, t.id])));
    } catch (e) {
      console.error(`backfill-lemlist-call-completion: failed to load phone tasks for campaign ${campaignId}`, e);
      out.set(campaignId, new Map());
    }
    if (i + 1 < campaignIds.length) await new Promise((r) => setTimeout(r, 2100));
  }
  return out;
}

/** Read-only diagnostic — no writes. */
export async function GET(req: Request) {
  if (!authorized(req)) return Response.json({ ok: false, message: "unauthorized" }, { status: 401 });
  if (!hasDb()) return Response.json({ ok: false, message: "no database connected" });
  if (!lemlistConfigured()) return Response.json({ ok: false, message: "LEMLIST_API_KEY is not set" });

  const db = getDb();
  const qualifying = await findQualifyingCalls(db);
  const campaignIds = [...new Set(qualifying.map((q) => q.campaignId))];
  const maps = await taskMapsByCampaign(campaignIds);

  let willMarkTaskDone = 0;
  const willPushSentiment: Record<string, number> = {};
  for (const q of qualifying) {
    if (maps.get(q.campaignId)?.has(q.lemlistLeadId)) willMarkTaskDone++;
    if (SENTIMENT_KINDS.has(q.latestKind)) willPushSentiment[q.latestKind] = (willPushSentiment[q.latestKind] ?? 0) + 1;
  }

  return Response.json({
    ok: true,
    dryRun: true,
    range: { start: RANGE_START.toISOString(), end: RANGE_END.toISOString() },
    qualifyingLeads: qualifying.length,
    campaigns: campaignIds.length,
    willMarkTaskDone,
    willPushSentiment,
  });
}

export async function POST(req: Request) {
  if (!authorized(req)) return Response.json({ ok: false, message: "unauthorized" }, { status: 401 });
  if (!hasDb()) return Response.json({ ok: false, message: "no database connected" });
  if (!lemlistConfigured()) return Response.json({ ok: false, message: "LEMLIST_API_KEY is not set" });

  const db = getDb();
  const qualifying = await findQualifyingCalls(db);
  const campaignIds = [...new Set(qualifying.map((q) => q.campaignId))];
  const maps = await taskMapsByCampaign(campaignIds);

  let tasksMarkedDone = 0;
  let sentimentPushed = 0;
  const errors: string[] = [];

  for (let i = 0; i < qualifying.length; i++) {
    const q = qualifying[i];
    const taskId = maps.get(q.campaignId)?.get(q.lemlistLeadId);
    if (taskId) {
      try {
        await markTaskDone(taskId);
        tasksMarkedDone++;
      } catch (e) {
        errors.push(`markTaskDone failed for lead ${q.leadId}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (SENTIMENT_KINDS.has(q.latestKind)) {
      // Best-effort, already try/catches internally (lib/lemlist/pushback.ts) — a failure here
      // logs its own console.error and never throws, so it can't add to `errors` above.
      await pushCallOutcomeToLemlist(db, q.leadId, q.latestKind);
      sentimentPushed++;
    }
    if (i + 1 < qualifying.length && (i + 1) % 10 === 0) await new Promise((r) => setTimeout(r, 2100));
  }

  return Response.json({ ok: true, qualifyingLeads: qualifying.length, tasksMarkedDone, sentimentPushed, errors });
}

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

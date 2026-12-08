/* One-off backfill: get pre-existing lemlist-sourced leads into their owner's dial queue.
   ingestLemlistLeadAdded() (lib/lemlist/ingest.ts) now queues both freshly-created and matched
   leads on every webhook touch going forward — but that queueing didn't exist until this session,
   and an earlier version of it only queued matched leads, not fresh creates. Any lemlist lead
   already in the CRM from before either of those existed (an "Import from Lemlist" pull, a
   reply-triggered auto-create, or the pre-fix webhook) has an owner but no queue entry, and would
   otherwise sit there until a rep happens to browse-select them via "Build Queue". This route
   catches them up; it only needs to run once.

   Auth matches the other admin backfill routes: Authorization: Bearer $CRON_SECRET. */
import { getDb, hasDb } from "@/lib/db/client";
import { leadsMissingQueueEntry } from "@/lib/db/backfill-queries";
import { appendToQueue } from "@/lib/db/dial-queue";

export const runtime = "nodejs";
export const maxDuration = 60;

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false; // fail closed — no secret configured means no backfill
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

export async function POST(req: Request) {
  if (!authorized(req)) {
    return Response.json({ ok: false, message: "unauthorized" }, { status: 401 });
  }
  if (!hasDb()) {
    return Response.json({ ok: false, message: "no database connected" });
  }

  const db = getDb();
  const candidates = await leadsMissingQueueEntry(db);
  for (const lead of candidates) {
    await appendToQueue(db, lead.leadOwnerId, lead.id);
  }

  return Response.json({ ok: true, queued: candidates.length });
}

/** Read-only diagnostic — no writes. */
export async function GET(req: Request) {
  if (!authorized(req)) {
    return Response.json({ ok: false, message: "unauthorized" }, { status: 401 });
  }
  if (!hasDb()) {
    return Response.json({ ok: false, message: "no database connected" });
  }

  const db = getDb();
  const candidates = await leadsMissingQueueEntry(db);
  return Response.json({ ok: true, eligible: candidates.length });
}

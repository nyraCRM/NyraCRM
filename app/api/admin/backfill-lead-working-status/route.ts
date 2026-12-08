/* One-off backfill: promote existing leads from "Open" to "Working" when they already have at
   least one logged interaction — leads that got activity (a manual log, a real dialer call, or a
   lemlist sync) before promoteLeadToWorking() (lib/db/leads-write.ts) existed, so no interaction
   insert ever fired the promotion for them. Every path that attaches an interaction to a lead now
   calls promoteLeadToWorking() going forward (lib/db/interactions-write.ts, lib/dialer/ingest.ts,
   lib/lemlist/ingest.ts) — this route only needs to run once, to catch up leads whose activity
   predates that.

   "Open with activity" mirrors promoteLeadToWorking's own rule (only promotes a lead whose current
   status is exactly "Open") intersected with "has at least one interactions row" — reuses
   promoteLeadToWorking itself rather than re-implementing the status-change write, so the two can
   never drift apart.

   Not on a schedule — trigger it once. Auth matches the other admin backfill routes:
   Authorization: Bearer $CRON_SECRET. */
import { getDb, hasDb } from "@/lib/db/client";
import { openLeadIdsWithActivity } from "@/lib/db/backfill-queries";
import { promoteLeadToWorking } from "@/lib/db/leads-write";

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
  const candidateIds = await openLeadIdsWithActivity(db);
  for (const id of candidateIds) {
    await promoteLeadToWorking(db, id);
  }

  return Response.json({ ok: true, promoted: candidateIds.length });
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
  const candidateIds = await openLeadIdsWithActivity(db);
  return Response.json({ ok: true, eligible: candidateIds.length });
}

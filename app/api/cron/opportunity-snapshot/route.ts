/* Daily opportunity snapshot (M171) — the write side of forecast history.
   Copies every live opportunity's value/stage/close date/owner into opportunity_snapshots once
   a day, so the pipeline waterfall and forecast trend have something to diff. Same auth/shape as
   app/api/cron/workflow-check/route.ts. See vercel.json's `crons` entry for the schedule.

   Scheduled BEFORE the other crons (see vercel.json) deliberately: a snapshot should describe
   the day as the reps left it, not as that morning's lemlist/workflow automation rewrote it. */
import { revalidatePath } from "next/cache";
import { getDb, hasDb } from "@/lib/db/client";
import { captureSnapshots } from "@/lib/db/opportunity-snapshots";

export const runtime = "nodejs";
// One insert covering every live opportunity — well under the default, but this runs unattended
// and a workspace with a lot of pipeline shouldn't start failing silently at the boundary.
export const maxDuration = 60;

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false; // fail closed — no secret configured means no capture
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(req: Request) {
  if (!authorized(req)) {
    return Response.json({ ok: false, message: "unauthorized" }, { status: 401 });
  }
  if (!hasDb()) {
    return Response.json({ ok: false, message: "no database connected" });
  }

  let result;
  try {
    // No explicit date — captureSnapshots defaults to today and upserts, so a retry after a
    // partial failure re-runs cleanly rather than doubling up.
    result = await captureSnapshots(getDb());
  } catch (err) {
    return Response.json({ ok: false, message: (err as Error).message }, { status: 502 });
  }

  revalidatePath("/d/forecast");
  return Response.json({ ok: true, ...result });
}

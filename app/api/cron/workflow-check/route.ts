/* Time-based / no-activity workflow rules (M134) — the "no_activity" trigger has no write-path
   call site to hook into (unlike "status_reached"), so it's evaluated on a schedule instead. Same
   auth/shape as app/api/cron/lemlist-poll/route.ts, just polling runTimeBasedWorkflowRules
   (lib/db/workflow-rules.ts) instead of the lemlist cursor. See vercel.json's `crons` entry for
   the schedule. */
import { revalidatePath } from "next/cache";
import { getDb, hasDb } from "@/lib/db/client";
import { runTimeBasedWorkflowRules } from "@/lib/db/workflow-rules";

export const runtime = "nodejs";
// A full scan (every non-terminal Lead + Opportunity, each needing an activity lookup and a
// firings read/write) can run past Vercel's default Function timeout on a workspace with a lot of
// open pipeline — same reasoning app/api/cron/lemlist-poll/route.ts's maxDuration already has.
export const maxDuration = 60;

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false; // fail closed — no secret configured means no polling
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(req: Request) {
  if (!authorized(req)) {
    return Response.json({ ok: false, message: "unauthorized" }, { status: 401 });
  }
  if (!hasDb()) {
    return Response.json({ ok: false, message: "no database connected" });
  }

  const db = getDb();
  let result;
  try {
    result = await runTimeBasedWorkflowRules(db);
  } catch (err) {
    return Response.json({ ok: false, message: (err as Error).message }, { status: 502 });
  }

  if (result.fired > 0) {
    revalidatePath("/o/leads");
    revalidatePath("/d/opportunities");
  }

  return Response.json({ ok: true, ...result });
}

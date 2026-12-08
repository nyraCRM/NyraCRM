/* Reconciliation poll — backstop for the lemlist webhook.
   Webhooks are the primary path (real-time); this exists only to self-heal anything a dropped
   delivery or a temporary outage missed. Runs on a schedule (vercel.json `crons`), not on demand —
   see app/o/dashboard-actions.ts's syncLemlistNow for the signed-in-user-triggered equivalent
   (components/crm/SyncLemlistButton.tsx), which shares this same runLemlistPoll() rather than
   duplicating the cursor/fetch/ingest logic.

   Cursor + idempotency: see lib/lemlist/poll.ts's own comment. */
import { revalidatePath } from "next/cache";
import { getDb, hasDb } from "@/lib/db/client";
import { lemlistConfigured } from "@/lib/lemlist/client";
import { runLemlistPoll } from "@/lib/lemlist/poll";

export const runtime = "nodejs";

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
  if (!lemlistConfigured()) {
    return Response.json({ ok: false, message: "LEMLIST_API_KEY is not set" });
  }

  const db = getDb();
  let result;
  try {
    result = await runLemlistPoll(db);
  } catch (err) {
    return Response.json({ ok: false, message: (err as Error).message }, { status: 502 });
  }

  if (result.inserted > 0 || result.disqualifiedForEndedCadence > 0) {
    revalidatePath("/o");
    revalidatePath("/o/leads");
  }
  for (const leadId of result.disqualifiedLeadIds) revalidatePath(`/o/leads/${leadId}`);

  return Response.json({ ok: true, ...result });
}

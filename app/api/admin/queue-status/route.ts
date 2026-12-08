/* Read-only diagnostic: pending dial_queue_items grouped by owner. Built to answer a real "why
   don't I see my queued leads" report — /o/calls/queue's getMyQueue() (app/o/calls/queue-actions.ts)
   only ever shows the *logged-in user's own* queue, and dial_queue_items.ownerId has no "assign
   lead to rep" concept behind it — a lead's owner is whatever createLeadRecord()'s "first user on
   file" fallback picked at creation time, which usually isn't whoever ends up checking the page.
   Same "build the diagnostic instead of guessing from the outside" instinct as /api/twilio/status.

   Auth matches the other admin routes: Authorization: Bearer $CRON_SECRET. */
import { eq } from "drizzle-orm";
import { getDb, hasDb } from "@/lib/db/client";
import { dialQueueItems, users } from "@/lib/db/schema";

export const runtime = "nodejs";

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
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
  const rows = await db
    .select({ ownerId: dialQueueItems.ownerId, ownerName: users.name, ownerEmail: users.email })
    .from(dialQueueItems)
    .innerJoin(users, eq(dialQueueItems.ownerId, users.id))
    .where(eq(dialQueueItems.status, "pending"));

  const byOwner = new Map<string, { ownerId: string; name: string; email: string; pending: number }>();
  for (const r of rows) {
    const existing = byOwner.get(r.ownerId);
    if (existing) existing.pending += 1;
    else byOwner.set(r.ownerId, { ownerId: r.ownerId, name: r.ownerName, email: r.ownerEmail, pending: 1 });
  }

  return Response.json({ ok: true, totalPending: rows.length, byOwner: Array.from(byOwner.values()) });
}

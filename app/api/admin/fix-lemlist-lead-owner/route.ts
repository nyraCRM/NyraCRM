/* One-off correction: reassign every lemlist-sourced lead's leadOwnerId to the one account that
   owns all lemlist leads (see resolveLemlistLeadOwnerId(), lib/db/leads-write.ts — a deliberate
   business rule, not a generic default). createLeadRecord() previously fell back to "the first
   user on file" with no lemlist-aware override, which split existing lemlist leads across
   whichever user that query happened to return at different points in time (found via
   /api/admin/queue-status after a backfilled batch of 186 queued leads landed 28/158 across two
   different accounts instead of one). Every lemlist creation path now passes the correct owner
   explicitly going forward — this route only needs to run once, to correct what's already there.

   Also moves any already-queued pending dial_queue_items row for those leads onto the corrected
   owner (see reassignQueueOwnership(), lib/db/dial-queue.ts) — fixing leads.leadOwnerId alone
   doesn't retroactively touch a queue row already inserted under the previous owner, which is why
   the first run of this route (reassigning only the lead column) still showed the same 28/158
   split in /api/admin/queue-status afterward.

   Auth matches the other admin backfill routes: Authorization: Bearer $CRON_SECRET. */
import { resolveLemlistLeadOwnerId } from "@/lib/lemlist/owner";
import { eq, and, isNotNull, ne } from "drizzle-orm";
import { getDb, hasDb } from "@/lib/db/client";
import { leads, dialQueueItems } from "@/lib/db/schema";
import { misownedLemlistLeadIds, allLemlistLeadIds } from "@/lib/db/backfill-queries";

import { reassignQueueOwnership } from "@/lib/db/dial-queue";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  if (!authorized(req)) {
    return Response.json({ ok: false, message: "unauthorized" }, { status: 401 });
  }
  if (!hasDb()) {
    return Response.json({ ok: false, message: "no database connected" });
  }

  const db = getDb();
  const correctOwnerId = await resolveLemlistLeadOwnerId(db);
  if (!correctOwnerId) {
    return Response.json({ ok: false, message: "the configured lemlist lead owner account was not found" });
  }

  const ids = await misownedLemlistLeadIds(db, correctOwnerId);
  for (const id of ids) {
    await db.update(leads).set({ leadOwnerId: correctOwnerId }).where(eq(leads.id, id));
  }

  // Independent of the leadOwnerId fix above — sweeps every lemlist lead's queue row, not just the
  // ones this pass touched, since a row can lag behind an already-corrected lead from an earlier run.
  const queueRowsMoved = await reassignQueueOwnership(db, await allLemlistLeadIds(db), correctOwnerId);

  return Response.json({ ok: true, reassigned: ids.length, queueRowsMoved });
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
  const correctOwnerId = await resolveLemlistLeadOwnerId(db);
  if (!correctOwnerId) {
    return Response.json({ ok: false, message: "the configured lemlist lead owner account was not found" });
  }

  const ids = await misownedLemlistLeadIds(db, correctOwnerId);
  const staleQueueRows = (
    await db
      .select({ id: dialQueueItems.id })
      .from(dialQueueItems)
      .innerJoin(leads, eq(dialQueueItems.leadId, leads.id))
      .where(and(isNotNull(leads.lemlistLeadId), eq(dialQueueItems.status, "pending"), ne(dialQueueItems.ownerId, correctOwnerId)))
  ).length;
  return Response.json({ ok: true, correctOwnerId, eligible: ids.length, staleQueueRows });
}

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

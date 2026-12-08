/* One-off backfill: give pre-existing lemlist-sourced leads a phone number so they're actually
   dialable, not silently auto-skipped by the queue the moment a rep opens it.

   ingestLemlistLeadAdded()/autoCreateLeadFromActivity() (lib/lemlist/ingest.ts) create a lead from
   a hydrated lemlist profile but never forwarded profile.phone into verifiedPhone — a real gap,
   not a deliberate omission (the two OTHER lemlist lead-creation call sites, buildDialQueue() and
   importLemlistLeads(), both already do `verifiedPhone: p.phone` correctly). Every lead created
   through either of those two paths before that fix landed has verifiedPhone: null and nothing in
   customFields.mobile/phone either, so resolveCurrentQueueLead() (lib/db/dial-queue.ts) — which
   auto-marks any queue row with no resolvable phone as "skipped" the instant anyone loads the
   queue — silently skipped them. The lead got a dial_queue_items row and then vanished from view,
   which looks exactly like "never queued at all."

   This route re-hydrates each affected lead from lemlist's own API (the same source the original
   create pulled from), fills verifiedPhone if lemlist actually has one on file, and re-queues them
   (appendToQueue is a no-op if a pending row already exists, so this is safe to run more than
   once) so a fresh, un-skipped row is waiting the next time their owner opens the queue. Only
   needs to run once — going forward, both create paths already set verifiedPhone at creation time.

   Auth matches the other admin backfill routes: Authorization: Bearer $CRON_SECRET. */
import { eq } from "drizzle-orm";
import { getDb, hasDb } from "@/lib/db/client";
import { leads } from "@/lib/db/schema";
import { leadsMissingVerifiedPhone } from "@/lib/db/backfill-queries";
import { getLeadById } from "@/lib/lemlist/client";
import { appendToQueue } from "@/lib/db/dial-queue";

export const runtime = "nodejs";
export const maxDuration = 60;

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false; // fail closed — no secret configured means no backfill
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

export async function POST(req: Request) {
  if (!authorized(req)) return Response.json({ ok: false, message: "unauthorized" }, { status: 401 });
  if (!hasDb()) return Response.json({ ok: false, message: "no database connected" });

  const db = getDb();
  const candidates = await leadsMissingVerifiedPhone(db);
  let updated = 0;
  let requeued = 0;
  let noPhoneAtLemlist = 0;
  let hydrateFailed = 0;

  for (const lead of candidates) {
    const profile = await getLeadById(lead.lemlistLeadId).catch(() => null);
    if (!profile) {
      hydrateFailed++;
      continue;
    }
    if (!profile.phone) {
      noPhoneAtLemlist++;
      continue;
    }
    await db.update(leads).set({ verifiedPhone: profile.phone, updatedAt: new Date() }).where(eq(leads.id, lead.id));
    updated++;
    await appendToQueue(db, lead.leadOwnerId, lead.id);
    requeued++;
  }

  return Response.json({ ok: true, eligible: candidates.length, updated, requeued, noPhoneAtLemlist, hydrateFailed });
}

/** Read-only diagnostic — no writes, and doesn't call lemlist's API (rate-limited, only worth
 *  spending on a real run). */
export async function GET(req: Request) {
  if (!authorized(req)) return Response.json({ ok: false, message: "unauthorized" }, { status: 401 });
  if (!hasDb()) return Response.json({ ok: false, message: "no database connected" });

  const db = getDb();
  const candidates = await leadsMissingVerifiedPhone(db);
  return Response.json({ ok: true, eligible: candidates.length });
}

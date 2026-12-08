/* One-off backfill: create Leads for lemlist activity that was ingested into `interactions`
   before it was covered by ingestLemlistActivity's AUTO_CREATE_KINDS check (imported from
   lib/lemlist/ingest.ts — the single source of truth, so this route can't drift out of sync with
   it the way it did the first two times this shipped).

   ingestLemlistActivity() only runs auto-create on a genuinely new interaction insert — an
   activity id that's already in the table just hits the idempotent "duplicate" branch and skips
   it. Worse: a row's `kind` column was set *permanently* by whatever mapActivityType() /
   isPositiveCallOutcome() returned at ingest time — so a row ingested before a kind was added to
   AUTO_CREATE_KINDS (or before call-outcome detection existed at all) is stuck on file with its
   original kind (e.g. the literal lemlist `type` string like `aircallDone`), even after the code
   is fixed. Filtering by the current `kind` column alone would miss those forever. So this route
   re-evaluates every unmatched lemlist interaction's raw payload (`meta`) against the CURRENT
   rules via `effectiveKind()`, not just its stored `kind`.

   Not on a schedule — trigger it once after deploying auto-create, or again any time
   AUTO_CREATE_KINDS gains a kind, or the call-outcome detection logic changes.

   Auth matches the reconciliation poll: Authorization: Bearer $CRON_SECRET. */
import { and, eq, isNull, isNotNull } from "drizzle-orm";
import { getDb, hasDb } from "@/lib/db/client";
import { interactions, leads } from "@/lib/db/schema";
import { autoCreateLeadFromActivity, AUTO_CREATE_KINDS, isPositiveCallOutcome, type Activity } from "@/lib/lemlist/ingest";
import { promoteLeadToWorking } from "@/lib/db/leads-write";

export const runtime = "nodejs";

const AUTO_CREATE_KINDS_SET = new Set<string>(AUTO_CREATE_KINDS);

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false; // fail closed — no secret configured means no backfill
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

/** What kind this row *would* be classified as under today's rules — not necessarily what's
 *  stored. Only re-checks call-outcome detection (the one auto-create rule that depends on the
 *  payload body, not just the `type` string mapActivityType() already normalized into `kind`). */
function effectiveKind(storedKind: string, meta: unknown): string {
  if (AUTO_CREATE_KINDS_SET.has(storedKind)) return storedKind;
  if (meta && typeof meta === "object" && isPositiveCallOutcome(meta as Activity)) return "call_positive";
  return storedKind;
}

function unmatchedLemlistInteractions(db: ReturnType<typeof getDb>) {
  return db
    .select({
      id: interactions.id,
      kind: interactions.kind,
      lemlistLeadId: interactions.lemlistLeadId,
      lemlistCampaignId: interactions.lemlistCampaignId,
      meta: interactions.meta,
    })
    .from(interactions)
    .where(
      and(
        isNull(interactions.leadId),
        isNull(interactions.contactId),
        isNotNull(interactions.lemlistLeadId),
        eq(interactions.source, "lemlist")
      )
    );
}

export async function POST(req: Request) {
  if (!authorized(req)) {
    return Response.json({ ok: false, message: "unauthorized" }, { status: 401 });
  }
  if (!hasDb()) {
    return Response.json({ ok: false, message: "no database connected" });
  }

  const db = getDb();
  const candidates = await unmatchedLemlistInteractions(db);

  let eligible = 0;
  let reclassifiedAsPositiveCall = 0;
  let created = 0;
  let linked = 0;
  let skipped = 0;
  const resolvedLeadIds = new Map<string, string | null>(); // lemlistLeadId -> local lead id (or null if unresolvable)

  for (const row of candidates) {
    const kind = effectiveKind(row.kind, row.meta);
    if (kind !== row.kind) reclassifiedAsPositiveCall++;
    if (!AUTO_CREATE_KINDS_SET.has(kind)) continue;
    eligible++;

    const lemlistLeadId = row.lemlistLeadId!;
    let leadId = resolvedLeadIds.get(lemlistLeadId);
    if (leadId === undefined) {
      const existing = (
        await db.select({ id: leads.id }).from(leads).where(eq(leads.lemlistLeadId, lemlistLeadId)).limit(1)
      )[0];
      leadId = existing
        ? existing.id
        : await autoCreateLeadFromActivity(db, lemlistLeadId, row.lemlistCampaignId, kind, null);
      resolvedLeadIds.set(lemlistLeadId, leadId ?? null);
      if (leadId && !existing) created++;
    }

    if (leadId) {
      await db.update(interactions).set({ leadId }).where(eq(interactions.id, row.id));
      await promoteLeadToWorking(db, leadId);
      linked++;
    } else {
      skipped++;
    }
  }

  return Response.json({
    ok: true,
    scanned: candidates.length,
    eligible,
    reclassifiedAsPositiveCall,
    peopleSeen: resolvedLeadIds.size,
    created,
    linked,
    skipped,
  });
}

/** Read-only diagnostic — no writes. Breaks down every lemlist-sourced interaction by kind and
 *  match state, and previews what a POST would do (`eligibleAfterReevaluation`) without actually
 *  writing anything, so a `scanned`/`eligible` number from POST can be sanity-checked beforehand.
 *  Also returns one sample raw payload per kind (`sampleMetaByKind`) — useful for confirming
 *  which field actually carries a call's outcome/disposition when tuning isPositiveCallOutcome(). */
export async function GET(req: Request) {
  if (!authorized(req)) {
    return Response.json({ ok: false, message: "unauthorized" }, { status: 401 });
  }
  if (!hasDb()) {
    return Response.json({ ok: false, message: "no database connected" });
  }

  const db = getDb();
  const rows = await db
    .select({
      kind: interactions.kind,
      leadId: interactions.leadId,
      contactId: interactions.contactId,
      lemlistLeadId: interactions.lemlistLeadId,
      meta: interactions.meta,
    })
    .from(interactions)
    .where(eq(interactions.source, "lemlist"));

  const byKind: Record<string, number> = {};
  const sampleMetaByKind: Record<string, unknown> = {};
  const eligibleByKind: Record<string, number> = {};
  let withLemlistLeadId = 0;
  let matchedToLead = 0;
  let matchedToContact = 0;
  let unmatched = 0;
  let eligibleAfterReevaluation = 0;

  for (const row of rows) {
    byKind[row.kind] = (byKind[row.kind] ?? 0) + 1;
    if (row.meta && !(row.kind in sampleMetaByKind)) sampleMetaByKind[row.kind] = row.meta;
    if (row.lemlistLeadId) withLemlistLeadId++;
    if (row.leadId) matchedToLead++;
    if (row.contactId) matchedToContact++;
    if (!row.leadId && !row.contactId) {
      unmatched++;
      if (row.lemlistLeadId) {
        const kind = effectiveKind(row.kind, row.meta);
        if (AUTO_CREATE_KINDS_SET.has(kind)) {
          eligibleAfterReevaluation++;
          eligibleByKind[row.kind] = (eligibleByKind[row.kind] ?? 0) + 1;
        }
      }
    }
  }

  return Response.json({
    ok: true,
    totalLemlistInteractions: rows.length,
    byKind,
    withLemlistLeadId,
    matchedToLead,
    matchedToContact,
    unmatched,
    eligibleAfterReevaluation,
    eligibleByKind,
    sampleMetaByKind,
  });
}

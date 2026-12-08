/* One-off backfill: fill in Organization and/or Website (leads.customFields.organisation /
   .website) for existing leads that predate the ingestLemlistActivity() matched-lead backfill
   (lib/lemlist/ingest.ts) — leads imported without a company/domain on file, or created before
   that fix shipped, whose lemlist activity may never fire again to trigger it. Re-hydrates each
   candidate from lemlist and applies the same fill-only-if-missing patch (applyOrganisationPatch)
   the ingest path uses, so a rep's manual edit is never clobbered.

   "Missing company fields" matches the exact display precedence in lib/data/leads.ts (accountName
   ?? customFields.organisation ?? "—"): convertedAccountId is null (not already resolved via a
   converted account) and customFields.organisation OR customFields.website is null/empty — a lead
   with one already set but not the other is still a candidate, since applyOrganisationPatch fills
   each independently.

   Not on a schedule — trigger it once, and again with a fresh POST (or a higher ?limit=) until
   remainingEligible is 0. Auth matches the reconciliation poll and the other admin backfill route:
   Authorization: Bearer $CRON_SECRET. */
import { sql } from "drizzle-orm";
import { getDb, hasDb } from "@/lib/db/client";
import { leads } from "@/lib/db/schema";
import { missingCompanyFieldsFilter } from "@/lib/db/backfill-queries";
import { applyOrganisationPatch } from "@/lib/lemlist/ingest";
import { getLeadById, getLeadByEmail } from "@/lib/lemlist/client";

export const runtime = "nodejs";
export const maxDuration = 60;

const DEFAULT_LIMIT = 100;
// lemlist's 20-requests-per-2-seconds rate limit — same chunk/delay shape as hydrateLeads()
// (lib/lemlist/client.ts), reused here instead of a different hand-rolled number.
const CHUNK = 15;
const CHUNK_DELAY_MS = 2100;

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
  const limitParam = Number(new URL(req.url).searchParams.get("limit"));
  const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 1000) : DEFAULT_LIMIT;

  const candidates = await db.select().from(leads).where(missingCompanyFieldsFilter()).limit(limit);

  let withLemlistId = 0;
  let emailOnly = 0;
  let hydrated = 0;
  let updated = 0;
  let noProfileFound = 0;

  for (let i = 0; i < candidates.length; i += CHUNK) {
    const chunk = candidates.slice(i, i + CHUNK);
    const profiles = await Promise.all(
      chunk.map(async (lead) => {
        if (lead.lemlistLeadId) {
          withLemlistId++;
          return getLeadById(lead.lemlistLeadId).catch((e) => {
            console.error(`lemlist: failed to hydrate lead ${lead.lemlistLeadId} for org backfill`, e);
            return null;
          });
        }
        emailOnly++;
        return getLeadByEmail(lead.email!).catch((e) => {
          console.error(`lemlist: failed to look up ${lead.email} for org backfill`, e);
          return null;
        });
      })
    );

    for (let j = 0; j < chunk.length; j++) {
      const profile = profiles[j];
      if (!profile) {
        noProfileFound++;
        continue;
      }
      hydrated++;
      const beforeCf = (chunk[j].customFields as Record<string, unknown> | null) ?? {};
      await applyOrganisationPatch(db, chunk[j], profile);
      if ((!beforeCf.organisation && profile.companyName) || (!beforeCf.website && profile.companyDomain)) updated++;
    }

    if (i + CHUNK < candidates.length) await new Promise((r) => setTimeout(r, CHUNK_DELAY_MS));
  }

  const [{ count: remainingEligible }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(leads)
    .where(missingCompanyFieldsFilter());

  return Response.json({
    ok: true,
    scanned: candidates.length,
    withLemlistId,
    emailOnly,
    hydrated,
    updated,
    noProfileFound,
    remainingEligible,
  });
}

/** Read-only diagnostic — no lemlist calls, no writes. */
export async function GET(req: Request) {
  if (!authorized(req)) {
    return Response.json({ ok: false, message: "unauthorized" }, { status: 401 });
  }
  if (!hasDb()) {
    return Response.json({ ok: false, message: "no database connected" });
  }

  const db = getDb();
  const rows = await db
    .select({ lemlistLeadId: leads.lemlistLeadId })
    .from(leads)
    .where(missingCompanyFieldsFilter());

  const withLemlistId = rows.filter((r) => r.lemlistLeadId).length;

  return Response.json({
    ok: true,
    eligible: rows.length,
    withLemlistId,
    emailOnly: rows.length - withLemlistId,
  });
}

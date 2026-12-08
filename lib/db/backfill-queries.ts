import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { dialQueueItems, interactions, leads, leadStatuses } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export const RANGE_START = new Date("2026-07-25T00:00:00.000Z");
export const RANGE_END = new Date("2026-08-06T00:00:00.000Z"); // exclusive upper bound — covers all of Aug 5

/** Exported so scripts/lemlist-ingest-smoke.ts can verify the actual jsonb filter logic against
 *  PGlite (real Postgres semantics), rather than a hand-copied duplicate that could drift. */
export function missingCompanyFieldsFilter() {
  const missing = (key: "organisation" | "website") =>
    or(sql`(${leads.customFields}->>${key}) IS NULL`, sql`(${leads.customFields}->>${key}) = ''`);
  return and(
    isNull(leads.convertedAccountId),
    or(isNotNull(leads.lemlistLeadId), isNotNull(leads.email)),
    or(isNull(leads.customFields), missing("organisation"), missing("website"))
  );
}

/** Exported so scripts/db-selftest.ts can verify the actual query logic against PGlite (real
 *  Postgres semantics), rather than a hand-copied duplicate that could drift. */
export async function openLeadIdsWithActivity(db: AnyPgDb): Promise<string[]> {
  const distinct = await db
    .selectDistinct({ leadId: interactions.leadId })
    .from(interactions)
    .where(isNotNull(interactions.leadId));
  const withActivity = distinct.map((r) => r.leadId).filter((id): id is string => id != null);
  if (withActivity.length === 0) return [];

  const rows = await db
    .select({ id: leads.id })
    .from(leads)
    .innerJoin(leadStatuses, eq(leads.statusId, leadStatuses.id))
    .where(and(eq(leadStatuses.systemRole, "open"), inArray(leads.id, withActivity)));
  return rows.map((r) => r.id);
}

export type QualifyingLead = {
  leadId: string;
  lemlistLeadId: string;
  campaignId: string;
  latestKind: string;
};

/** One row per distinct lead with >=1 call in the window, joined to that lead's lemlist ids —
 *  leads with no lemlistLeadId/campaignId (never lemlist-sourced) are excluded outright. Picks
 *  each lead's most recent qualifying call for the sentiment kind (rows come back newest-first,
 *  first hit per lead wins). Exported so db:selftest can verify the query logic against PGlite. */
export async function findQualifyingCalls(db: AnyPgDb): Promise<QualifyingLead[]> {
  const rows = await db
    .select({
      leadId: interactions.leadId,
      kind: interactions.kind,
      lemlistLeadId: leads.lemlistLeadId,
      campaignId: leads.lemlistCampaignId,
    })
    .from(interactions)
    .innerJoin(leads, eq(interactions.leadId, leads.id))
    .where(
      and(
        eq(interactions.channel, "call"),
        isNotNull(interactions.leadId),
        isNotNull(leads.lemlistLeadId),
        isNotNull(leads.lemlistCampaignId),
        gte(interactions.occurredAt, RANGE_START),
        lte(interactions.occurredAt, RANGE_END)
      )
    )
    .orderBy(desc(interactions.occurredAt));

  const byLead = new Map<string, QualifyingLead>();
  for (const r of rows) {
    if (!r.leadId || !r.lemlistLeadId || !r.campaignId || byLead.has(r.leadId)) continue;
    byLead.set(r.leadId, { leadId: r.leadId, lemlistLeadId: r.lemlistLeadId, campaignId: r.campaignId, latestKind: r.kind });
  }
  return [...byLead.values()];
}

/** Every lemlist-sourced lead with an owner, a lemlistLeadId to re-hydrate from, no verifiedPhone
 *  on file, and no phone/mobile custom field either — those already resolve fine via
 *  resolveCurrentQueueLead's own fallback chain, so they're not actually broken. Exported so
 *  scripts/db-selftest.ts can verify the query logic against PGlite. */
export async function leadsMissingVerifiedPhone(
  db: AnyPgDb
): Promise<{ id: string; lemlistLeadId: string; leadOwnerId: string }[]> {
  const rows = await db
    .select({ id: leads.id, lemlistLeadId: leads.lemlistLeadId, leadOwnerId: leads.leadOwnerId, customFields: leads.customFields })
    .from(leads)
    .where(and(isNotNull(leads.lemlistLeadId), isNotNull(leads.leadOwnerId), isNull(leads.verifiedPhone)));
  return rows
    .filter((r: (typeof rows)[number]) => {
      const cf = (r.customFields as { mobile?: string; phone?: string } | null) ?? {};
      return !cf.mobile && !cf.phone;
    })
    .map((r: (typeof rows)[number]) => ({ id: r.id, lemlistLeadId: r.lemlistLeadId as string, leadOwnerId: r.leadOwnerId as string }));
}

/** Every lemlist-sourced lead with an owner but no `pending` row in that owner's queue yet.
 *  Exported so scripts/db-selftest.ts can verify the actual query logic against PGlite, rather
 *  than a hand-copied duplicate that could drift. */
export async function leadsMissingQueueEntry(db: AnyPgDb): Promise<{ id: string; leadOwnerId: string }[]> {
  const rows = await db
    .select({ id: leads.id, leadOwnerId: leads.leadOwnerId })
    .from(leads)
    .leftJoin(
      dialQueueItems,
      and(
        eq(dialQueueItems.leadId, leads.id),
        eq(dialQueueItems.ownerId, leads.leadOwnerId),
        eq(dialQueueItems.status, "pending")
      )
    )
    .where(and(isNotNull(leads.lemlistLeadId), isNotNull(leads.leadOwnerId), isNull(dialQueueItems.id)));
  return rows.filter((r): r is { id: string; leadOwnerId: string } => r.leadOwnerId != null);
}

/** Every lemlist-sourced lead not already owned by the correct account. Exported so
 *  scripts/db-selftest.ts can verify the query logic against PGlite. */
export async function misownedLemlistLeadIds(db: AnyPgDb, correctOwnerId: string): Promise<string[]> {
  const rows = await db
    .select({ id: leads.id })
    .from(leads)
    .where(and(isNotNull(leads.lemlistLeadId), or(isNull(leads.leadOwnerId), ne(leads.leadOwnerId, correctOwnerId))));
  return rows.map((r) => r.id);
}

/** Every lemlist-sourced lead, full stop — used to sweep dial_queue_items rows independently of
 *  whether the lead itself needed a leadOwnerId fix *in this pass*. Real bug this closes: a lead
 *  already corrected in an earlier run of this route no longer shows up in
 *  misownedLemlistLeadIds() at all, so scoping the queue-row move to that list left its
 *  already-queued row permanently stuck under the old owner — reassignQueueOwnership() itself
 *  already no-ops on any row that's already correctly owned, so passing the full set here is safe. */
export async function allLemlistLeadIds(db: AnyPgDb): Promise<string[]> {
  const rows = await db.select({ id: leads.id }).from(leads).where(isNotNull(leads.lemlistLeadId));
  return rows.map((r) => r.id);
}

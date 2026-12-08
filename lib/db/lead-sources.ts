/* Admin CRUD for lead_sources (M147, Admin → Sources). Same flat label+position shape as
   lib/db/lead-statuses.ts, minus the systemRole concept — nothing in this codebase looks up a
   source by identity (no automation branches on "is this the Referral source"), so there's no
   stable-key problem to solve here, just rename/reorder/delete freely. Shared by both Lead
   (leads.sourceId) and Opportunity (opportunities.sourceId, M147) — "where did this come from" is
   one taxonomy, not two. */
import { eq, ne, and, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { leadSources, leads, opportunities } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export async function listLeadSourceRows(db: AnyPgDb) {
  return db.select().from(leadSources).orderBy(leadSources.position);
}

export type NewLeadSourceInput = { label: string };

export async function createLeadSource(db: AnyPgDb, input: NewLeadSourceInput) {
  const label = input.label.trim();
  if (!label) throw new Error("Label is required.");
  const [existing] = await db.select().from(leadSources).where(eq(leadSources.label, label)).limit(1);
  if (existing) throw new Error(`A source called "${label}" already exists.`);

  const [maxRow] = await db.select({ max: sql<number>`coalesce(max(${leadSources.position}), -1)` }).from(leadSources);
  const position = Number(maxRow?.max ?? -1) + 1;
  const [created] = await db.insert(leadSources).values({ label, position }).returning();
  return created;
}

export type UpdateLeadSourceInput = { label?: string };

export async function updateLeadSource(db: AnyPgDb, id: string, input: UpdateLeadSourceInput) {
  const set: Record<string, unknown> = {};
  if (input.label !== undefined) {
    const label = input.label.trim();
    if (!label) throw new Error("Label is required.");
    const [dupe] = await db.select().from(leadSources).where(and(eq(leadSources.label, label), ne(leadSources.id, id))).limit(1);
    if (dupe) throw new Error(`A source called "${label}" already exists.`);
    set.label = label;
  }
  if (Object.keys(set).length === 0) return;
  await db.update(leadSources).set(set).where(eq(leadSources.id, id));
}

/** Full reorder — mirrors reorderLeadStatuses exactly. */
export async function reorderLeadSources(db: AnyPgDb, orderedIds: string[]) {
  for (let i = 0; i < orderedIds.length; i++) {
    await db.update(leadSources).set({ position: i }).where(eq(leadSources.id, orderedIds[i]));
  }
}

/** Blocked only when at least one Lead or Opportunity still references it — leads.sourceId/
 *  opportunities.sourceId are nullable FKs, so Postgres wouldn't reject the delete outright (unlike
 *  leadStatuses.statusId, which is NOT NULL), but silently orphaning live records' sourceId would
 *  leave them pointing at a row that no longer exists. Pre-checking gives a real error message
 *  instead of an FK you'd only notice on the next join. */
export async function deleteLeadSource(db: AnyPgDb, id: string): Promise<void> {
  const [source] = await db.select().from(leadSources).where(eq(leadSources.id, id)).limit(1);
  if (!source) return;

  const [{ count: leadCount }] = await db.select({ count: sql<number>`count(*)` }).from(leads).where(eq(leads.sourceId, id));
  const [{ count: oppCount }] = await db.select({ count: sql<number>`count(*)` }).from(opportunities).where(eq(opportunities.sourceId, id));
  const total = Number(leadCount) + Number(oppCount);
  if (total > 0) {
    throw new Error(`"${source.label}" is still used by ${total} record${total === 1 ? "" : "s"} — reassign ${total === 1 ? "it" : "them"} first.`);
  }

  await db.delete(leadSources).where(eq(leadSources.id, id));
}

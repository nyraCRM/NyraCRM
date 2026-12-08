/* Reference-data helpers — find-or-create config rows (statuses, sources) by label.
   Keeps importers/writers resilient on an unseeded database. */
import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { leadStatuses, leadSources } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export async function ensureLeadStatus(
  db: AnyPgDb,
  label: string,
  position = 0,
  color: string | null = null
) {
  const [r] = await db.select().from(leadStatuses).where(eq(leadStatuses.label, label)).limit(1);
  if (r) return r;
  const [n] = await db.insert(leadStatuses).values({ label, position, color }).returning();
  return n;
}

export async function ensureLeadSource(db: AnyPgDb, label: string, position = 0) {
  const [r] = await db.select().from(leadSources).where(eq(leadSources.label, label)).limit(1);
  if (r) return r;
  const [n] = await db.insert(leadSources).values({ label, position }).returning();
  return n;
}

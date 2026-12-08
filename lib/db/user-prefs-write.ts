/* Per-user list-view column preferences — own preference, not admin-controlled (see
   users.listColumnPrefs's own schema comment). One JSONB blob keyed by entity rather than a
   dedicated table, matching this codebase's existing convention for simple per-record preference
   data (leads.customFields, accounts.customFields, etc.). */
import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { users } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type ListEntity = "leads" | "contacts" | "accounts" | "opportunities";

/** The extra (non-baseline) columns this user has chosen to show on `entity`'s list view — empty
 *  if never set. Each table's baseline columns (Name, Email, ...) always render regardless; this
 *  only controls which additional custom-field columns join them. */
export async function getListColumnPrefs(db: AnyPgDb, userId: string, entity: ListEntity): Promise<string[]> {
  const [row] = await db.select({ listColumnPrefs: users.listColumnPrefs }).from(users).where(eq(users.id, userId)).limit(1);
  const prefs = (row?.listColumnPrefs as Record<string, string[]> | null) ?? {};
  return Array.isArray(prefs[entity]) ? prefs[entity] : [];
}

export async function updateListColumnPrefs(db: AnyPgDb, userId: string, entity: ListEntity, columns: string[]): Promise<void> {
  const [row] = await db.select({ listColumnPrefs: users.listColumnPrefs }).from(users).where(eq(users.id, userId)).limit(1);
  const prefs = (row?.listColumnPrefs as Record<string, string[]> | null) ?? {};
  await db.update(users).set({ listColumnPrefs: { ...prefs, [entity]: columns } }).where(eq(users.id, userId));
}

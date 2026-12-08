/* Per-user record-detail-page layout override (configurator mode) — own preference, not
   admin-controlled, same convention as users.listColumnPrefs (lib/db/user-prefs-write.ts): one
   JSONB blob on `users` keyed by entity, read-modify-write per entity key.

   Unlike org_settings (already in prod, only rows can be missing), `users.card_layout_prefs` is a
   brand-new COLUMN — on any database that hasn't run its migration yet, a bare SELECT referencing
   it throws outright, not just returns no rows. Every function here degrades to the "no override"
   default (null / no-op) on any error instead, matching org-settings.ts's defensive posture for the
   same reason: this project's deploy story (hand-pasted SQL into Neon) makes "migration not yet
   applied" a normal, expected state to code against, not an edge case. */
import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { users } from "./schema";
import type { LayoutEntry, RecordLayoutEntity } from "@/lib/record-layout/types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export async function getRecordLayoutPrefs(db: AnyPgDb, userId: string, entity: RecordLayoutEntity): Promise<LayoutEntry[] | null> {
  try {
    const [row] = await db.select({ cardLayoutPrefs: users.cardLayoutPrefs }).from(users).where(eq(users.id, userId)).limit(1);
    const prefs = (row?.cardLayoutPrefs as Record<string, LayoutEntry[]> | null) ?? {};
    const entry = prefs[entity];
    return Array.isArray(entry) && entry.length > 0 ? entry : null;
  } catch {
    return null;
  }
}

export async function updateRecordLayoutPrefs(db: AnyPgDb, userId: string, entity: RecordLayoutEntity, layout: LayoutEntry[]): Promise<void> {
  const [row] = await db.select({ cardLayoutPrefs: users.cardLayoutPrefs }).from(users).where(eq(users.id, userId)).limit(1);
  const prefs = (row?.cardLayoutPrefs as Record<string, LayoutEntry[]> | null) ?? {};
  await db.update(users).set({ cardLayoutPrefs: { ...prefs, [entity]: layout } }).where(eq(users.id, userId));
}

/** Clears just this entity's override ("use org default"), leaving any other entity's override on
 *  the same user untouched. */
export async function clearRecordLayoutPrefs(db: AnyPgDb, userId: string, entity: RecordLayoutEntity): Promise<void> {
  const [row] = await db.select({ cardLayoutPrefs: users.cardLayoutPrefs }).from(users).where(eq(users.id, userId)).limit(1);
  const prefs = { ...((row?.cardLayoutPrefs as Record<string, LayoutEntry[]> | null) ?? {}) };
  delete prefs[entity];
  await db.update(users).set({ cardLayoutPrefs: prefs }).where(eq(users.id, userId));
}

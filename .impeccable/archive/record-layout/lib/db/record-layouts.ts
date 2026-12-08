/* Named record-layout library + per-role default assignment (M149, Admin → Layout). Replaces
   M148's single flat org-wide default (lib/db/record-layout-settings.ts, retired) — an admin now
   builds a library of named layouts per entity and assigns one as the default for each role. See
   lib/record-layout/resolve.ts for how this composes with a per-user override
   (lib/db/record-layout-prefs.ts) and the hardcoded fallback (lib/record-layout/defaults.ts). */
import { eq, and, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { recordLayouts, recordLayoutRoleAssignments } from "./schema";
import type { LayoutEntry, RecordLayoutEntity } from "@/lib/record-layout/types";
import type { Role } from "@/lib/auth/constants";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type RecordLayoutRow = {
  id: string;
  entityType: RecordLayoutEntity;
  name: string;
  layout: LayoutEntry[];
  createdAt: Date;
  updatedAt: Date;
};

export async function listRecordLayouts(db: AnyPgDb, entity: RecordLayoutEntity): Promise<RecordLayoutRow[]> {
  try {
    const rows = await db.select().from(recordLayouts).where(eq(recordLayouts.entityType, entity)).orderBy(recordLayouts.createdAt);
    return rows as RecordLayoutRow[];
  } catch {
    return [];
  }
}

export async function createRecordLayout(
  db: AnyPgDb,
  entity: RecordLayoutEntity,
  name: string,
  layout: LayoutEntry[],
  actorId: string | null
): Promise<RecordLayoutRow> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Layout name is required.");
  if (layout.length === 0) throw new Error("A layout needs at least one card.");
  const [row] = await db.insert(recordLayouts).values({ entityType: entity, name: trimmed, layout, createdBy: actorId }).returning();
  return row as RecordLayoutRow;
}

export async function updateRecordLayout(
  db: AnyPgDb,
  id: string,
  input: { name?: string; layout?: LayoutEntry[] }
): Promise<void> {
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    if (!trimmed) throw new Error("Layout name is required.");
    set.name = trimmed;
  }
  if (input.layout !== undefined) {
    if (input.layout.length === 0) throw new Error("A layout needs at least one card.");
    set.layout = input.layout;
  }
  await db.update(recordLayouts).set(set).where(eq(recordLayouts.id, id));
}

/** Blocked while any role is assigned this layout — same "reassign first" pattern as
 *  lib/db/lead-sources.ts's deleteLeadSource, for the same reason: an admin should make an explicit
 *  choice about what a role falls back to, not have it silently drop to the hardcoded default. */
export async function deleteRecordLayout(db: AnyPgDb, id: string): Promise<void> {
  const [layout] = await db.select().from(recordLayouts).where(eq(recordLayouts.id, id)).limit(1);
  if (!layout) return;

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)` })
    .from(recordLayoutRoleAssignments)
    .where(eq(recordLayoutRoleAssignments.layoutId, id));
  const total = Number(count);
  if (total > 0) {
    throw new Error(`"${layout.name}" is still assigned to ${total} role${total === 1 ? "" : "s"} — reassign ${total === 1 ? "it" : "them"} first.`);
  }

  await db.delete(recordLayouts).where(eq(recordLayouts.id, id));
}

/** Every (role → layoutId) assignment currently set for an entity — used by the admin UI's
 *  role-assignment checkbox grid. Roles with no row here have no explicit assignment. */
export async function listRoleAssignments(db: AnyPgDb, entity: RecordLayoutEntity): Promise<{ role: Role; layoutId: string }[]> {
  try {
    const rows = await db.select().from(recordLayoutRoleAssignments).where(eq(recordLayoutRoleAssignments.entityType, entity));
    return rows.map((r: { role: string; layoutId: string }) => ({ role: r.role as Role, layoutId: r.layoutId }));
  } catch {
    return [];
  }
}

/** The layout content assigned as `role`'s default for `entity`, or null if unassigned (falls
 *  through to the hardcoded fallback — see lib/record-layout/resolve.ts). Degrades to null on any
 *  error (missing table, etc.) rather than throwing — this project's deploy story (hand-pasted SQL
 *  into Neon) makes "migration not yet applied" a normal, expected state to code against. */
export async function getRoleAssignedLayout(db: AnyPgDb, entity: RecordLayoutEntity, role: Role): Promise<LayoutEntry[] | null> {
  try {
    const [row] = await db
      .select({ layout: recordLayouts.layout })
      .from(recordLayoutRoleAssignments)
      .innerJoin(recordLayouts, eq(recordLayoutRoleAssignments.layoutId, recordLayouts.id))
      .where(and(eq(recordLayoutRoleAssignments.entityType, entity), eq(recordLayoutRoleAssignments.role, role)))
      .limit(1);
    return row?.layout && row.layout.length > 0 ? row.layout : null;
  } catch {
    return null;
  }
}

export async function assignRoleLayout(db: AnyPgDb, entity: RecordLayoutEntity, role: Role, layoutId: string): Promise<void> {
  await db
    .insert(recordLayoutRoleAssignments)
    .values({ entityType: entity, role, layoutId })
    .onConflictDoUpdate({ target: [recordLayoutRoleAssignments.entityType, recordLayoutRoleAssignments.role], set: { layoutId } });
}

export async function unassignRoleLayout(db: AnyPgDb, entity: RecordLayoutEntity, role: Role): Promise<void> {
  await db.delete(recordLayoutRoleAssignments).where(and(eq(recordLayoutRoleAssignments.entityType, entity), eq(recordLayoutRoleAssignments.role, role)));
}

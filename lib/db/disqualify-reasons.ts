/* Admin CRUD + systemKey lookups for disqualify_reasons (M146). Mirrors lib/db/lead-statuses.ts's
   own role/CRUD split: a reason's `category`/`reason` text can be freely renamed from Admin →
   Pipeline, but the two rows real code depends on are looked up by a stable `systemKey` instead of
   their literal text, so renaming never silently breaks DemoOutcomeControl's "which competitor?"
   prompt or the archived-campaign auto-disqualify path. */
import { eq, ne, and, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { disqualifyReasons, leads } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export const DISQUALIFY_SYSTEM_KEYS = ["competitor", "archived_cadence"] as const;
export type DisqualifySystemKey = (typeof DISQUALIFY_SYSTEM_KEYS)[number];

const SYSTEM_KEY_PURPOSE: Record<DisqualifySystemKey, string> = {
  competitor: 'the "which competitor?" prompt on the Lead Progression card',
  archived_cadence: "auto-disqualify when a connected campaign is archived",
};

/** Shared shape both DemoOutcomeControl.tsx and WorkflowRulesAdmin.tsx render their Category →
 *  Reason pickers from — a type-only import (erased at compile time), so importing it doesn't
 *  pull this server module's DB code into either "use client" component. */
export type DisqualifyReasonOption = { category: string; reason: string; systemKey: string | null };

export async function listDisqualifyReasons(db: AnyPgDb) {
  return db.select().from(disqualifyReasons).orderBy(disqualifyReasons.position);
}

/** Find the row driving a specific piece of code — never by literal category/reason text. */
export async function getReasonByKey(db: AnyPgDb, key: DisqualifySystemKey) {
  const [row] = await db.select().from(disqualifyReasons).where(eq(disqualifyReasons.systemKey, key)).limit(1);
  return row ?? null;
}

/** Server-side source of truth for a category+reason pair — replaces the old hardcoded-array
 *  membership check (lib/leads/demo-outcome.ts's original isValidDisqualifyReason). Async now:
 *  both call sites (setDemoOutcome, workflow-rules.ts's disqualify action) already have `db` in
 *  scope. */
export async function isValidDisqualifyReason(db: AnyPgDb, category: string, reason: string): Promise<boolean> {
  const [row] = await db
    .select({ id: disqualifyReasons.id })
    .from(disqualifyReasons)
    .where(and(eq(disqualifyReasons.category, category), eq(disqualifyReasons.reason, reason)))
    .limit(1);
  return Boolean(row);
}

export type NewDisqualifyReasonInput = { category: string; reason: string };

export async function createDisqualifyReason(db: AnyPgDb, input: NewDisqualifyReasonInput) {
  const category = input.category.trim();
  const reason = input.reason.trim();
  if (!category) throw new Error("Category is required.");
  if (!reason) throw new Error("Reason is required.");
  const [existing] = await db
    .select()
    .from(disqualifyReasons)
    .where(and(eq(disqualifyReasons.category, category), eq(disqualifyReasons.reason, reason)))
    .limit(1);
  if (existing) throw new Error(`"${reason}" already exists under "${category}".`);

  const [maxRow] = await db.select({ max: sql<number>`coalesce(max(${disqualifyReasons.position}), -1)` }).from(disqualifyReasons);
  const position = Number(maxRow?.max ?? -1) + 1;
  const [created] = await db.insert(disqualifyReasons).values({ category, reason, position }).returning();
  return created;
}

export type UpdateDisqualifyReasonInput = { category?: string; reason?: string };

/** Renames a single row — deliberately unrestricted, including for the 2 system-key rows (same
 *  role/label split leadStatuses already has: renaming doesn't touch the key, so code keeps
 *  finding it via getReasonByKey). */
export async function updateDisqualifyReason(db: AnyPgDb, id: string, input: UpdateDisqualifyReasonInput) {
  const [current] = await db.select().from(disqualifyReasons).where(eq(disqualifyReasons.id, id)).limit(1);
  if (!current) throw new Error("Reason not found.");
  const category = input.category !== undefined ? input.category.trim() : current.category;
  const reason = input.reason !== undefined ? input.reason.trim() : current.reason;
  if (!category) throw new Error("Category is required.");
  if (!reason) throw new Error("Reason is required.");
  if (input.category === undefined && input.reason === undefined) return current;

  const [dupe] = await db
    .select()
    .from(disqualifyReasons)
    .where(and(eq(disqualifyReasons.category, category), eq(disqualifyReasons.reason, reason), ne(disqualifyReasons.id, id)))
    .limit(1);
  if (dupe) throw new Error(`"${reason}" already exists under "${category}".`);

  const [updated] = await db.update(disqualifyReasons).set({ category, reason }).where(eq(disqualifyReasons.id, id)).returning();
  return updated;
}

/** Batch-renames every row sharing `oldCategory` to `newCategory` — the admin UI groups reasons by
 *  category and edits the group header, but each row stores its own `category` text (no separate
 *  categories table), so a "rename the category" action is really "rename it on every row that has
 *  it" done in one call instead of one-row-at-a-time. */
export async function renameDisqualifyCategory(db: AnyPgDb, oldCategory: string, newCategory: string) {
  const next = newCategory.trim();
  if (!next) throw new Error("Category is required.");
  if (next === oldCategory) return;
  await db.update(disqualifyReasons).set({ category: next }).where(eq(disqualifyReasons.category, oldCategory));
}

/** Blocked in exactly two cases, same reasoning as deleteLeadStatus: (1) the row holds a system
 *  key — deleting it would strand the code path that looks it up; (2) at least one lead still
 *  carries this exact category+reason. Neither check applies to a plain admin-added reason with
 *  zero leads on it. */
export async function deleteDisqualifyReason(db: AnyPgDb, id: string): Promise<void> {
  const [row] = await db.select().from(disqualifyReasons).where(eq(disqualifyReasons.id, id)).limit(1);
  if (!row) return;

  if (row.systemKey) {
    const purpose = SYSTEM_KEY_PURPOSE[row.systemKey as DisqualifySystemKey] ?? row.systemKey;
    throw new Error(`"${row.reason}" can't be deleted — it drives ${purpose}. Rename it instead.`);
  }

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)` })
    .from(leads)
    .where(and(eq(leads.disqualifyCategory, row.category), eq(leads.disqualifyReason, row.reason)));
  if (Number(count) > 0) {
    const n = Number(count);
    throw new Error(`"${row.reason}" is still used by ${n} lead${n === 1 ? "" : "s"} — reassign ${n === 1 ? "it" : "them"} first.`);
  }

  await db.delete(disqualifyReasons).where(eq(disqualifyReasons.id, id));
}

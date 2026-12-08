/* Saved/filtered views (M158, Admin → Layout's sibling for list pages) — named filter+column
   combos on the Leads/Accounts/Contacts/Opportunities list tables. Mirrors record-layouts.ts's
   shape (named rows scoped by entityType, createdBy) but with no role-assignment join table: a
   view's ownership (private vs shared) is just the `shared` column, and selection is per-user via
   a URL param (components/crm/SavedViewsBar.tsx), not a per-role default. Ownership/edit-delete
   gating lives in the caller (app/actions/saved-views.ts) — same split as list-column-prefs.ts,
   this file is pure CRUD. */
import { eq, and, or } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { savedViews } from "./schema";
import { sanitizeConditionGroup, type ConditionGroup } from "../logic/condition-tree";
import { OPPORTUNITY_LIST_CANDIDATES, LEAD_LIST_CANDIDATES, ACCOUNT_LIST_CANDIDATES, CONTACT_LIST_CANDIDATES } from "../logic/record-facts";
import { listFieldDefs } from "./custom-fields";
import type { RecordLayoutEntity } from "@/lib/record-layout/types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type SavedViewRow = {
  id: string;
  entityType: RecordLayoutEntity;
  name: string;
  conditions: ConditionGroup | null;
  columns: string[];
  shared: boolean;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function listCandidatesFor(entity: RecordLayoutEntity) {
  switch (entity) {
    case "lead":
      return LEAD_LIST_CANDIDATES;
    case "opportunity":
      return OPPORTUNITY_LIST_CANDIDATES;
    case "account":
      return ACCOUNT_LIST_CANDIDATES;
    case "contact":
      return CONTACT_LIST_CANDIDATES;
  }
}

/** Server-side source of truth for a view's `conditions` — never trusts the builder UI's JSON
 *  blindly, same relationship lib/db/workflow-rules.ts's sanitizeConditions has to its own
 *  conditions column. Valid fields are this entity's LIST_CANDIDATES (narrower than the typed
 *  candidates workflow/validation rules use — see record-facts.ts's own comment on why) plus any
 *  real custom field def. */
async function sanitizeSavedViewConditions(db: AnyPgDb, entity: RecordLayoutEntity, raw: unknown): Promise<ConditionGroup | null> {
  if (!raw) return null;
  const typedKeys = listCandidatesFor(entity).map((c) => c.key);
  const defs = await listFieldDefs(db, entity);
  const validKeys = new Set([...typedKeys, ...defs.map((d) => d.key)]);
  return sanitizeConditionGroup(raw, (field) => validKeys.has(field));
}

/** This user's own views for `entity`, plus every view shared org-wide — degrades to [] on any
 *  error (missing table, etc.), same "migration not yet applied is a normal state" tolerance as
 *  listRecordLayouts (this project hand-pastes migration SQL into Neon rather than auto-running it). */
export async function listSavedViews(db: AnyPgDb, entity: RecordLayoutEntity, userId: string | null): Promise<SavedViewRow[]> {
  try {
    const scope = userId ? or(eq(savedViews.shared, true), eq(savedViews.createdBy, userId)) : eq(savedViews.shared, true);
    const rows = await db
      .select()
      .from(savedViews)
      .where(and(eq(savedViews.entityType, entity), scope))
      .orderBy(savedViews.createdAt);
    return rows as SavedViewRow[];
  } catch {
    return [];
  }
}

export async function createSavedView(
  db: AnyPgDb,
  entity: RecordLayoutEntity,
  input: { name: string; conditions: unknown; columns: string[]; shared: boolean },
  actorId: string | null
): Promise<SavedViewRow> {
  const name = input.name.trim();
  if (!name) throw new Error("View name is required.");
  const conditions = await sanitizeSavedViewConditions(db, entity, input.conditions);
  const [row] = await db
    .insert(savedViews)
    .values({ entityType: entity, name, conditions, columns: input.columns, shared: input.shared, createdBy: actorId })
    .returning();
  return row as SavedViewRow;
}

export async function updateSavedView(
  db: AnyPgDb,
  id: string,
  entity: RecordLayoutEntity,
  input: { name?: string; conditions?: unknown; columns?: string[]; shared?: boolean }
): Promise<void> {
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    if (!trimmed) throw new Error("View name is required.");
    set.name = trimmed;
  }
  if (input.conditions !== undefined) set.conditions = await sanitizeSavedViewConditions(db, entity, input.conditions);
  if (input.columns !== undefined) set.columns = input.columns;
  if (input.shared !== undefined) set.shared = input.shared;
  await db.update(savedViews).set(set).where(eq(savedViews.id, id));
}

export async function deleteSavedView(db: AnyPgDb, id: string): Promise<void> {
  await db.delete(savedViews).where(eq(savedViews.id, id));
}

/** For an ownership check before update/delete — null if the view doesn't exist. */
export async function getSavedViewOwner(db: AnyPgDb, id: string): Promise<{ createdBy: string | null } | null> {
  const [row] = await db.select({ createdBy: savedViews.createdBy }).from(savedViews).where(eq(savedViews.id, id)).limit(1);
  return row ?? null;
}

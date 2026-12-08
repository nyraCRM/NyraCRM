/* Admin-created custom bubbles (M149) — pure field-containers on a record detail page, distinct
   from the fixed system cards (Contact details, MEDDPICC, etc., which have real bespoke rendering
   logic — see lib/record-layout/types.ts's RECORD_LAYOUT_CARD_IDS). A bubble's field list isn't
   stored here; it's every customFieldDefs row whose `section` equals `"custom:" + bubble.id` — see
   lib/db/custom-fields.ts's `extraValidSections` parameter on validateFieldDefInput. */
import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { recordLayoutBubbles, customFieldDefs } from "./schema";
import type { RecordLayoutEntity } from "@/lib/record-layout/types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type RecordLayoutBubbleRow = {
  id: string;
  entityType: RecordLayoutEntity;
  title: string;
  createdAt: Date;
};

/** The canonical customFieldDefs.section value for this bubble's fields. */
export function bubbleSectionKey(bubbleId: string): string {
  return `custom:${bubbleId}`;
}

export async function listCustomBubbles(db: AnyPgDb, entity?: RecordLayoutEntity): Promise<RecordLayoutBubbleRow[]> {
  try {
    const rows = entity
      ? await db.select().from(recordLayoutBubbles).where(eq(recordLayoutBubbles.entityType, entity)).orderBy(recordLayoutBubbles.createdAt)
      : await db.select().from(recordLayoutBubbles).orderBy(recordLayoutBubbles.createdAt);
    return rows as RecordLayoutBubbleRow[];
  } catch {
    return [];
  }
}

export async function createCustomBubble(
  db: AnyPgDb,
  entity: RecordLayoutEntity,
  title: string,
  actorId: string | null
): Promise<RecordLayoutBubbleRow> {
  const trimmed = title.trim();
  if (!trimmed) throw new Error("Bubble name is required.");
  const [row] = await db.insert(recordLayoutBubbles).values({ entityType: entity, title: trimmed, createdBy: actorId }).returning();
  return row as RecordLayoutBubbleRow;
}

export async function renameCustomBubble(db: AnyPgDb, id: string, title: string): Promise<void> {
  const trimmed = title.trim();
  if (!trimmed) throw new Error("Bubble name is required.");
  await db.update(recordLayoutBubbles).set({ title: trimmed }).where(eq(recordLayoutBubbles.id, id));
}

/** Deletes the bubble and, in the same call, clears `section` on every field def that was pointed
 *  at it — otherwise those fields would go permanently invisible (not in the deleted bubble, and
 *  not in Additional Details either, since that filter only excludes *known* "custom:" prefixes,
 *  not ones pointing at a bubble that no longer exists). Clearing `section` makes them reappear in
 *  Additional Details immediately, the same graceful-degradation every other "unassign" in this
 *  system already has. */
export async function deleteCustomBubble(db: AnyPgDb, id: string): Promise<void> {
  const sectionKey = bubbleSectionKey(id);
  await db.update(customFieldDefs).set({ section: null }).where(eq(customFieldDefs.section, sectionKey));
  await db.delete(recordLayoutBubbles).where(eq(recordLayoutBubbles.id, id));
}

/* Shared "save this record's fields for one custom bubble" implementation (M149), used by all four
   entities' one-line action wrappers (app/o/leads/actions.ts's updateLeadBubbleFields, app/d/
   actions.ts's updateAccountBubbleFields/updateContactBubbleFields/updateOpportunityBubbleFields).
   Same shape as each entity's existing *AdditionalDetails action (listFieldDefs -> parseCustomFields
   -> runValidationRules -> updateXRecord -> logAudit), just parameterized by bubble ID instead of a
   fixed exclude-list, and by an already-existing per-entity "begin" gate (beginLeadEdit /
   beginBubbleEdit+gate) instead of duplicating the owner/lock checks here. */
import type { PgDatabase } from "drizzle-orm/pg-core";
import { listFieldDefs, parseCustomFields } from "@/lib/db/custom-fields";
import { bubbleSectionKey } from "@/lib/db/record-layout-bubbles";
import { runValidationRules } from "@/lib/db/validation-rules";
import { logAudit } from "@/lib/audit";
import type { Role } from "@/lib/auth/constants";
import type { RecordLayoutEntity } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

type Result = { ok: true; message?: string } | { ok: false; error: string };
type BeginResult = { ok: true; u: { id: string; role: Role } } | { ok: false; error: string };

export async function saveBubbleFields(
  db: AnyPgDb,
  entity: RecordLayoutEntity,
  id: string,
  bubbleId: string,
  fd: FormData,
  begin: (id: string) => Promise<BeginResult>,
  updateFn: (db: AnyPgDb, id: string, input: { customFields: Record<string, unknown> }) => Promise<void>
): Promise<Result> {
  const beginResult = await begin(id);
  if (!beginResult.ok) return beginResult;
  const { u } = beginResult;
  try {
    const sectionKey = bubbleSectionKey(bubbleId);
    const defs = (await listFieldDefs(db, entity)).filter((d) => d.section === sectionKey);
    const cf = parseCustomFields(fd, defs, entity, u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, entity, id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateFn(db, id, { customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: `${entity}.updated`, entityType: entity, entityId: id, summary: `Updated a custom bubble's fields` });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to save." };
  }
}

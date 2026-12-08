/* Pure planning logic for the HubSpot field-def bulk import (M79) — kept separate from the route
   (app/api/admin/import-hubspot-fields) so db-selftest can exercise it directly against PGlite,
   same pattern as findQualifyingCalls (app/api/admin/backfill-lemlist-call-completion/route.ts).

   The "no duplicates" contract lives here: every DEF_SPEC (lib/hubspot/field-map.ts) is diffed
   against the LIVE custom_field_defs table, not assumed from the static map, so a second run (or
   a run against a DB that already has some of these fields from elsewhere) is provably idempotent
   — see planFieldImport's three buckets below. */
import type { CustomFieldDef, CustomFieldEntityType } from "../db/schema";
import type { DefSpec } from "./field-map";
import type { NewFieldDefInput } from "../db/custom-fields";

export type PlanCreate = { key: string; label: string; fieldType: string; options: string[] | null; entityTypes: CustomFieldEntityType[] };
export type PlanExtend = { key: string; addEntityTypes: CustomFieldEntityType[] };
export type PlanSkip = { key: string; reason: string };

export type ImportPlan = {
  toCreate: PlanCreate[];
  toExtend: PlanExtend[];
  toSkip: PlanSkip[];
};

/** Diffs the desired DEF_SPECS against live defs. Never mutates anything — callers execute the
 *  plan (route.ts's POST). A spec whose key already exists with a DIFFERENT fieldType is always
 *  toSkip'd with a loud reason, never silently created-again or extended — that's the guard
 *  against, e.g., a future "product_type" HubSpot property colliding with the unrelated Lead
 *  demo-product-type select that already owns that key. */
export function planFieldImport(specs: DefSpec[], existingDefs: Pick<CustomFieldDef, "key" | "fieldType" | "entityTypes">[]): ImportPlan {
  const existingByKey = new Map(existingDefs.map((d) => [d.key, d]));
  const toCreate: PlanCreate[] = [];
  const toExtend: PlanExtend[] = [];
  const toSkip: PlanSkip[] = [];

  for (const spec of specs) {
    const existing = existingByKey.get(spec.key);
    const options = spec.options ? spec.options.map((o) => o.label) : null;

    if (!existing) {
      toCreate.push({ key: spec.key, label: spec.label, fieldType: spec.fieldType, options, entityTypes: spec.entityTypes });
      continue;
    }

    if (existing.fieldType !== spec.fieldType) {
      toSkip.push({
        key: spec.key,
        reason: `A field with key "${spec.key}" already exists with a different type (existing: ${existing.fieldType}, HubSpot import wants: ${spec.fieldType}) — not touched.`,
      });
      continue;
    }

    const existingTypes = new Set(existing.entityTypes as string[]);
    const missing = spec.entityTypes.filter((t) => !existingTypes.has(t));
    if (missing.length === 0) {
      toSkip.push({ key: spec.key, reason: "Already covers the requested objects — nothing to do." });
      continue;
    }

    toExtend.push({ key: spec.key, addEntityTypes: missing });
  }

  return { toCreate, toExtend, toSkip };
}

/** Reconstructs the full NewFieldDefInput needed to extend an existing def's entityTypes via
 *  updateFieldDef — which validates a COMPLETE input, not a partial patch. Carrying over
 *  label/fieldType/options/required faithfully (and unpacking `validation` jsonb back into
 *  maxLength/min/max) is what keeps this from silently wiping them; only entityTypes changes. */
export function buildExtendedInput(existing: CustomFieldDef, addEntityTypes: CustomFieldEntityType[]): NewFieldDefInput {
  const validation = (existing.validation as { maxLength?: number; min?: number; max?: number } | null) ?? null;
  return {
    label: existing.label,
    fieldType: existing.fieldType,
    entityTypes: [...new Set([...(existing.entityTypes as string[]), ...addEntityTypes])],
    options: (existing.options as string[] | null) ?? undefined,
    required: existing.required,
    maxLength: validation?.maxLength,
    min: validation?.min,
    max: validation?.max,
  };
}

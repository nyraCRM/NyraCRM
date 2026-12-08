/* Admin-defined custom fields (admin console → Fields tab). A field def is created once and can
   apply to any subset of lead/account/contact/opportunity/product/document (M79 added the last
   two); its values are independent per record, stored in that record's own `customFields` JSONB
   column keyed by the def's `key`. */
import { sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { customFieldDefs, leads, contacts, accounts, opportunities, products, commercialDocuments, CUSTOM_FIELD_ENTITY_TYPES, type CustomFieldEntityType, type CustomFieldDef } from "./schema";
import { normalizePhone } from "../leads/phone";
import { atLeast } from "../auth/rbac";
import { ROLES, type Role } from "../auth/constants";
import type { RecordLayoutEntity } from "../record-layout/types";
import {
  normalizeDynamicLogic,
  sanitizeConditionGroup,
  evaluateConditionTree,
  collectConditionTreeFields,
  type ConditionGroup,
  type LegacyDynamicLogic,
} from "../logic/condition-tree";

/** Custom-field keys normalized to E.164 on write, wherever they appear (Lead's own "phone"/
 *  "mobile" defs are RESERVED_FIELD_KEYS and never reach this generic path — this is for every
 *  other entity, e.g. Contact's "phone" field, which has no dedicated typed column of its own). */
const PHONE_FIELD_KEYS = new Set(["phone", "mobile"]);

/** Deliberately simple — a format sanity check, not full RFC 5322 validation (which permits
 *  addresses no `<input type="email">` in the wild would ever produce). */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/; // "HH:MM", 24-hour — matches <input type="time">'s value format

/** Keys that always have a dedicated typed UI element on the record page instead of showing up
 *  in the generic custom-fields list — excluded there so they don't appear twice, and reused by
 *  CustomFieldsCard's `excludeKeys` so the "unassigned extra field" fallback doesn't re-surface
 *  them either. These do all have real custom_field_defs rows (migration 0008); the exclusion is
 *  purely about not double-showing them on the page, not about definition.
 *
 *  NOTE: `demo_date`/`product_type` (M44) are NOT in this set even though they now also surface
 *  on the Lead detail page's "Demo" tile — that tile is a read-only glance, not a second editable
 *  control, so there's no drift risk the way there is for phone/linkedin. They stay editable via
 *  the normal generic custom-fields form (EditLead) and keep showing in Additional Details too. */
export const RESERVED_FIELD_KEYS: Record<CustomFieldEntityType, Set<string>> = {
  lead: new Set(["linkedin", "mobile", "phone"]),
  account: new Set(["sector", "hq", "fit_score", "linkedin_company_page"]),
  // last_name duplicates Contact's own typed `lastName` column (the M79 HubSpot import extended
  // the lead-scoped `last_name` custom field to also apply to "contact", not realizing Contact
  // already had one) — fully reserved since the typed column already covers it, no edit path
  // needed. phone/linkedin have no typed column of their own; reserved the same way Account's
  // sector/hq/linkedin_company_page are — read-only on Contact details, edited only via the
  // Enrich modal (components/deals/EnrichContact.tsx, which is passed the full unfiltered
  // fieldDefs on purpose).
  contact: new Set(["last_name", "phone", "linkedin"]),
  opportunity: new Set(),
  // Product/Document (M79): no typed-column duplicates exist yet — every custom field on
  // these two shows up in the generic list, nothing to exclude.
  product: new Set(),
  document: new Set(),
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export const FIELD_TYPES = [
  "text",
  "number",
  "checkbox",
  "select",
  "date",
  "url",
  "textarea",
  "multiselect",
  "currency",
  "percent",
  "phone",
  "email",
  "datetime",
  "time",
  "lookup",
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** Field-level permission (M128) — the one shared check for both the client-visible hide (each
 *  detail page's fieldDefs chokepoint, and CustomFieldsCard's read-only render) and the server-
 *  side enforcement inside parseCustomFields. `minRole` null/undefined = every role can see it,
 *  the default for every field defined before this existed. */
export function canSeeField(role: Role, def: Pick<CustomFieldDef, "minRole">): boolean {
  if (!def.minRole) return true;
  return atLeast(role, def.minRole as Role);
}

/** Coerces a plain string (an admin-typed value, not a live form submission) into the JSON shape
 *  a field of `fieldType` actually stores — the same per-type conventions parseCustomFields uses
 *  for real form data, scaled down for a caller that only has one static string to work with
 *  (M132's workflow "update field" action; see lib/db/workflow-rules.ts). No validation errors —
 *  a bad number just becomes `null`, matching the "don't block the whole save over one bad value"
 *  tolerance the rest of this file already has. */
export function coerceFieldValueForType(fieldType: string, raw: string): unknown {
  const str = raw.trim();
  if (fieldType === "checkbox") return str.toLowerCase() === "true";
  if (fieldType === "number" || fieldType === "currency" || fieldType === "percent") {
    const n = Number(str);
    return Number.isFinite(n) ? n : null;
  }
  if (fieldType === "multiselect") return str ? [str] : [];
  if (fieldType === "phone") return normalizePhone(str) ?? str;
  return str;
}

/** Every card/bubble a custom field can be placed into, besides the implicit "Additional details"
 *  catch-all every object has (represented by `section: null` — not listed here). One entry per
 *  detail-page card that already exists and mixes typed columns with custom fields (see
 *  components/crm/EditableCard.tsx). A future object with no such cards yet just gets an empty
 *  array here — its fields have nowhere to go but Additional details until someone adds one,
 *  which is exactly the graceful default a brand-new object type needs. Values are canonical,
 *  object-qualified slugs (not bare labels) specifically so "Contact details" on Lead and
 *  "Contact details" on Contact can never collide — see validateFieldDefInput's single-entityType
 *  restriction below for why that collision risk exists in the first place. */
export type SectionOption = { value: string; label: string };
export const SECTIONS_BY_ENTITY: Record<CustomFieldEntityType, SectionOption[]> = {
  lead: [
    { value: "lead.contact_details", label: "Contact details" },
    { value: "lead.progression", label: "Lead Progression" },
    { value: "lead.activity", label: "Activity" },
    { value: "lead.research_agents", label: "Research agents" },
    { value: "lead.timeline", label: "Timeline" },
  ],
  account: [
    { value: "account.details", label: "Details" },
    { value: "account.activity", label: "Activity" },
    { value: "account.contacts", label: "Contacts" },
    { value: "account.opportunities", label: "Opportunities" },
    { value: "account.timeline", label: "Timeline" },
  ],
  contact: [
    { value: "contact.contact_details", label: "Contact details" },
    { value: "contact.activity", label: "Activity" },
    { value: "contact.opportunities", label: "Opportunities" },
    { value: "contact.timeline", label: "Timeline" },
  ],
  opportunity: [
    { value: "opportunity.meddpicc", label: "MEDDPICC" },
    { value: "opportunity.overview", label: "Overview" },
    { value: "opportunity.commercial", label: "Commercial" },
    { value: "opportunity.attachments", label: "Attachments" },
    { value: "opportunity.activity", label: "Activity" },
    { value: "opportunity.timeline", label: "Timeline" },
  ],
  product: [],
  document: [],
};

export type NewFieldDefInput = {
  label: string;
  fieldType: string;
  entityTypes: string[];
  options?: string[] | null; // required for "select"/"multiselect"
  required?: boolean;
  maxLength?: number | null; // "text"/"textarea" only
  min?: number | null; // "number"/"currency"/"percent" only
  max?: number | null; // "number"/"currency"/"percent" only
  decimalPlaces?: number | null; // "percent" only — display rounding
  lookupEntityType?: string | null; // "lookup" only — which object type this field links to
  /** "select"/"multiselect" only (M157 Phase 7) — a controlling sibling field's submitted value
   *  filters which of this field's own options are offered/valid. Same single-entityType
   *  restriction as `section`/`dynamicLogic` below, for the same reason. */
  dependsOn?: { controllingKey: string; valueMap: Record<string, string[]> } | null;
  /** Use this exact key instead of slugifying the label — for promoting a "discovered" field
   *  (see listDiscoveredFields below), where records already have real data sitting under this
   *  exact raw key (e.g. lemlist's own "companySize"). Slugifying the label the admin picks
   *  ("Company Size" → "company_size") would mint a new, empty field instead of covering the
   *  data that's already there. */
  presetKey?: string;
  /** One of SECTIONS_BY_ENTITY's slugs, or omitted/null for "Additional details". Honored as long
   *  as at least one of `entityTypes` actually has this section — silently dropped to null
   *  otherwise (validateFieldDefInput). A field shared across multiple objects still only gets
   *  one section string, so it's placed on whichever object that section belongs to and falls
   *  back to Additional details on every other object it's also used on. */
  section?: string | null;
  /** Order within its section. Omitted on create = appended to the end of that section; omitted
   *  on update = ordering left untouched (matches this app's existing "an edit never reorders"
   *  behavior unless a position is explicitly given). */
  position?: number | null;
  /** Dynamic Logic — this field only shows/is-required while a condition over sibling field defs
   *  (same entity) holds. M131: either the legacy single {controllingKey, equals} pair or a full
   *  ConditionGroup (multiple rules, AND/OR) — see lib/logic/condition-tree.ts. Same single-
   *  entityType restriction as `section` (validateFieldDefInput), for the same reason. */
  dynamicLogic?: LegacyDynamicLogic | ConditionGroup | null;
  /** M128 — minimum Role (see lib/auth/rbac.ts) that may view/edit this field. Omitted/null =
   *  everyone. */
  minRole?: string | null;
};

function slugify(label: string): string {
  return (
    label
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "field"
  );
}

/** List field defs, optionally scoped to ones that apply to a given object. Ordered for stable
 *  form layout. Called on every Lead/Account/Contact/Opportunity create form and detail page, so
 *  this degrades to [] instead of throwing if `custom_field_defs` doesn't exist yet (migration
 *  0006 not applied) — same pattern as listAuditLog() for a missing audit_logs table. */
export async function listFieldDefs(db: AnyPgDb, entityType?: CustomFieldEntityType): Promise<CustomFieldDef[]> {
  try {
    const rows = entityType
      ? await db
          .select()
          .from(customFieldDefs)
          .where(sql`${customFieldDefs.entityTypes} @> ARRAY[${entityType}]::text[]`)
      : await db.select().from(customFieldDefs);
    return [...rows].sort(
      (a, b) =>
        (a.section ?? "").localeCompare(b.section ?? "") ||
        a.position - b.position ||
        a.label.localeCompare(b.label)
    );
  } catch (e) {
    // A query failure here (e.g. a column this schema expects but a pending migration hasn't
    // added yet) used to vanish silently into "zero custom fields" for every caller — every
    // detail page, Additional Details, Lead Progression, all of it, at once, with no error
    // anywhere. Logged now so a gap like that shows up in server logs instead of looking like
    // missing data.
    console.error("listFieldDefs query failed:", e);
    return [];
  }
}

/** Shared validation for create + update — everything except the key (immutable once assigned,
 *  since it's what stored values are keyed by; renaming it would orphan existing data). Exported
 *  (M79) so the HubSpot bulk-import route (lib/hubspot/import-plan.ts) can pre-validate every
 *  spec before a bulk insert, instead of round-tripping createFieldDef per row. */
export function validateFieldDefInput(input: NewFieldDefInput) {
  const label = input.label.trim();
  if (!label) throw new Error("Field label is required.");
  if (!(FIELD_TYPES as readonly string[]).includes(input.fieldType)) {
    throw new Error("Unknown field type.");
  }
  const entityTypes = input.entityTypes.filter((t): t is CustomFieldEntityType =>
    (CUSTOM_FIELD_ENTITY_TYPES as readonly string[]).includes(t)
  );
  if (entityTypes.length === 0) throw new Error("Pick at least one object for this field.");
  const isChoiceType = input.fieldType === "select" || input.fieldType === "multiselect";
  if (isChoiceType && (!input.options || input.options.filter((o) => o.trim()).length === 0)) {
    throw new Error("Dropdown fields need at least one option.");
  }

  const validation: Record<string, number> = {};
  if ((input.fieldType === "text" || input.fieldType === "textarea") && input.maxLength) validation.maxLength = input.maxLength;
  if (input.fieldType === "number" || input.fieldType === "currency" || input.fieldType === "percent") {
    if (input.min != null) validation.min = input.min;
    if (input.max != null) validation.max = input.max;
  }
  if (input.fieldType === "percent" && input.decimalPlaces != null) validation.decimalPlaces = input.decimalPlaces;

  const VALID_LOOKUP_ENTITIES = new Set(["lead", "account", "contact", "opportunity"]);
  if (input.fieldType === "lookup" && !VALID_LOOKUP_ENTITIES.has(input.lookupEntityType ?? "")) {
    throw new Error("Lookup fields need a target object.");
  }
  const lookupConfig =
    input.fieldType === "lookup" && VALID_LOOKUP_ENTITIES.has(input.lookupEntityType ?? "")
      ? { entityType: input.lookupEntityType as RecordLayoutEntity }
      : null;

  // A section string is entity-namespaced ("lead.contact_details" only means anything on Lead),
  // but it's still just one placement choice — honored as long as it's valid for AT LEAST ONE of
  // this field's objects. On every other object the field is also used on, that section string
  // won't match any of that object's own sections, so it falls back to Additional details there
  // automatically (every entity's own field filters already key off `section` alone, not
  // `entityTypes` — see e.g. app/d/opportunities/[id]/page.tsx's activityFieldDefs). No downstream
  // change needed beyond this check.
  const section =
    input.section &&
    entityTypes.some((et) => SECTIONS_BY_ENTITY[et].some((s) => s.value === input.section))
      ? input.section
      : null;

  // Still the old single-entityType restriction, deliberately NOT relaxed alongside `section`
  // above (M154 follow-up) — a condition's controlling field must be a real sibling field on the
  // SAME object, and a shared field's siblings can differ per object it's used on, so "does this
  // rule still make sense" isn't just a section-string lookup the way card placement is. Left as
  // its own, narrower problem. Also: a rule can't reference the field itself as its own
  // controlling field (the admin UI never offers that, but this is the server-side backstop).
  // M131: sanitizeDynamicLogic handles both the legacy single-condition shape and a full
  // multi-rule ConditionGroup.
  const dynamicLogic =
    entityTypes.length === 1 ? sanitizeDynamicLogic(input.dynamicLogic, presetKeyForSelfCheck(input)) : null;

  // Same single-entityType restriction as dynamicLogic above, same reason — a shared field's
  // siblings differ per object it's used on, so "is this still a valid controlling field" isn't
  // just a lookup the way section placement is.
  const dependsOn =
    entityTypes.length === 1 && (input.fieldType === "select" || input.fieldType === "multiselect")
      ? sanitizeDependsOn(input.dependsOn, presetKeyForSelfCheck(input))
      : null;

  const minRole = input.minRole && (ROLES as readonly string[]).includes(input.minRole) ? (input.minRole as Role) : null;

  return {
    label,
    fieldType: input.fieldType,
    entityTypes,
    options: isChoiceType ? input.options!.map((o) => o.trim()).filter(Boolean) : null,
    validation: Object.keys(validation).length ? validation : null,
    lookupConfig,
    dependsOn,
    required: Boolean(input.required),
    section,
    dynamicLogic,
    minRole,
  };
}

/** Server-side source of truth for a field def's `dependsOn` (M157 Phase 7) — same trust level as
 *  sanitizeDynamicLogic below: this function has no DB access to confirm `controllingKey` names a
 *  real sibling field, so it only enforces what's structurally checkable (non-empty, not a
 *  self-reference, a plain string→string[] map). An invalid/tampered blob just becomes "no
 *  dependency", not a rejected save, same tolerance every other lenient parse in this file has. */
function sanitizeDependsOn(
  dependsOn: { controllingKey: string; valueMap: Record<string, string[]> } | null | undefined,
  selfKey: string | undefined
): { controllingKey: string; valueMap: Record<string, string[]> } | null {
  if (!dependsOn) return null;
  const controllingKey = dependsOn.controllingKey?.trim();
  if (!controllingKey || controllingKey === selfKey) return null;
  if (typeof dependsOn.valueMap !== "object" || dependsOn.valueMap == null) return null;
  const valueMap: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(dependsOn.valueMap)) {
    if (Array.isArray(v)) valueMap[k] = v.filter((o): o is string => typeof o === "string");
  }
  return { controllingKey, valueMap };
}

/** A field can't be its own controlling field. `presetKey` is the only way validateFieldDefInput
 *  ever sees the def's own key ahead of insert (a plain label-derived create doesn't know its key
 *  yet, and an update's key is immutable/never re-submitted) — covers the one self-reference case
 *  reachable here; the admin UI itself never offers a field as its own controller regardless. */
function presetKeyForSelfCheck(input: NewFieldDefInput): string | undefined {
  return input.presetKey;
}

/** Server-side source of truth for a field def's Dynamic Logic (M131) — never trusts the admin
 *  UI's JSON blindly. Accepts either the legacy {controllingKey, equals} pair or a full
 *  ConditionGroup; a tree is flattened to its top-level rules only (nested subgroups are dropped —
 *  ConditionTreeEditor never emits them, and the evaluator's own nesting support isn't exposed to
 *  any UI yet). Each rule needs a non-empty, non-self-referencing `field`, a recognized operator,
 *  and — unless the operator is one of NO_VALUE_OPERATORS — a non-empty value (a non-empty string
 *  array for `one_of`, a non-empty trimmed string otherwise). Rules that fail any check are
 *  dropped rather than rejecting the whole save, same tolerance the old single-condition version
 *  had (an incomplete condition in the admin form just doesn't apply, it doesn't block Save). An
 *  empty result normalizes to null, same as "no Dynamic Logic at all". */
function sanitizeDynamicLogic(
  dl: LegacyDynamicLogic | ConditionGroup | null | undefined,
  selfKey: string | undefined
): ConditionGroup | null {
  const group = normalizeDynamicLogic(dl ?? null);
  if (!group) return null;
  return sanitizeConditionGroup(group, (field) => field !== selfKey);
}

export async function createFieldDef(
  db: AnyPgDb,
  input: NewFieldDefInput,
  actorId: string | null
): Promise<CustomFieldDef> {
  const values = validateFieldDefInput(input);

  const existing = await db.select({ key: customFieldDefs.key }).from(customFieldDefs);
  const taken = new Set(existing.map((r: { key: string }) => r.key));

  let key: string;
  if (input.presetKey) {
    if (taken.has(input.presetKey)) throw new Error(`A field with key "${input.presetKey}" already exists.`);
    key = input.presetKey;
  } else {
    const base = slugify(values.label);
    key = base;
    let n = 2;
    while (taken.has(key)) key = `${base}_${n++}`;
  }

  const countQuery = values.section
    ? db.select({ count: sql<number>`count(*)::int` }).from(customFieldDefs).where(sql`${customFieldDefs.section} = ${values.section}`)
    : db.select({ count: sql<number>`count(*)::int` }).from(customFieldDefs);
  const [{ count }] = await countQuery;
  const position = input.position ?? count;

  const [row] = await db
    .insert(customFieldDefs)
    .values({ ...values, key, position, createdBy: actorId })
    .returning();
  return row;
}

/** Updates everything about a field def except its key — label, type, validation, required, and
 *  which objects it applies to. Existing stored values keep working (same key), even if the type
 *  changes; a value stored under the old type just won't validate against the new rules until
 *  it's next edited through a form. */
export async function updateFieldDef(
  db: AnyPgDb,
  id: string,
  input: NewFieldDefInput
): Promise<CustomFieldDef> {
  const values = validateFieldDefInput(input);
  const setValues: typeof values & { position?: number } = { ...values };
  if (input.position != null) setValues.position = input.position;
  const [row] = await db
    .update(customFieldDefs)
    .set(setValues)
    .where(sql`${customFieldDefs.id} = ${id}`)
    .returning();
  if (!row) throw new Error("Field not found.");
  return row;
}

export async function deleteFieldDef(db: AnyPgDb, id: string): Promise<void> {
  await db.delete(customFieldDefs).where(sql`${customFieldDefs.id} = ${id}`);
}

/** Map field defs to the generic {name,label,type,...} shape NewRecord's FieldCfg expects, for
 *  appending to a Deals create/edit form's field list. Field names are `cf_<key>`, read
 *  server-side by parseCustomFields — keep the two in sync. Pass `values` (a record's current
 *  customFields, keyed by def `key`) to pre-fill for an edit form; omit for a create form. */
const KNOWN_FIELD_CFG_TYPES = new Set([
  "checkbox",
  "date",
  "select",
  "number",
  "url",
  "textarea",
  "multiselect",
  "currency",
  "percent",
  "phone",
  "email",
  "datetime",
  "time",
  "lookup",
]);

export function toFieldCfgs(defs: CustomFieldDef[], values?: Record<string, unknown> | null) {
  return defs.map((d) => {
    const raw = values?.[d.key];
    return {
      name: `cf_${d.key}`,
      label: d.label,
      // FieldInput.tsx (NewRecord's generic renderer, used for Account/Contact/Opportunity
      // create) has no live-value tracking to evaluate Dynamic Logic against, unlike
      // CustomFieldInputs.tsx — so a conditionally-required field would otherwise render as
      // HTML-required even when its condition doesn't hold there, blocking submission for no
      // visible reason. Soften to optional in that surface; parseCustomFields still enforces the
      // real requirement server-side once the condition is known from the submitted form.
      required: d.required && !d.dynamicLogic,
      type: (KNOWN_FIELD_CFG_TYPES.has(d.fieldType) ? d.fieldType : "text") as
        | "text" | "number" | "select" | "checkbox" | "date" | "url" | "textarea" | "multiselect" | "currency"
        | "percent" | "phone" | "email" | "datetime" | "time" | "lookup",
      options: d.fieldType === "select" || d.fieldType === "multiselect" ? (d.options ?? []).map((o) => ({ value: o, label: o })) : undefined,
      lookupEntityType: d.fieldType === "lookup" ? (d.lookupConfig as { entityType: string } | null)?.entityType : undefined,
      maxLength: d.fieldType === "text" || d.fieldType === "textarea" ? (d.validation as { maxLength?: number } | null)?.maxLength : undefined,
      defaultValue: d.fieldType !== "checkbox" && d.fieldType !== "multiselect" && raw != null ? String(raw) : undefined,
      defaultChecked: d.fieldType === "checkbox" ? Boolean(raw) : undefined,
      defaultValues: d.fieldType === "multiselect" && Array.isArray(raw) ? raw.map(String) : undefined,
    };
  });
}

/** Parse + validate a record's custom field values out of submitted form data, against the defs
 *  that apply to `entityType`. Form fields are named `cf_<key>`; checkboxes use the HTML
 *  "present = checked" convention. Returns the JSONB-ready value map, or a list of error strings.
 *
 *  Every key in the returned `values` — including an explicit `null` for a blanked-out optional
 *  field — means "this submission is authoritative for this key." That distinction only matters
 *  because the write layer now merges `values` into a record's existing customFields (a Postgres
 *  jsonb `||`, see lib/db/leads-write.ts/lib/db/deals-write.ts) instead of replacing the whole
 *  column: a key genuinely absent from `values` (this def wasn't part of `defs` at all — a caller
 *  scoped to one bubble's own fields) is left completely untouched by the merge, while an explicit
 *  `null` overwrites/clears it. `defs` must therefore only ever contain the fields the calling
 *  form actually rendered inputs for — every existing caller already satisfies this (a def not
 *  passed in never had an input to submit in the first place).
 *
 *  `actorRole` (M128) is field-level permission's real source of truth, the same relationship
 *  dynamicLogic already has to its own client-side hide: a page's fieldDefs chokepoint keeps a
 *  role-gated field's input off the rendered form, but a crafted request could still submit
 *  `cf_<key>` directly, so every def the actor can't see is dropped here too — before it's even
 *  checked against `entityType`, same treatment as a def that was never in scope for this form. */
function factForKey(fd: FormData, key: string, defsByKey: Map<string, CustomFieldDef>): unknown {
  const cdef = defsByKey.get(key);
  if (cdef?.fieldType === "checkbox") return fd.get(`cf_${key}`) != null;
  if (cdef?.fieldType === "multiselect") {
    return fd.getAll(`cf_${key}`).filter((v): v is string => typeof v === "string" && v.trim() !== "");
  }
  // Unknown/not-in-scope key (e.g. a caller's `defs` was scoped to one card and doesn't include
  // the controlling field) falls back to a plain trimmed string read, same tolerance the pre-M131
  // single-condition version had.
  const raw = fd.get(`cf_${key}`);
  return typeof raw === "string" ? raw.trim() : "";
}

/** A select/multiselect def's real option list, narrowed by `dependsOn` (M157 Phase 7) when set —
 *  re-derives the controlling field's own submitted value from the same FormData via factForKey
 *  (the real source of truth, not whatever the client happened to render), same split Dynamic
 *  Logic already uses above. */
function allowedOptions(def: CustomFieldDef, fd: FormData, defsByKey: Map<string, CustomFieldDef>): string[] {
  const options = (def.options as string[] | null) ?? [];
  const dependsOn = def.dependsOn as { controllingKey: string; valueMap: Record<string, string[]> } | null;
  if (!dependsOn) return options;
  const controllingVal = factForKey(fd, dependsOn.controllingKey, defsByKey);
  const allowed = dependsOn.valueMap[String(controllingVal)] ?? [];
  return options.filter((o) => allowed.includes(o));
}

export function parseCustomFields(
  fd: FormData,
  defs: CustomFieldDef[],
  entityType: CustomFieldEntityType,
  actorRole: Role
): { ok: true; values: Record<string, unknown> } | { ok: false; errors: string[] } {
  const applicable = defs.filter((d) => d.entityTypes.includes(entityType) && canSeeField(actorRole, d));
  const defsByKey = new Map(applicable.map((d) => [d.key, d]));
  const values: Record<string, unknown> = {};
  const errors: string[] = [];

  for (const def of applicable) {
    // Dynamic Logic — this is the real source of truth (not just a client-side hide, see
    // CustomFieldInputs.tsx): re-derives every referenced field's own submitted value from `fd`
    // directly rather than trusting whatever the client happened to render. When the condition
    // doesn't hold, skip this def *entirely* — no key at all in `values` — so the jsonb-merge
    // write layer leaves whatever's already stored untouched instead of clearing it just because
    // this submission's form didn't render (or the rep didn't fill in) a now-hidden field.
    // M131: normalizeDynamicLogic treats the legacy {controllingKey, equals} shape as an implicit
    // single-rule tree, so this evaluates identically for defs saved before M131.
    const tree = normalizeDynamicLogic(def.dynamicLogic);
    if (tree) {
      const facts: Record<string, unknown> = {};
      for (const key of collectConditionTreeFields(tree)) facts[key] = factForKey(fd, key, defsByKey);
      if (!evaluateConditionTree(tree, facts)) continue;
    }

    const raw = fd.get(`cf_${def.key}`);

    if (def.fieldType === "checkbox") {
      values[def.key] = raw != null; // present at all = checked
      continue;
    }

    if (def.fieldType === "multiselect") {
      // A checkbox group shares one name (see FieldInput.tsx) — every checked box arrives as a
      // separate value under the same key, so this is the one field type that needs getAll
      // instead of the single-value `raw` above.
      const selected = fd.getAll(`cf_${def.key}`).filter((v): v is string => typeof v === "string" && v.trim() !== "");
      if (selected.length === 0) {
        if (def.required) errors.push(`${def.label} is required.`);
        else values[def.key] = null;
        continue;
      }
      const options = allowedOptions(def, fd, defsByKey);
      const invalid = selected.filter((v) => !options.includes(v));
      if (invalid.length) {
        errors.push(`${def.label} must be one of the defined options.`);
        continue;
      }
      values[def.key] = selected;
      continue;
    }

    const str = typeof raw === "string" ? raw.trim() : "";
    if (!str) {
      if (def.required) errors.push(`${def.label} is required.`);
      else values[def.key] = null; // explicit clear, not "leave whatever was there alone"
      continue;
    }

    const validation = (def.validation as { maxLength?: number; min?: number; max?: number; decimalPlaces?: number } | null) ?? {};
    if (def.fieldType === "number" || def.fieldType === "currency" || def.fieldType === "percent") {
      const n = Number(str);
      if (!Number.isFinite(n)) {
        errors.push(`${def.label} must be a number.`);
        continue;
      }
      if (validation.min != null && n < validation.min) errors.push(`${def.label} must be at least ${validation.min}.`);
      if (validation.max != null && n > validation.max) errors.push(`${def.label} must be at most ${validation.max}.`);
      values[def.key] = n;
    } else if (def.fieldType === "select") {
      const options = allowedOptions(def, fd, defsByKey);
      if (!options.includes(str)) {
        errors.push(`${def.label} must be one of the defined options.`);
        continue;
      }
      values[def.key] = str;
    } else if (def.fieldType === "url") {
      try {
        // Accept a bare "example.com" the same way a browser's url-type input would treat it —
        // prepend https:// when no scheme is present, rather than rejecting it outright.
        const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(str) ? str : `https://${str}`;
        values[def.key] = new URL(withScheme).toString();
      } catch {
        errors.push(`${def.label} must be a valid URL.`);
      }
    } else if (def.fieldType === "text" || def.fieldType === "textarea") {
      if (validation.maxLength != null && str.length > validation.maxLength) {
        errors.push(`${def.label} must be ${validation.maxLength} characters or fewer.`);
        continue;
      }
      // Every phone number this app stores should be dialable E.164, not just Lead's own
      // verifiedPhone (lib/leads/phone.ts) — a generic "phone"/"mobile" custom field (e.g.
      // Contact's) goes through this same parser, so normalize here rather than per-object.
      // Falls back to the raw trimmed string on unparseable input (same tolerance
      // leads-write.ts's cleanPhone uses) so a bad manual entry still saves, just un-dialable
      // until fixed, instead of being silently dropped. Textarea is never a phone field in
      // practice, but the key-based check makes that structural rather than assumed.
      values[def.key] = def.fieldType === "text" && PHONE_FIELD_KEYS.has(def.key) ? (normalizePhone(str) ?? str) : str;
    } else if (def.fieldType === "phone") {
      // Same normalize-with-raw-fallback tolerance as the key-based case above, just keyed off
      // the field's own type now instead of a hardcoded key — works for any admin-created phone
      // field, not just Lead's own "phone"/"mobile".
      values[def.key] = normalizePhone(str) ?? str;
    } else if (def.fieldType === "email") {
      if (!EMAIL_PATTERN.test(str)) {
        errors.push(`${def.label} must be a valid email address.`);
        continue;
      }
      values[def.key] = str;
    } else if (def.fieldType === "datetime") {
      // Raw local-datetime string from <input type="datetime-local"> (e.g. "2026-07-30T17:25") —
      // same "store the input's own string verbatim" convention "date" already uses below, just
      // validated as a real date first.
      if (Number.isNaN(new Date(str).getTime())) {
        errors.push(`${def.label} must be a valid date/time.`);
        continue;
      }
      values[def.key] = str;
    } else if (def.fieldType === "time") {
      if (!TIME_PATTERN.test(str)) {
        errors.push(`${def.label} must be a valid time.`);
        continue;
      }
      values[def.key] = str;
    } else if (def.fieldType === "lookup") {
      // The target record's id, verbatim — LookupPicker only ever submits an id it fetched
      // itself via /api/search, same trust level a select's admin-typed option strings get.
      values[def.key] = str;
    } else {
      // date — stored as the raw ISO string from an <input type="date">
      values[def.key] = str;
    }
  }

  return errors.length ? { ok: false, errors } : { ok: true, values };
}

export type DiscoveredField = {
  key: string;
  entityType: CustomFieldEntityType;
  sampleValue: string;
  recordCount: number;
};

/** Custom-field keys with real data on at least one record but no matching Field Def yet — e.g. a
 *  lemlist custom CSV column or enrichment field (lib/lemlist/client.ts's `extra`), or a stray CSV-
 *  import column. The record page's "extra" fallback (CustomFieldsCard) already surfaces the raw
 *  value with an auto-humanized label; this is what lets an admin *configure* it — rename, set a
 *  type, restrict values, pick which objects it applies to — from the Fields admin console instead
 *  of it staying a permanent, unlabeled passthrough. Keys are unique across the whole
 *  custom_field_defs table regardless of entityTypes, so one global defined-keys set is enough.
 *  Degrades to [] instead of throwing if a table/column doesn't exist yet, same as listFieldDefs. */
export async function listDiscoveredFields(db: AnyPgDb): Promise<DiscoveredField[]> {
  try {
    const defs = await db.select({ key: customFieldDefs.key, entityTypes: customFieldDefs.entityTypes }).from(customFieldDefs);
    const definedKeys = new Set(defs.map((r: { key: string }) => r.key));

    // A stray raw key that's just a differently-cased/punctuated spelling of an ALREADY-defined
    // key (e.g. "LinkedIn"/"linkedinUrl" sitting in old records next to the real "linkedin" field,
    // or Account's own "linkedin_company_page") isn't a new field — it's noise a rep would keep
    // re-declining to promote. Exact-match definedKeys above can't catch that (JS object keys are
    // case-sensitive); this catches the LinkedIn case specifically (the one this app has hit twice
    // now — see app/o/leads/[id]/page.tsx and app/d/contacts/[id]/page.tsx's own identical
    // normalizesToLinkedin guards) rather than a blanket fuzzy-match against every defined key,
    // since deliberately-distinct casings ARE sometimes wanted here (see NewFieldDefInput's
    // `presetKey` comment above — lemlist's own camelCase "companySize" is meant to promote as its
    // own field, not get silently folded into a snake_case "company_size" that happens to look
    // similar). Scoped per entityType: Account's "linkedin_company_page" only suppresses stray
    // LinkedIn keys discovered on Account, not on Lead/Contact/Opportunity/Product/Document.
    const normalizesToLinkedin = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "").includes("linkedin");
    const linkedinDefinedEntityTypes = new Set<CustomFieldEntityType>();
    for (const def of defs) {
      if (normalizesToLinkedin(def.key)) {
        for (const t of def.entityTypes as CustomFieldEntityType[]) linkedinDefinedEntityTypes.add(t);
      }
    }

    const discovered = new Map<string, DiscoveredField>();
    function scan(entityType: CustomFieldEntityType, rows: { customFields: unknown }[]) {
      for (const row of rows) {
        const cf = (row.customFields as Record<string, unknown> | null) ?? {};
        for (const [key, value] of Object.entries(cf)) {
          if (definedKeys.has(key) || value == null || value === "") continue;
          if (normalizesToLinkedin(key) && linkedinDefinedEntityTypes.has(entityType)) continue;
          const mapKey = `${entityType}:${key}`;
          const existing = discovered.get(mapKey);
          if (existing) existing.recordCount++;
          else discovered.set(mapKey, { key, entityType, sampleValue: String(value), recordCount: 1 });
        }
      }
    }

    scan("lead", await db.select({ customFields: leads.customFields }).from(leads));
    scan("contact", await db.select({ customFields: contacts.customFields }).from(contacts));
    scan("account", await db.select({ customFields: accounts.customFields }).from(accounts));
    scan("opportunity", await db.select({ customFields: opportunities.customFields }).from(opportunities));
    scan("product", await db.select({ customFields: products.customFields }).from(products));
    scan("document", await db.select({ customFields: commercialDocuments.customFields }).from(commercialDocuments));

    return [...discovered.values()].sort((a, b) => b.recordCount - a.recordCount || a.key.localeCompare(b.key));
  } catch {
    return [];
  }
}

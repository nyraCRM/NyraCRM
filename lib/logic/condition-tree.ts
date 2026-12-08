/* Shared condition-tree primitive (M130) — a pure, framework-free evaluator with no DB/React
   import, directly unit-testable, and safe to bundle into a "use client" component without
   pulling in Drizzle (unlike lib/db/custom-fields.ts). Groundwork for M131 (Dynamic Logic gets a
   real multi-rule condition instead of one field/value pair) and M133 (workflow rules' own
   multi-condition builder) — one evaluator, one shared admin UI (ConditionTreeEditor), instead of
   two bespoke condition editors that would drift apart.

   A tree is a group of rules and/or nested groups, combined with AND/OR. Rules compare a `field`
   (a lookup key into the caller's own `facts` object — a custom field's `key`, a workflow rule's
   record-column name, whatever the caller's domain is) against a `value` using one of
   CONDITION_OPERATORS.

   M143 — `value` can itself be a reference to a second field instead of a literal (`valueType:
   "field"`), so a rule can express "Close Date is after Open Date" instead of only "Close Date is
   after 2026-01-01". Additive by construction: every tree stored before this milestone has no
   `valueType` key at all, which behaves identically to the explicit default `"literal"` — nothing
   existing changes shape or needs re-saving. Every consumer (Dynamic Logic, Workflow conditions,
   the no_activity/field_condition trigger evaluators) shares this one evaluator, so field-to-field
   comparison becomes available everywhere the moment this file supports it, same payoff M130 was
   built for. Only the six scalar comparison operators support it (see
   FIELD_COMPARABLE_OPERATORS) — `one_of` compares against a list, and the two NO_VALUE_OPERATORS
   take no value at all, so "compare to another field" has nothing to attach to for either. */

export const CONDITION_OPERATORS = [
  "equals",
  "not_equals",
  "one_of",
  "gt",
  "gte",
  "lt",
  "lte",
  "is_empty",
  "is_not_empty",
] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

/** Operators that take no `value` at all — a rule editor shouldn't render a value input for these. */
export const NO_VALUE_OPERATORS = new Set<ConditionOperator>(["is_empty", "is_not_empty"]);
/** The one operator whose value is a list rather than a single scalar. */
export const LIST_VALUE_OPERATORS = new Set<ConditionOperator>(["one_of"]);
/** M143 — operators whose single scalar value can be "another field" instead of a literal. Every
 *  operator not in NO_VALUE_OPERATORS or LIST_VALUE_OPERATORS lands here by construction. */
export const FIELD_COMPARABLE_OPERATORS = new Set<ConditionOperator>(["equals", "not_equals", "gt", "gte", "lt", "lte"]);

export type ConditionValueType = "literal" | "field";

export type ConditionRule = {
  field: string;
  operator: ConditionOperator;
  /** Absent/ignored for NO_VALUE_OPERATORS. A string[] for one_of, a single string otherwise —
   *  every value arrives as a string (HTML form values, jsonb-round-tripped admin input), numeric
   *  comparisons (gt/gte/lt/lte) coerce at evaluation time. When `valueType` is "field", this
   *  string is a second field key (looked up in `facts` at evaluation time) rather than a literal. */
  value?: string | string[];
  /** M143 — "literal" (the default, including every rule saved before this milestone, where the
   *  key is simply absent) or "field". Only meaningful for FIELD_COMPARABLE_OPERATORS. */
  valueType?: ConditionValueType;
};

export type ConditionGroup = {
  op: "AND" | "OR";
  rules: (ConditionRule | ConditionGroup)[];
};

function isGroup(node: ConditionRule | ConditionGroup): node is ConditionGroup {
  return "rules" in node && Array.isArray((node as ConditionGroup).rules);
}

function isEmptyFact(raw: unknown): boolean {
  if (raw == null) return true;
  if (typeof raw === "string") return raw.trim() === "";
  if (Array.isArray(raw)) return raw.length === 0;
  return false;
}

/** Numeric compare when both sides parse as finite numbers (covers number/currency facts and
 *  rule values); otherwise a plain string compare, which is also what correctly orders ISO date
 *  strings ("2026-01-01" < "2026-02-01") without a separate date code path. */
function compareOrdered(raw: unknown, value: unknown): number {
  const rawNum = typeof raw === "number" ? raw : Number(raw);
  const valNum = typeof value === "number" ? value : Number(value);
  if (raw !== "" && value !== "" && Number.isFinite(rawNum) && Number.isFinite(valNum)) return rawNum - valNum;
  const rawStr = String(raw ?? "");
  const valStr = String(value ?? "");
  return rawStr < valStr ? -1 : rawStr > valStr ? 1 : 0;
}

/** M143 — resolves a rule's comparison side: the literal `value` as-is, or (when `valueType` is
 *  "field") the CURRENT value of the field it names, looked up in the same `facts` object `raw`
 *  came from. Only called for FIELD_COMPARABLE_OPERATORS — one_of/is_empty/is_not_empty never
 *  reach it, so there's no field-mode meaning to define for them. */
function resolveCompareValue(rule: ConditionRule, facts: Record<string, unknown>): unknown {
  if (rule.valueType === "field" && typeof rule.value === "string") return facts[rule.value];
  return rule.value;
}

function evaluateRule(rule: ConditionRule, facts: Record<string, unknown>): boolean {
  const raw = facts[rule.field];
  switch (rule.operator) {
    case "is_empty":
      return isEmptyFact(raw);
    case "is_not_empty":
      return !isEmptyFact(raw);
    case "one_of": {
      const list = (Array.isArray(rule.value) ? rule.value : rule.value != null ? [rule.value] : []).map(String);
      if (Array.isArray(raw)) return raw.some((v) => list.includes(String(v)));
      return list.includes(String(raw ?? ""));
    }
    case "equals":
      return String(raw ?? "") === String(resolveCompareValue(rule, facts) ?? "");
    case "not_equals":
      return String(raw ?? "") !== String(resolveCompareValue(rule, facts) ?? "");
    case "gt":
      return compareOrdered(raw, resolveCompareValue(rule, facts)) > 0;
    case "gte":
      return compareOrdered(raw, resolveCompareValue(rule, facts)) >= 0;
    case "lt":
      return compareOrdered(raw, resolveCompareValue(rule, facts)) < 0;
    case "lte":
      return compareOrdered(raw, resolveCompareValue(rule, facts)) <= 0;
    default:
      return false;
  }
}

/** Evaluates a condition tree against a flat `facts` object (field key -> current value). Facts
 *  can be a string, string[] (multiselect), boolean (checkbox — compared via String(true/false)),
 *  number, or null/undefined (unset). An empty AND group is vacuously true (no conditions = always
 *  show/match, the same as no dynamicLogic at all); an empty OR group is vacuously false. */
export function evaluateConditionTree(tree: ConditionGroup, facts: Record<string, unknown>): boolean {
  if (tree.rules.length === 0) return tree.op === "AND";
  const results = tree.rules.map((node) => (isGroup(node) ? evaluateConditionTree(node, facts) : evaluateRule(node, facts)));
  return tree.op === "AND" ? results.every(Boolean) : results.some(Boolean);
}

/** Every field key referenced anywhere in the tree — lets a caller resolve just the facts it
 *  actually needs (see lib/db/custom-fields.ts's parseCustomFields) instead of every field. M143:
 *  includes a rule's compared-to field too when valueType is "field", not just the field it's
 *  read off of — both sides need their facts resolved for the comparison to mean anything. */
export function collectConditionTreeFields(tree: ConditionGroup): string[] {
  const out: string[] = [];
  function walk(node: ConditionRule | ConditionGroup) {
    if (isGroup(node)) {
      node.rules.forEach(walk);
      return;
    }
    out.push(node.field);
    if (node.valueType === "field" && typeof node.value === "string") out.push(node.value);
  }
  tree.rules.forEach(walk);
  return [...new Set(out)];
}

/** Legacy Dynamic Logic shape (pre-M131): exactly one field, exactly one "equals" comparison. */
export type LegacyDynamicLogic = { controllingKey: string; equals: string };

function isLegacyDynamicLogic(x: unknown): x is LegacyDynamicLogic {
  return !!x && typeof x === "object" && "controllingKey" in x && "equals" in x && !("rules" in x);
}

/** Normalizes either shape a customFieldDefs.dynamicLogic column can hold into one ConditionGroup
 *  — the legacy {controllingKey, equals} becomes an implicit single-rule AND group. Both
 *  parseCustomFields (server, source of truth) and CustomFieldInputs.tsx (client, display-only
 *  hide) call this so old field defs keep evaluating identically after M131. */
export function normalizeDynamicLogic(dl: LegacyDynamicLogic | ConditionGroup | null | undefined): ConditionGroup | null {
  if (!dl) return null;
  if (isLegacyDynamicLogic(dl)) return { op: "AND", rules: [{ field: dl.controllingKey, operator: "equals", value: dl.equals }] };
  return dl;
}

/** Server-side source of truth for a raw, admin-submitted condition tree — never trusts a
 *  ConditionTreeEditor's JSON blindly. Shared by lib/db/custom-fields.ts's Dynamic Logic (M131,
 *  `isValidField` excludes the field's own key) and lib/db/workflow-rules.ts's own `conditions`
 *  column (M133, `isValidField` checks against that entity's typed-field + custom-field union) —
 *  same rule-cleaning either way, just a different notion of "valid field" per caller. A rule
 *  with a blank/invalid field, an unrecognized operator, or a missing required value is dropped
 *  rather than rejecting the whole save (same tolerance every admin form here already has);
 *  nested subgroups are dropped too (no ConditionTreeEditor emits them yet — see its own header).
 *  An all-invalid tree normalizes to null, same as no condition at all. */
export function sanitizeConditionGroup(raw: unknown, isValidField: (key: string) => boolean): ConditionGroup | null {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as ConditionGroup).rules)) return null;
  const group = raw as ConditionGroup;

  const rules: ConditionRule[] = [];
  for (const node of group.rules) {
    if (!node || typeof node !== "object" || !("field" in node)) continue; // drop nested subgroups
    const field = typeof node.field === "string" ? node.field.trim() : "";
    const operator = node.operator;
    if (!field || !isValidField(field)) continue;
    if (!(CONDITION_OPERATORS as readonly string[]).includes(operator)) continue;
    if (NO_VALUE_OPERATORS.has(operator)) {
      rules.push({ field, operator });
      continue;
    }
    if (LIST_VALUE_OPERATORS.has(operator)) {
      const list = (Array.isArray(node.value) ? node.value : []).map((v) => String(v).trim()).filter(Boolean);
      if (list.length) rules.push({ field, operator, value: list });
      continue;
    }
    // M143 — a FIELD_COMPARABLE_OPERATORS rule (every operator reaching this point, by
    // elimination) can compare against another field instead of a literal. Same isValidField
    // check as `field` itself, so a Dynamic Logic rule's self-reference exclusion (the caller's
    // own isValidField, see this function's own header) applies here too for free.
    if ((node as ConditionRule).valueType === "field") {
      const refKey = typeof node.value === "string" ? node.value.trim() : "";
      if (refKey && isValidField(refKey)) rules.push({ field, operator, value: refKey, valueType: "field" });
      continue;
    }
    const scalar = typeof node.value === "string" ? node.value.trim() : "";
    if (scalar) rules.push({ field, operator, value: scalar });
  }

  return rules.length ? { op: group.op === "OR" ? "OR" : "AND", rules } : null;
}

"use client";
/* Shared condition-tree editor (M130) — a flat rule list ("all/any of these...") joined by one
   AND/OR toggle, backed by lib/logic/condition-tree.ts's ConditionGroup shape. First consumer is
   FieldsAdmin's Dynamic Logic (M131); WorkflowRulesAdmin's own multi-condition rule builder (M133)
   reuses this same component rather than growing a second, bespoke condition UI. Nested subgroups
   aren't editable here yet (the evaluator supports them; the UI doesn't need to until a milestone
   actually asks for "if (A or B) and C" — ship the flat case that's actually needed first).

   Controlled: `value` is the ConditionGroup this field/rule already has (or null), `onChange`
   fires with the next group (or null once the last rule is removed). The caller is responsible
   for serializing `value` into a hidden form input — see FieldsAdmin.tsx's own usage. */
import { Select } from "@/components/crm/Select";
import {
  type ConditionGroup,
  type ConditionOperator,
  type ConditionRule,
  NO_VALUE_OPERATORS,
  LIST_VALUE_OPERATORS,
  FIELD_COMPARABLE_OPERATORS,
} from "@/lib/logic/condition-tree";

export type ConditionCandidate = { key: string; label: string; fieldType: string; options: string[] | null };

const OPERATOR_LABELS: Record<ConditionOperator, string> = {
  equals: "equals",
  not_equals: "does not equal",
  one_of: "is one of",
  gt: "is greater than",
  gte: "is at least",
  lt: "is less than",
  lte: "is at most",
  is_empty: "is empty",
  is_not_empty: "is not empty",
};

function operatorsForType(fieldType: string): ConditionOperator[] {
  switch (fieldType) {
    case "number":
    case "currency":
    case "percent":
    case "date":
    case "datetime":
    case "time":
      return ["equals", "not_equals", "gt", "gte", "lt", "lte", "is_empty", "is_not_empty"];
    case "select":
      return ["equals", "not_equals", "one_of", "is_empty", "is_not_empty"];
    case "multiselect":
      return ["one_of", "is_empty", "is_not_empty"];
    case "checkbox":
      return ["equals", "not_equals"];
    default: // text, textarea, url, phone, email, lookup — no meaningful ordering
      return ["equals", "not_equals", "is_empty", "is_not_empty"];
  }
}

/** Native <input type> that matches how this field type is actually edited/stored elsewhere
 *  (lib/db/custom-fields.ts's parseCustomFields) — so a rule's value is entered in the same
 *  format the stored fact will be compared against, e.g. datetime-local's "2026-07-30T17:25"
 *  sorts correctly against itself as a plain string (compareOrdered's lexical fallback). */
export function inputTypeForField(fieldType: string): string {
  switch (fieldType) {
    case "date":
      return "date";
    case "datetime":
      return "datetime-local";
    case "time":
      return "time";
    case "number":
    case "currency":
    case "percent":
      return "number";
    case "email":
      return "email";
    case "phone":
      return "tel";
    default:
      return "text";
  }
}

function emptyRule(candidates: ConditionCandidate[]): ConditionRule {
  const first = candidates[0];
  return { field: first?.key ?? "", operator: operatorsForType(first?.fieldType ?? "text")[0], value: "" };
}

export default function ConditionTreeEditor({
  candidates,
  value,
  onChange,
}: {
  candidates: ConditionCandidate[];
  value: ConditionGroup | null;
  onChange: (next: ConditionGroup | null) => void;
}) {
  const rules = (value?.rules.filter((r): r is ConditionRule => "field" in r) ?? []);
  const op = value?.op ?? "AND";

  function setRules(next: ConditionRule[]) {
    onChange(next.length === 0 ? null : { op, rules: next });
  }
  function updateRule(i: number, patch: Partial<ConditionRule>) {
    setRules(rules.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  if (candidates.length === 0) {
    return <span style={{ fontSize: 10.5, color: "var(--t40)" }}>No other fields on this object yet to condition on.</span>;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {rules.length > 1 && (
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 12, color: "var(--t55)" }}>Match</span>
          <Select
            value={op}
            onChange={(v) => onChange({ op: v === "OR" ? "OR" : "AND", rules })}
            ariaLabel="Match all or any of these conditions"
            style={{ minWidth: 130 }}
            options={[
              { value: "AND", label: "all of these" },
              { value: "OR", label: "any of these" },
            ]}
          />
        </div>
      )}
      {rules.map((rule, i) => {
        const candidate = candidates.find((c) => c.key === rule.field) ?? candidates[0];
        const operators = operatorsForType(candidate.fieldType);
        const needsValue = !NO_VALUE_OPERATORS.has(rule.operator);
        const needsList = LIST_VALUE_OPERATORS.has(rule.operator);
        // M143 — every operator that isn't NO_VALUE/LIST_VALUE can compare against another field
        // instead of a literal; needsValue && !needsList is that same set by construction, but
        // FIELD_COMPARABLE_OPERATORS spells out the intent instead of relying on the elimination.
        const canCompareToField = FIELD_COMPARABLE_OPERATORS.has(rule.operator);
        const isFieldRef = canCompareToField && rule.valueType === "field";
        const otherCandidates = candidates.filter((c) => c.key !== candidate.key);
        return (
          <div key={i} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Select
              value={candidate.key}
              onChange={(field) => {
                const nextCandidate = candidates.find((c) => c.key === field);
                const nextOps = operatorsForType(nextCandidate?.fieldType ?? "text");
                updateRule(i, { field, operator: nextOps[0], value: "", valueType: undefined });
              }}
              ariaLabel="Field"
              style={{ minWidth: 140 }}
              options={candidates.map((c) => ({ value: c.key, label: c.label }))}
            />
            <Select
              value={rule.operator}
              onChange={(o) => updateRule(i, { operator: o as ConditionOperator, value: "", valueType: undefined })}
              ariaLabel="Operator"
              style={{ minWidth: 130 }}
              options={operators.map((o) => ({ value: o, label: OPERATOR_LABELS[o] }))}
            />
            {canCompareToField && (
              <Select
                value={isFieldRef ? "field" : "value"}
                onChange={(v) => updateRule(i, { value: "", valueType: v === "field" ? "field" : undefined })}
                ariaLabel="Compare against"
                style={{ minWidth: 110 }}
                options={[
                  { value: "value", label: "a value" },
                  { value: "field", label: "another field" },
                ]}
              />
            )}
            {isFieldRef ? (
              <Select
                value={typeof rule.value === "string" ? rule.value : ""}
                onChange={(v) => updateRule(i, { value: v })}
                placeholder={otherCandidates.length === 0 ? "no other fields" : "a field…"}
                disabled={otherCandidates.length === 0}
                ariaLabel="Compare against field"
                style={{ minWidth: 160 }}
                options={otherCandidates.map((c) => ({ value: c.key, label: c.label }))}
              />
            ) : (
              <>
            {needsValue && needsList && (candidate.fieldType === "select" || candidate.fieldType === "multiselect") && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                {(candidate.options ?? []).map((o) => {
                  const list = Array.isArray(rule.value) ? rule.value : [];
                  const checked = list.includes(o);
                  return (
                    <label key={o} style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12.5, fontWeight: 400 }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const next = new Set(list);
                          if (e.target.checked) next.add(o);
                          else next.delete(o);
                          updateRule(i, { value: [...next] });
                        }}
                      />
                      {o}
                    </label>
                  );
                })}
              </div>
            )}
            {needsValue && !needsList && candidate.fieldType === "select" && (
              <Select
                value={typeof rule.value === "string" ? rule.value : ""}
                onChange={(v) => updateRule(i, { value: v })}
                placeholder="a value…"
                ariaLabel="Value"
                style={{ minWidth: 130 }}
                options={(candidate.options ?? []).map((o) => ({ value: o, label: o }))}
              />
            )}
            {needsValue && !needsList && candidate.fieldType === "checkbox" && (
              <Select
                value={typeof rule.value === "string" ? rule.value : ""}
                onChange={(v) => updateRule(i, { value: v })}
                placeholder="…"
                ariaLabel="Value"
                style={{ minWidth: 110 }}
                options={[
                  { value: "true", label: "Checked" },
                  { value: "false", label: "Unchecked" },
                ]}
              />
            )}
            {needsValue && !needsList && !["select", "checkbox"].includes(candidate.fieldType) && (
              <input
                value={typeof rule.value === "string" ? rule.value : ""}
                onChange={(e) => updateRule(i, { value: e.target.value })}
                type={inputTypeForField(candidate.fieldType)}
                placeholder="value"
                aria-label="Value"
                style={{ width: 140 }}
              />
            )}
              </>
            )}
            <button type="button" className="tab" aria-label={`Remove condition ${i + 1}: ${candidate.label}`} onClick={() => setRules(rules.filter((_, idx) => idx !== i))}>
              Remove
            </button>
          </div>
        );
      })}
      <button
        type="button"
        className="tab"
        style={{ alignSelf: "flex-start" }}
        onClick={() => setRules([...rules, emptyRule(candidates)])}
      >
        + Add condition
      </button>
    </div>
  );
}

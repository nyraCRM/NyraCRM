"use client";
/* Renders admin-defined custom fields (admin console → Fields tab) inside any create/edit form.
   Each input is named `cf_<key>` — read server-side by lib/db/custom-fields.ts's parseCustomFields.
   Shared between Outreach's NewLead and Deals' NewRecord so the two object families render fields
   identically.

   Dynamic Logic (EspoCRM-style): a field with `dynamicLogic` only renders while another field's
   live value equals a given string — tracked here via `liveValues`, a plain onChange-driven
   mirror of every field's current value (inputs themselves stay uncontrolled/defaultValue, so this
   never fights the browser's own input handling). This is a *display* convenience only —
   parseCustomFields re-derives the same condition from the real submitted FormData server-side and
   is the actual source of truth, so a stale/bypassed client render can't smuggle in a value that
   shouldn't have been collected. */
import { useState } from "react";
import { Select } from "./Select";
import { LookupPicker } from "./LookupField";
import { normalizeDynamicLogic, evaluateConditionTree, type LegacyDynamicLogic, type ConditionGroup } from "@/lib/logic/condition-tree";

export type FieldDef = {
  id: string;
  key: string;
  label: string;
  fieldType: string;
  options: string[] | null;
  validation: { maxLength?: number; min?: number; max?: number; decimalPlaces?: number } | null;
  required: boolean;
  dynamicLogic?: LegacyDynamicLogic | ConditionGroup | null;
  /** "lookup" only (M157 Phase 6) — which object type this field links to. */
  lookupConfig?: { entityType: string } | null;
  /** "select"/"multiselect" only (M157 Phase 7) — filters `options` live against a controlling
   *  sibling field's current value, tracked below via `liveValues`. */
  dependsOn?: { controllingKey: string; valueMap: Record<string, string[]> } | null;
};

export default function CustomFieldInputs({
  fields,
  values,
}: {
  fields: FieldDef[];
  /** Optional pre-fill (e.g. from an enrichment result) keyed by the field's `key`, not `cf_<key>`. */
  values?: Record<string, unknown>;
}) {
  // M131: values are `unknown` (not just string) so a multiselect's live value can be a real
  // string[] instead of a comma-joined string — the shared evaluateConditionTree reads it as a
  // proper array (its `one_of` operator), the same shape parseCustomFields' own facts use server-
  // side (lib/db/custom-fields.ts's factForKey).
  const [liveValues, setLiveValues] = useState<Record<string, unknown>>(() => {
    const seed: Record<string, unknown> = {};
    for (const f of fields) {
      const v = values?.[f.key];
      if (v != null) seed[f.key] = f.fieldType === "checkbox" ? (v ? "true" : "false") : v;
    }
    return seed;
  });

  if (fields.length === 0) return null;

  // Display-only convenience — parseCustomFields re-derives the same condition from the real
  // submitted FormData server-side (see its own doc comment) and is the actual source of truth,
  // so a stale/bypassed client render can't smuggle in a value that shouldn't have been collected.
  const visibleFields = fields.filter((f) => {
    const tree = normalizeDynamicLogic(f.dynamicLogic);
    return !tree || evaluateConditionTree(tree, liveValues);
  });
  if (visibleFields.length === 0) return null;

  return (
    <>
      <div className="fsec mt">Custom fields</div>
      <div className="fgrid">
        {visibleFields.map((f) => {
          const name = `cf_${f.key}`;
          const validation = f.validation ?? {};
          const value = values?.[f.key];
          const setLive = (v: unknown) => setLiveValues((cur) => ({ ...cur, [f.key]: v }));
          if (f.fieldType === "checkbox") {
            return (
              <label key={f.id} className="field" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <input
                  type="checkbox"
                  id={name}
                  name={name}
                  defaultChecked={Boolean(value)}
                  onChange={(e) => setLive(e.target.checked ? "true" : "false")}
                />
                {f.label}
                {f.required && <span className="req"> *</span>}
              </label>
            );
          }
          // M157 Phase 7 — a controlling sibling field's current value (tracked in liveValues, the
          // same state Dynamic Logic above already reads) narrows which options are offered. Server
          // side, parseCustomFields' allowedOptions re-derives the same filter from the real
          // submitted FormData — this is a display convenience, not the source of truth.
          const options = f.dependsOn
            ? (f.options ?? []).filter((o) => (f.dependsOn!.valueMap[String(liveValues[f.dependsOn!.controllingKey])] ?? []).includes(o))
            : f.options ?? [];
          if (f.fieldType === "select") {
            return (
              <div className="field" key={f.id}>
                <label htmlFor={name}>
                  {f.label}
                  {f.required && <span className="req"> *</span>}
                </label>
                <Select
                  id={name}
                  name={name}
                  defaultValue={value != null ? String(value) : ""}
                  required={f.required}
                  placeholder="Select…"
                  options={options.map((o) => ({ value: o, label: o }))}
                  onChange={setLive}
                />
              </div>
            );
          }
          if (f.fieldType === "multiselect") {
            const selected = new Set(Array.isArray(value) ? value.map(String) : []);
            return (
              <div className="field" key={f.id}>
                <label>
                  {f.label}
                  {f.required && <span className="req"> *</span>}
                </label>
                <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "2px 0" }}>
                  {options.map((o) => (
                    <label key={o} style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13, fontWeight: 400 }}>
                      <input
                        type="checkbox"
                        name={name}
                        value={o}
                        defaultChecked={selected.has(o)}
                        onChange={(e) => {
                          const live = liveValues[f.key];
                          const cur = new Set(Array.isArray(live) ? live.map(String) : []);
                          if (e.target.checked) cur.add(o);
                          else cur.delete(o);
                          setLive([...cur]);
                        }}
                      />
                      {o}
                    </label>
                  ))}
                </div>
              </div>
            );
          }
          if (f.fieldType === "lookup") {
            return (
              <div className="field" key={f.id}>
                <label htmlFor={name}>
                  {f.label}
                  {f.required && <span className="req"> *</span>}
                </label>
                <LookupPicker
                  name={name}
                  entityType={f.lookupConfig?.entityType ?? "lead"}
                  defaultValue={value != null ? String(value) : undefined}
                  required={f.required}
                />
              </div>
            );
          }
          if (f.fieldType === "textarea") {
            return (
              <div className="field" key={f.id}>
                <label htmlFor={name}>
                  {f.label}
                  {f.required && <span className="req"> *</span>}
                </label>
                <textarea
                  id={name}
                  name={name}
                  required={f.required}
                  maxLength={validation.maxLength}
                  defaultValue={value != null ? String(value) : undefined}
                  onChange={(e) => setLive(e.target.value)}
                />
              </div>
            );
          }
          return (
            <div className="field" key={f.id}>
              <label htmlFor={name}>
                {f.label}
                {f.required && <span className="req"> *</span>}
              </label>
              <input
                id={name}
                name={name}
                type={
                  f.fieldType === "date"
                    ? "date"
                    : f.fieldType === "datetime"
                      ? "datetime-local"
                      : f.fieldType === "time"
                        ? "time"
                        : f.fieldType === "url"
                          ? "url"
                          : f.fieldType === "email"
                            ? "email"
                            : f.fieldType === "phone"
                              ? "tel"
                              : "text"
                }
                inputMode={f.fieldType === "number" || f.fieldType === "currency" || f.fieldType === "percent" ? "decimal" : undefined}
                required={f.required}
                maxLength={f.fieldType === "text" ? validation.maxLength : undefined}
                defaultValue={value != null ? String(value) : undefined}
                onChange={(e) => setLive(e.target.value)}
                placeholder={
                  (f.fieldType === "number" || f.fieldType === "currency" || f.fieldType === "percent") &&
                  (validation.min != null || validation.max != null)
                    ? `${validation.min ?? ""}${validation.min != null && validation.max != null ? "–" : ""}${validation.max ?? ""}`
                    : undefined
                }
              />
            </div>
          );
        })}
      </div>
    </>
  );
}

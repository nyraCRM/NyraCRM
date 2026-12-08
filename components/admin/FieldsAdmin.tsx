"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { Select } from "@/components/crm/Select";
import ConditionTreeEditor, { type ConditionCandidate } from "@/components/admin/ConditionTreeEditor";
import { normalizeDynamicLogic, type ConditionGroup } from "@/lib/logic/condition-tree";
import { createFieldDefAction, updateFieldDefAction, deleteFieldDefAction } from "@/app/admin/actions";
import AddFieldWizard from "@/components/admin/AddFieldWizard";
import {
  OBJECTS,
  TYPES,
  LOOKUP_TARGETS,
  SECTIONS,
  VISIBLE_TO,
  DependsOnEditor,
  humanizeKey,
  type AdminFieldDef,
  type DiscoveredField,
} from "@/components/admin/field-defs-shared";
export type { AdminFieldDef, DiscoveredField };

type SortKey = "label" | "fieldType" | "entityTypes" | "required";

const sortLabel: Record<SortKey, string> = {
  label: "Field",
  fieldType: "Type",
  entityTypes: "Applies to",
  required: "Required",
};

/** Add/edit form. In edit mode every input is pre-filled from `initial` and the key (shown
 *  read-only) never changes — renaming the label doesn't re-slug it, so existing stored values
 *  under the old key keep working. `promote` is the third mode: adding a field for data that's
 *  already sitting in records under a raw key (a discovered lemlist/CSV field) — the key is fixed
 *  to that exact raw key (submitted via a hidden `presetKey` input) rather than slugified from
 *  whatever label the admin picks, so the new field actually covers the existing data instead of
 *  minting an empty one next to it. */
function FieldForm({
  initial,
  promote,
  allFields,
  pending,
  onCancel,
  onSubmit,
}: {
  initial?: AdminFieldDef;
  promote?: DiscoveredField;
  /** Every existing field def — for Dynamic Logic's "controlling field" picker, scoped down to
   *  fields on the same single object (see singleEntity below). */
  allFields: AdminFieldDef[];
  pending: boolean;
  onCancel: () => void;
  onSubmit: (fd: FormData) => void;
}) {
  const [fieldType, setFieldType] = useState<string>(initial?.fieldType ?? "text");
  const [optionsText, setOptionsText] = useState<string>(initial?.options?.join(", ") ?? "");
  const [checkedEntities, setCheckedEntities] = useState<Set<string>>(
    new Set(initial ? initial.entityTypes : promote ? [promote.entityType] : [])
  );
  const checkedEntityList = [...checkedEntities];
  const singleEntity = checkedEntityList.length === 1 ? checkedEntityList[0] : null;
  // A section string only ever applies to one object, so a field checked for more than one still
  // picks from every checked object's cards — the label gets that object's name appended for
  // disambiguation, and whichever one is picked, the field falls back to Additional details on
  // every OTHER checked object automatically (lib/db/custom-fields.ts's validateFieldDefInput
  // honors a section as long as it's valid for at least one entityType, not requiring exactly one).
  const entityLabel = (e: string) => OBJECTS.find((o) => o.value === e)?.label ?? e;
  const sectionOptions = checkedEntityList.flatMap((e) => {
    const suffix = checkedEntityList.length > 1 ? ` (${entityLabel(e)})` : "";
    return (SECTIONS[e] ?? []).map((s) => ({ value: s.value, label: `${s.label}${suffix}` }));
  });

  const [dlTree, setDlTree] = useState<ConditionGroup | null>(normalizeDynamicLogic(initial?.dynamicLogic ?? null));
  const dlCandidates: ConditionCandidate[] = singleEntity
    ? allFields
        .filter((f) => f.entityTypes.includes(singleEntity) && f.id !== initial?.id)
        .map((f) => ({ key: f.key, label: f.label, fieldType: f.fieldType, options: f.options }))
    : [];

  function toggleEntity(value: string, checked: boolean) {
    setCheckedEntities((cur) => {
      const next = new Set(cur);
      if (checked) next.add(value);
      else next.delete(value);
      return next;
    });
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    onSubmit(new FormData(e.currentTarget));
  }

  // Layout (M158 follow-up): was one flat `grid, gap:12` stream — every block from "Field label"
  // to the "Required" checkbox at the very bottom read at equal weight, so the form gave no signal
  // that Dynamic Logic and the five type-specific blocks below it are conditional/advanced rather
  // than core identity fields, and "Required" (a basic per-field property) landed stranded after
  // all of them purely by DOM order. Regrouped into four clusters — Identity, Scope & access,
  // Placement, Advanced — with a tight 10-12px gap *within* a cluster and a generous 20px gap
  // *between* clusters (the deliberate-cadence rhythm this skill's layout guidance asks for,
  // instead of one spacing value repeated everywhere). Advanced gets the same soft-background
  // container treatment `.note` already uses elsewhere in this app for "supplementary, not core"
  // content, so it reads as a distinct zone rather than more of the same list. "Required" moved up
  // into Scope & access, next to "Visible to" — both are per-field access/behavior flags, not
  // type-specific configuration.
  return (
    <form onSubmit={submit} style={{ padding: 18, borderBottom: "1px solid var(--hair)", display: "grid", gap: 20 }}>
      {(initial || promote) && (
        <div style={{ fontSize: 11.5, color: "var(--t40)" }}>
          {initial && (
            <>Editing <b style={{ color: "var(--t55)" }}>{initial.key}</b> — the key stays the same even if you change the label, so existing values keep working.</>
          )}
          {promote && (
            <>
              Adding a field for data already on record — key <b style={{ color: "var(--t55)" }}>{promote.key}</b> (e.g. &ldquo;{promote.sampleValue}&rdquo;), found on {promote.recordCount} {promote.recordCount === 1 ? "record" : "records"}.
              <input type="hidden" name="presetKey" value={promote.key} />
            </>
          )}
        </div>
      )}

      {/* Identity */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
        <div className="field">
          <label htmlFor="f-label">Field label<span className="req"> *</span></label>
          <input id="f-label" name="label" placeholder="Budget" defaultValue={initial?.label ?? (promote ? humanizeKey(promote.key) : undefined)} required />
        </div>
        <div className="field">
          <label htmlFor="f-type">Field type</label>
          <Select id="f-type" name="fieldType" value={fieldType} onChange={setFieldType} options={TYPES.map((t) => ({ value: t.value, label: t.label }))} />
        </div>
      </div>

      {/* Scope & access */}
      <div style={{ display: "grid", gap: 10 }}>
        <fieldset className="field" style={{ border: "none", margin: 0, padding: 0 }}>
          <legend style={{ border: "none", margin: 0, padding: 0, display: "block", fontSize: 11, fontWeight: 600, color: "var(--t72)" }}>
            Applies to
          </legend>
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap", padding: "4px 0" }}>
            {OBJECTS.map((o) => (
              <label key={o.value} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                <input
                  type="checkbox"
                  name={`entity_${o.value}`}
                  defaultChecked={initial ? initial.entityTypes.includes(o.value) : promote ? promote.entityType === o.value : false}
                  onChange={(e) => toggleEntity(o.value, e.target.checked)}
                />
                {o.label}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="field">
          <label htmlFor="f-minrole">Visible to</label>
          <Select
            id="f-minrole"
            name="minRole"
            defaultValue={initial?.minRole ?? ""}
            options={VISIBLE_TO}
          />
          <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 3 }}>
            Below this role, the field is hidden entirely — on the record page and in any form, not just greyed out.
          </span>
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
          <input type="checkbox" name="required" defaultChecked={initial?.required} />
          Required
        </label>
      </div>

      {/* Placement */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 12 }}>
        <div className="field">
          <label htmlFor="f-section">Section (where this shows on the record page)</label>
          <Select
            id="f-section"
            name="section"
            defaultValue={initial?.section?.startsWith("custom:") ? "" : initial?.section ?? ""}
            disabled={sectionOptions.length === 0}
            options={[{ value: "", label: "Additional details (default)" }, ...sectionOptions.map((s) => ({ value: s.value, label: s.label }))]}
          />
          <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 3 }}>
            {sectionOptions.length === 0
              ? checkedEntityList.length === 0
                ? "Pick at least one object above first."
                : "No cards to pick from yet — falls to Additional details."
              : checkedEntityList.length > 1
                ? "Pick a card on any checked object — it falls to Additional details on the others."
                : "Pick a specific card, or leave it in Additional details."}
          </span>
        </div>
        <div className="field">
          <label htmlFor="f-position">Position</label>
          <input id="f-position" name="position" type="number" placeholder="Auto" defaultValue={initial?.position} />
        </div>
      </div>

      {/* Advanced: conditional display + type-specific configuration — same soft-background
          treatment .note uses elsewhere for supplementary content, so it visually reads as a
          distinct "this depends on what you picked above" zone. */}
      <div style={{ display: "grid", gap: 12, background: "var(--soft)", border: "1px solid var(--border)", borderRadius: "var(--r-md)", padding: 14 }}>
        <div className="field">
          <label>Dynamic Logic (optional)</label>
          {singleEntity ? (
            <>
              <span style={{ fontSize: 12, color: "var(--t55)", marginBottom: 6, display: "block" }}>
                Show this field only when…
              </span>
              <ConditionTreeEditor candidates={dlCandidates} value={dlTree} onChange={setDlTree} />
              <input type="hidden" name="dynamicLogic" value={dlTree ? JSON.stringify(dlTree) : ""} />
              <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 6, display: "block" }}>
                No conditions = always show this field. With more than one condition, pick whether all or any of them must hold.
              </span>
            </>
          ) : (
            <span style={{ fontSize: 10.5, color: "var(--t40)" }}>Only available when this field applies to exactly one object.</span>
          )}
        </div>

        {(fieldType === "select" || fieldType === "multiselect") && (
          <div className="field">
            <label htmlFor="f-options">Options (comma-separated)</label>
            <input
              id="f-options"
              name="options"
              placeholder="Small, Medium, Large"
              defaultValue={initial?.options?.join(", ")}
              onChange={(e) => setOptionsText(e.target.value)}
            />
          </div>
        )}

        {fieldType === "lookup" && (
          <div className="field" style={{ maxWidth: 260 }}>
            <label htmlFor="f-lookup-entity">Links to</label>
            <Select
              id="f-lookup-entity"
              name="lookupEntityType"
              defaultValue={initial?.lookupConfig?.entityType ?? ""}
              options={[{ value: "", label: "Pick an object…" }, ...LOOKUP_TARGETS.map((t) => ({ value: t.value, label: t.label }))]}
            />
          </div>
        )}

        {(fieldType === "select" || fieldType === "multiselect") && (
          <DependsOnEditor
            key={initial?.id ?? "new"}
            singleEntity={singleEntity}
            allFields={allFields}
            selfId={initial?.id}
            optionsText={optionsText}
            initial={initial?.dependsOn ?? null}
          />
        )}

        {(fieldType === "text" || fieldType === "textarea") && (
          <div className="field" style={{ maxWidth: 220 }}>
            <label htmlFor="f-maxlen">Max characters (optional)</label>
            <input id="f-maxlen" name="maxLength" type="number" min={1} placeholder="255" defaultValue={initial?.validation?.maxLength} />
          </div>
        )}

        {(fieldType === "number" || fieldType === "currency" || fieldType === "percent") && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 12, maxWidth: fieldType === "percent" ? 440 : 300 }}>
            <div className="field">
              <label htmlFor="f-min">Min (optional)</label>
              <input id="f-min" name="min" type="number" defaultValue={initial?.validation?.min} />
            </div>
            <div className="field">
              <label htmlFor="f-max">Max (optional)</label>
              <input id="f-max" name="max" type="number" defaultValue={initial?.validation?.max} />
            </div>
            {fieldType === "percent" && (
              <div className="field">
                <label htmlFor="f-decimals">Decimal places (optional)</label>
                <input id="f-decimals" name="decimalPlaces" type="number" min={0} max={10} placeholder="0" defaultValue={initial?.validation?.decimalPlaces} />
              </div>
            )}
          </div>
        )}
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button type="button" className="pillbtn" onClick={onCancel} disabled={pending}>
          Cancel
        </button>
        <button type="submit" className="pillbtn dark" disabled={pending}>
          {pending ? "Saving…" : initial ? "Save changes" : "Add field"}
        </button>
      </div>
    </form>
  );
}

export default function FieldsAdmin({
  fields,
  discovered = [],
}: {
  fields: AdminFieldDef[];
  discovered?: DiscoveredField[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const msgTone = msg?.ok ? "var(--mint)" : "var(--red)";
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [promoting, setPromoting] = useState<DiscoveredField | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "label", dir: "asc" });

  function toggleSort(key: SortKey) {
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }));
  }

  const visibleFields = useMemo(() => {
    const q = query.trim().toLowerCase();
    const applyLabel = (e: string) => OBJECTS.find((o) => o.value === e)?.label ?? e;
    const typeLabel = (t: string) => TYPES.find((x) => x.value === t)?.label ?? t;
    const filtered = q
      ? fields.filter(
          (f) =>
            f.label.toLowerCase().includes(q) ||
            f.key.toLowerCase().includes(q) ||
            typeLabel(f.fieldType).toLowerCase().includes(q) ||
            f.entityTypes.some((e) => applyLabel(e).toLowerCase().includes(q))
        )
      : fields;
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      switch (sort.key) {
        case "label":
          return a.label.localeCompare(b.label) * dir;
        case "fieldType":
          return typeLabel(a.fieldType).localeCompare(typeLabel(b.fieldType)) * dir;
        case "entityTypes":
          return a.entityTypes.map(applyLabel).join(", ").localeCompare(b.entityTypes.map(applyLabel).join(", ")) * dir;
        case "required":
          return (Number(a.required) - Number(b.required)) * dir;
      }
    });
  }, [fields, query, sort]);

  function run(fn: () => Promise<{ ok: boolean; message?: string; error?: string }>, onOk?: () => void) {
    start(async () => {
      const r = await fn();
      setMsg({ ok: r.ok, text: r.ok ? r.message ?? "Done." : r.error ?? "Failed." });
      if (r.ok) {
        onOk?.();
        router.refresh();
      }
    });
  }

  const editingField = editingId ? fields.find((f) => f.id === editingId) : undefined;

  // Edit/Add opens a form above the table — with many fields the row clicked can be scrolled
  // well below it, so without this the form silently opens off-screen and looks like the
  // button did nothing.
  const formRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (adding || editingField || promoting) {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adding, editingId, promoting]);

  return (
    <>
      {discovered.length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-h">
            <h3>Discovered fields</h3>
            <div className="r"><span className="chip">{discovered.length} not yet configured</span></div>
          </div>
          <div style={{ padding: "12px 18px 4px", fontSize: 12, color: "var(--t55)" }}>
            Data already sitting on records under a key with no matching field — a lemlist custom column, enrichment data, or an import. Add one to control its label, type, and which objects it applies to.
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginTop: 8 }}>
              <thead>
                <tr style={{ textAlign: "left", color: "var(--t55)", fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                  <th style={{ padding: "10px 18px" }}>Field</th>
                  <th style={{ padding: "10px 12px" }}>Object</th>
                  <th style={{ padding: "10px 12px" }}>Sample value</th>
                  <th style={{ padding: "10px 12px" }}>Records</th>
                  <th style={{ padding: "10px 18px" }} />
                </tr>
              </thead>
              <tbody>
                {discovered.map((d) => {
                  const isThisOne = promoting?.key === d.key && promoting.entityType === d.entityType;
                  return (
                    <tr key={`${d.entityType}:${d.key}`} style={{ borderTop: "1px solid var(--hair)", background: isThisOne ? "var(--hair)" : undefined }}>
                      <td style={{ padding: "11px 18px" }}>
                        <div style={{ fontWeight: 600 }}>{humanizeKey(d.key)}</div>
                        <div style={{ color: "var(--t55)", fontSize: 11.5 }}>{d.key}</div>
                      </td>
                      <td style={{ padding: "11px 12px", color: "var(--t55)" }}>{OBJECTS.find((o) => o.value === d.entityType)?.label ?? d.entityType}</td>
                      <td style={{ padding: "11px 12px", color: "var(--t55)", maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {d.sampleValue}
                      </td>
                      <td style={{ padding: "11px 12px", color: "var(--t55)" }}>{d.recordCount}</td>
                      <td style={{ padding: "11px 18px", textAlign: "right" }}>
                        <button
                          className="tab"
                          disabled={pending}
                          onClick={() => {
                            setAdding(false);
                            setEditingId(null);
                            setPromoting(isThisOne ? null : d);
                          }}
                        >
                          {isThisOne ? "Close" : "Add as a field"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card">
      <div className="card-h">
        <h3>Custom fields</h3>
        <div className="r">
          <span className="chip">{visibleFields.length} of {fields.length} fields</span>
          <button
            className="pillbtn dark"
            onClick={() => {
              setEditingId(null);
              setPromoting(null);
              setAdding((v) => !v);
            }}
          >
            <Icon name="plus" />
            Add field
          </button>
        </div>
      </div>

      <div className="kpis" style={{ margin: "16px 18px 0" }}>
        <div className="kpi" style={{ "--accent": "var(--p)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Total fields</span>
            <span className="kpi-ic"><Icon name="layers" /></span>
          </div>
          <div className="kpi-v">{fields.length}</div>
          <div className="kpi-m">custom-defined</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--pk)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Required</span>
            <span className="kpi-ic"><Icon name="check" /></span>
          </div>
          <div className="kpi-v">{fields.filter((f) => f.required).length}</div>
          <div className="kpi-m">must be filled in</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--blue)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Objects covered</span>
            <span className="kpi-ic"><Icon name="building" /></span>
          </div>
          <div className="kpi-v">{new Set(fields.flatMap((f) => f.entityTypes)).size}</div>
          <div className="kpi-m">of {OBJECTS.length} object types</div>
        </div>
      </div>

      <div style={{ padding: "14px 18px 0" }}>
        <div className="field" style={{ maxWidth: 320 }}>
          <input
            type="search"
            placeholder="Search fields…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search fields"
          />
        </div>
      </div>

      <div ref={formRef}>
        {adding && (
          <AddFieldWizard
            allFields={fields}
            pending={pending}
            onCancel={() => setAdding(false)}
            onSubmit={(fd) => run(() => createFieldDefAction(fd), () => setAdding(false))}
          />
        )}

        {editingField && (
          <FieldForm
            key={editingField.id}
            initial={editingField}
            allFields={fields}
            pending={pending}
            onCancel={() => setEditingId(null)}
            onSubmit={(fd) => run(() => updateFieldDefAction(editingField.id, fd), () => setEditingId(null))}
          />
        )}

        {promoting && (
          <FieldForm
            promote={promoting}
            allFields={fields}
            pending={pending}
            onCancel={() => setPromoting(null)}
            onSubmit={(fd) => run(() => createFieldDefAction(fd), () => setPromoting(null))}
          />
        )}
      </div>

      {msg && (
        <div
          style={{
            margin: "0 18px",
            marginTop: 12,
            fontSize: 12,
            color: msgTone,
            background: `color-mix(in srgb, ${msgTone} 10%, transparent)`,
            border: `1px solid color-mix(in srgb, ${msgTone} 30%, transparent)`,
            borderRadius: "var(--r-md)",
            padding: "8px 11px",
          }}
        >
          {msg.text}
        </div>
      )}

      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginTop: 8 }}>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--t55)", fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.05em" }}>
              {(["label", "fieldType", "entityTypes", "required"] as SortKey[]).map((key) => (
                <th key={key} style={{ padding: key === "label" ? "10px 18px" : "10px 12px" }}>
                  <button
                    onClick={() => toggleSort(key)}
                    style={{
                      background: "none", border: "none", margin: 0, padding: 0, font: "inherit",
                      cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4,
                      fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.05em", color: "inherit",
                    }}
                  >
                    {sortLabel[key]}
                    {sort.key === key && <span aria-hidden>{sort.dir === "asc" ? "↑" : "↓"}</span>}
                  </button>
                </th>
              ))}
              <th style={{ padding: "10px 12px" }}>Visible to</th>
              <th style={{ padding: "10px 18px" }} />
            </tr>
          </thead>
          <tbody>
            {fields.length === 0 && (
              <tr><td colSpan={6} style={{ padding: "14px 18px", color: "var(--t40)", fontSize: 12 }}>No custom fields yet.</td></tr>
            )}
            {fields.length > 0 && visibleFields.length === 0 && (
              <tr><td colSpan={6} style={{ padding: "14px 18px", color: "var(--t40)", fontSize: 12 }}>No fields match &ldquo;{query}&rdquo;.</td></tr>
            )}
            {visibleFields.map((f) => (
              <tr key={f.id} style={{ borderTop: "1px solid var(--hair)", background: editingId === f.id ? "var(--hair)" : undefined }}>
                <td style={{ padding: "11px 18px" }}>
                  <div style={{ fontWeight: 600 }}>{f.label}</div>
                  <div style={{ color: "var(--t55)", fontSize: 11.5 }}>{f.key}</div>
                </td>
                <td style={{ padding: "11px 12px", color: "var(--t55)" }}>
                  {TYPES.find((t) => t.value === f.fieldType)?.label ?? f.fieldType}
                </td>
                <td style={{ padding: "11px 12px", color: "var(--t55)", fontSize: 11.5 }}>
                  {f.entityTypes.map((e) => OBJECTS.find((o) => o.value === e)?.label ?? e).join(", ")}
                </td>
                <td style={{ padding: "11px 12px" }}>{f.required ? "Yes" : "—"}</td>
                <td style={{ padding: "11px 12px", color: "var(--t55)", fontSize: 11.5 }}>
                  {VISIBLE_TO.find((v) => v.value === (f.minRole ?? ""))?.label ?? f.minRole}
                </td>
                <td style={{ padding: "11px 18px", textAlign: "right", whiteSpace: "nowrap" }}>
                  <button
                    className="tab"
                    disabled={pending}
                    onClick={() => {
                      setAdding(false);
                      setPromoting(null);
                      setEditingId((cur) => (cur === f.id ? null : f.id));
                    }}
                  >
                    {editingId === f.id ? "Close" : "Edit"}
                  </button>
                  <button
                    className="tab"
                    disabled={pending}
                    onClick={() => {
                      if (window.confirm(`Delete "${f.label}"? Existing values on records won't be shown anymore.`)) {
                        run(() => deleteFieldDefAction(f.id));
                      }
                    }}
                  >
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
    </>
  );
}

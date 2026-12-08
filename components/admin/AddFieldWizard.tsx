"use client";
/* "New Custom Field" wizard (direct ask: make field creation feel like Salesforce's own multi-step
   flow) — Salesforce's real wizard is (1) choose the field type from a visual icon list, (2) enter
   the details, (3) establish field-level security, (4) add to page layouts. This app has no
   per-profile security or multi-layout system, so steps 3/4 are reframed onto what already exists
   here: step 3 is "Visible to" (a single role threshold, this app's field-level-security
   equivalent), step 4 is "Placement" (which record-page section/position, this app's page-layout
   equivalent). Dynamic Logic/Depends On — a real capability of this app with no Salesforce
   new-field-wizard equivalent — is kept as a final optional step rather than dropped.

   Create-only, deliberately: editing an existing field (FieldsAdmin.tsx's FieldForm) stays a
   single consolidated page, matching Salesforce itself — editing a field there lands you on one
   details page, never the type-picker wizard, since a field's type isn't meant to be re-chosen
   casually. Submits the exact same FormData shape FieldForm's "new" mode already produces, so
   createFieldDefAction (app/admin/actions.ts) needs zero changes. */
import { useState } from "react";
import { Icon } from "@/components/crm/icons";
import { Select } from "@/components/crm/Select";
import ConditionTreeEditor, { type ConditionCandidate } from "@/components/admin/ConditionTreeEditor";
import { type ConditionGroup } from "@/lib/logic/condition-tree";
import {
  OBJECTS,
  TYPES,
  LOOKUP_TARGETS,
  SECTIONS,
  VISIBLE_TO,
  DependsOnEditor,
  slugifyPreview,
  type AdminFieldDef,
} from "@/components/admin/field-defs-shared";

const STEPS = [
  { n: 1, label: "Field type" },
  { n: 2, label: "Details" },
  { n: 3, label: "Visible to" },
  { n: 4, label: "Placement" },
  { n: 5, label: "Advanced" },
] as const;

function StepProgress({ step }: { step: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center", marginBottom: 4 }}>
      {STEPS.map((s, i) => {
        const done = s.n < step;
        const on = s.n === step;
        const dotColor = done || on ? "var(--p)" : "var(--t40)";
        return (
          <div key={s.n} style={{ display: "flex", alignItems: "center", flex: i < STEPS.length - 1 ? 1 : undefined }}>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 5, minWidth: 64 }}>
              <div
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: "50%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 11,
                  fontWeight: 700,
                  color: done || on ? "#fff" : "var(--t40)",
                  background: done || on ? dotColor : "var(--card)",
                  border: `1.5px solid ${dotColor}`,
                  transition: ".15s ease-out",
                }}
              >
                {done ? <Icon name="check" style={{ width: 13, height: 13 }} /> : s.n}
              </div>
              <span style={{ fontSize: 10.5, fontWeight: on ? 700 : 500, color: on ? "var(--text)" : "var(--t55)", whiteSpace: "nowrap" }}>
                {s.label}
              </span>
            </div>
            {i < STEPS.length - 1 && (
              <div style={{ flex: 1, height: 1.5, background: done ? "var(--p)" : "var(--border)", marginBottom: 16, transition: ".15s ease-out" }} />
            )}
          </div>
        );
      })}
    </div>
  );
}

function TypeCard({ t, selected, onSelect }: { t: (typeof TYPES)[number]; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 6,
        alignItems: "flex-start",
        textAlign: "left",
        padding: 12,
        borderRadius: "var(--r-md)",
        border: `1.5px solid ${selected ? "var(--p)" : "var(--border)"}`,
        background: selected ? "color-mix(in srgb, var(--p) 8%, var(--card))" : "var(--card)",
        cursor: "pointer",
        transition: ".15s ease-out",
      }}
    >
      <span
        style={{
          width: 30,
          height: 30,
          borderRadius: "var(--r-sm)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: selected ? "color-mix(in srgb, var(--p) 18%, transparent)" : "var(--soft)",
          color: selected ? "var(--p)" : "var(--t55)",
        }}
      >
        <Icon name={t.icon} style={{ width: 16, height: 16 }} />
      </span>
      <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text)" }}>{t.label}</span>
      <span style={{ fontSize: 11, color: "var(--t55)", lineHeight: 1.4 }}>{t.blurb}</span>
    </button>
  );
}

export default function AddFieldWizard({
  allFields,
  pending,
  onCancel,
  onSubmit,
}: {
  allFields: AdminFieldDef[];
  pending: boolean;
  onCancel: () => void;
  onSubmit: (fd: FormData) => void;
}) {
  const [step, setStep] = useState(1);
  const [fieldType, setFieldType] = useState<string>("text");
  const [checkedEntities, setCheckedEntities] = useState<Set<string>>(new Set());
  const [label, setLabel] = useState("");
  const [optionsText, setOptionsText] = useState("");
  const [dlTree, setDlTree] = useState<ConditionGroup | null>(null);

  const checkedEntityList = [...checkedEntities];
  const singleEntity = checkedEntityList.length === 1 ? checkedEntityList[0] : null;
  const chosenType = TYPES.find((t) => t.value === fieldType) ?? TYPES[0];

  const entityLabel = (e: string) => OBJECTS.find((o) => o.value === e)?.label ?? e;
  const sectionOptions = checkedEntityList.flatMap((e) => {
    const suffix = checkedEntityList.length > 1 ? ` (${entityLabel(e)})` : "";
    return (SECTIONS[e] ?? []).map((s) => ({ value: s.value, label: `${s.label}${suffix}` }));
  });
  const dlCandidates: ConditionCandidate[] = singleEntity
    ? allFields.filter((f) => f.entityTypes.includes(singleEntity)).map((f) => ({ key: f.key, label: f.label, fieldType: f.fieldType, options: f.options }))
    : [];

  function toggleEntity(value: string, checked: boolean) {
    setCheckedEntities((cur) => {
      const next = new Set(cur);
      if (checked) next.add(value);
      else next.delete(value);
      return next;
    });
  }

  const needsOptions = fieldType === "select" || fieldType === "multiselect";
  const detailsValid =
    label.trim() !== "" &&
    checkedEntityList.length > 0 &&
    (!needsOptions || optionsText.split(",").some((o) => o.trim() !== ""));
  const canProceed = step === 2 ? detailsValid : true;

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (step < STEPS.length) return; // Enter key on an earlier step shouldn't skip ahead
    onSubmit(new FormData(e.currentTarget));
  }

  const showIf = (n: number): React.CSSProperties => (step === n ? {} : { display: "none" });

  return (
    <form onSubmit={submit} style={{ padding: 18, borderBottom: "1px solid var(--hair)", display: "grid", gap: 18 }}>
      <StepProgress step={step} />

      {/* Step 1 — Choose the field type */}
      <div style={showIf(1)}>
        <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 2 }}>Choose the field type</div>
        <div style={{ fontSize: 11.5, color: "var(--t55)", marginBottom: 12 }}>Pick what kind of value this field will hold — this can&rsquo;t be changed later without recreating the field.</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 10 }}>
          {TYPES.map((t) => (
            <TypeCard key={t.value} t={t} selected={fieldType === t.value} onSelect={() => setFieldType(t.value)} />
          ))}
        </div>
        <input type="hidden" name="fieldType" value={fieldType} />
      </div>

      {/* Step 2 — Enter the details */}
      <div style={{ display: step === 2 ? "grid" : "none", gap: 16 }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 2 }}>Enter the details</div>
          <div style={{ fontSize: 11.5, color: "var(--t55)" }}>
            You picked <b style={{ color: "var(--text)" }}>{chosenType.label}</b>.{" "}
            <button type="button" onClick={() => setStep(1)} style={{ background: "none", border: "none", padding: 0, color: "var(--p)", fontSize: 11.5, cursor: "pointer", textDecoration: "underline" }}>
              Change type
            </button>
          </div>
        </div>

        <fieldset className="field" style={{ border: "none", margin: 0, padding: 0 }}>
          <legend style={{ border: "none", margin: 0, padding: 0, display: "block", fontSize: 11, fontWeight: 600, color: "var(--t72)" }}>
            Applies to<span className="req"> *</span>
          </legend>
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap", padding: "4px 0" }}>
            {OBJECTS.map((o) => (
              <label key={o.value} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                <input type="checkbox" name={`entity_${o.value}`} checked={checkedEntities.has(o.value)} onChange={(e) => toggleEntity(o.value, e.target.checked)} />
                {o.label}
              </label>
            ))}
          </div>
          {checkedEntityList.length === 0 && <span style={{ fontSize: 10.5, color: "var(--t40)" }}>Pick at least one object.</span>}
        </fieldset>

        <div className="field">
          <label htmlFor="f-label">Field label<span className="req"> *</span></label>
          <input id="f-label" name="label" placeholder="Budget" value={label} onChange={(e) => setLabel(e.target.value)} required />
          <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 3 }}>
            Stored internally as <code style={{ fontFamily: "var(--mono)" }}>{slugifyPreview(label || "…")}</code>
          </span>
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
          <input type="checkbox" name="required" />
          Required
        </label>

        {(fieldType === "select" || fieldType === "multiselect") && (
          <div className="field">
            <label htmlFor="f-options">Options (comma-separated)<span className="req"> *</span></label>
            <input id="f-options" name="options" placeholder="Small, Medium, Large" value={optionsText} onChange={(e) => setOptionsText(e.target.value)} />
          </div>
        )}

        {fieldType === "lookup" && (
          <div className="field" style={{ maxWidth: 260 }}>
            <label htmlFor="f-lookup-entity">Links to</label>
            <Select id="f-lookup-entity" name="lookupEntityType" defaultValue="" options={[{ value: "", label: "Pick an object…" }, ...LOOKUP_TARGETS.map((t) => ({ value: t.value, label: t.label }))]} />
          </div>
        )}

        {(fieldType === "select" || fieldType === "multiselect") && (
          <DependsOnEditor singleEntity={singleEntity} allFields={allFields} optionsText={optionsText} initial={null} />
        )}

        {(fieldType === "text" || fieldType === "textarea") && (
          <div className="field" style={{ maxWidth: 220 }}>
            <label htmlFor="f-maxlen">Max characters (optional)</label>
            <input id="f-maxlen" name="maxLength" type="number" min={1} placeholder="255" />
          </div>
        )}

        {(fieldType === "number" || fieldType === "currency" || fieldType === "percent") && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 12, maxWidth: fieldType === "percent" ? 440 : 300 }}>
            <div className="field">
              <label htmlFor="f-min">Min (optional)</label>
              <input id="f-min" name="min" type="number" />
            </div>
            <div className="field">
              <label htmlFor="f-max">Max (optional)</label>
              <input id="f-max" name="max" type="number" />
            </div>
            {fieldType === "percent" && (
              <div className="field">
                <label htmlFor="f-decimals">Decimal places (optional)</label>
                <input id="f-decimals" name="decimalPlaces" type="number" min={0} max={10} placeholder="0" />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Step 3 — Visible to (this app's field-level-security equivalent) */}
      <div style={showIf(3)}>
        <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 2 }}>Establish who can see it</div>
        <div style={{ fontSize: 11.5, color: "var(--t55)", marginBottom: 12 }}>Below this role, the field is hidden entirely — on the record page and in any form, not just greyed out.</div>
        <div className="field" style={{ maxWidth: 260 }}>
          <label htmlFor="f-minrole">Visible to</label>
          <Select id="f-minrole" name="minRole" defaultValue="" options={VISIBLE_TO} />
        </div>
      </div>

      {/* Step 4 — Placement (this app's page-layout equivalent) */}
      <div style={showIf(4)}>
        <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 2 }}>Add it to the record page</div>
        <div style={{ fontSize: 11.5, color: "var(--t55)", marginBottom: 12 }}>Which card this field shows on, and where within it.</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12 }}>
          <div className="field">
            <label htmlFor="f-section">Section</label>
            <Select
              id="f-section"
              name="section"
              defaultValue=""
              disabled={sectionOptions.length === 0}
              options={[{ value: "", label: "Additional details (default)" }, ...sectionOptions.map((s) => ({ value: s.value, label: s.label }))]}
            />
            <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 3 }}>
              {sectionOptions.length === 0 ? "No cards to pick from yet — falls to Additional details." : "Leave as Additional details if unsure."}
            </span>
          </div>
          <div className="field">
            <label htmlFor="f-position">Position</label>
            <input id="f-position" name="position" type="number" placeholder="Auto" />
          </div>
        </div>
      </div>

      {/* Step 5 — Advanced (optional; no Salesforce new-field-wizard equivalent) */}
      <div style={showIf(5)}>
        <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 2 }}>Advanced (optional)</div>
        <div style={{ fontSize: 11.5, color: "var(--t55)", marginBottom: 12 }}>Show this field only when other conditions on the record hold. No conditions = always show.</div>
        {singleEntity ? (
          <>
            <ConditionTreeEditor candidates={dlCandidates} value={dlTree} onChange={setDlTree} />
            <input type="hidden" name="dynamicLogic" value={dlTree ? JSON.stringify(dlTree) : ""} />
          </>
        ) : (
          <span style={{ fontSize: 10.5, color: "var(--t40)" }}>Only available when this field applies to exactly one object.</span>
        )}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
        <button type="button" className="pillbtn" onClick={step === 1 ? onCancel : () => setStep((s) => s - 1)} disabled={pending}>
          {step === 1 ? "Cancel" : "Back"}
        </button>
        {step < STEPS.length ? (
          <button type="button" className="pillbtn dark" onClick={() => setStep((s) => s + 1)} disabled={!canProceed}>
            Next
          </button>
        ) : (
          <button type="submit" className="pillbtn dark" disabled={pending}>
            {pending ? "Saving…" : "Create field"}
          </button>
        )}
      </div>
    </form>
  );
}

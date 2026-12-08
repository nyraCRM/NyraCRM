/* Shared field-config shape + renderer — extracted from components/deals/NewRecord.tsx so both
   that (kept, Enrich-only) full-form modal and the inline per-card editors (EditableCard.tsx)
   render the exact same input types the same way. */
import { Select } from "./Select";
import { LookupPicker } from "./LookupField";

export type Opt = { value: string; label: string };
export type FieldCfg = {
  name: string;
  label: string;
  type?:
    | "text" | "email" | "number" | "select" | "checkbox" | "date" | "url" | "textarea" | "multiselect" | "currency"
    | "percent" | "phone" | "datetime" | "time" | "lookup";
  required?: boolean;
  full?: boolean;
  placeholder?: string;
  options?: Opt[];
  maxLength?: number;
  /** "lookup" only — which object type this field links to (lead/account/contact/opportunity). */
  lookupEntityType?: string;
  /** Pre-fill for an edit form (text/select/number/date/url/textarea/currency); ignored for
   *  checkbox (use defaultChecked) and multiselect (use defaultValues). */
  defaultValue?: string;
  defaultChecked?: boolean;
  /** multiselect only — every currently-checked option value. */
  defaultValues?: string[];
  /** e.g. a "Created date" field that only Admins may change — disabled inputs never submit a
   *  value, so this is a real client-side gate, not just cosmetic (the server re-checks too). */
  disabled?: boolean;
  hint?: string;
};

export function FieldInput({ f }: { f: FieldCfg }) {
  if (f.type === "checkbox") {
    return (
      <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <input type="checkbox" id={f.name} name={f.name} defaultChecked={f.defaultChecked} disabled={f.disabled} />
        {f.label}
        {f.required && <span className="req"> *</span>}
      </label>
    );
  }
  if (f.type === "multiselect") {
    const checked = new Set(f.defaultValues ?? []);
    return (
      <div className={"field" + (f.full ? " full" : "")}>
        <label>
          {f.label}
          {f.required && <span className="req"> *</span>}
        </label>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "2px 0" }}>
          {(f.options ?? []).map((o) => (
            <label key={o.value} style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13, fontWeight: 400 }}>
              <input type="checkbox" name={f.name} value={o.value} defaultChecked={checked.has(o.value)} disabled={f.disabled} />
              {o.label}
            </label>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className={"field" + (f.full ? " full" : "")}>
      <label htmlFor={f.name}>
        {f.label}
        {f.required && <span className="req"> *</span>}
      </label>
      {f.type === "select" ? (
        <Select
          id={f.name}
          name={f.name}
          defaultValue={f.defaultValue ?? f.options?.[0]?.value ?? ""}
          disabled={f.disabled}
          options={(f.options ?? []).map((o) => ({ value: o.value, label: o.label || "—" }))}
        />
      ) : f.type === "lookup" ? (
        <LookupPicker
          name={f.name}
          entityType={f.lookupEntityType ?? "lead"}
          defaultValue={f.defaultValue}
          required={f.required}
          disabled={f.disabled}
        />
      ) : f.type === "textarea" ? (
        <textarea
          id={f.name}
          name={f.name}
          required={f.required}
          maxLength={f.maxLength}
          placeholder={f.placeholder}
          defaultValue={f.defaultValue}
          disabled={f.disabled}
        />
      ) : (
        <input
          id={f.name}
          name={f.name}
          type={
            f.type === "date"
              ? "date"
              : f.type === "datetime"
                ? "datetime-local"
                : f.type === "time"
                  ? "time"
                  : f.type === "url"
                    ? "url"
                    : f.type === "email"
                      ? "email"
                      : f.type === "phone"
                        ? "tel"
                        : "text"
          }
          inputMode={f.type === "number" || f.type === "currency" || f.type === "percent" ? "decimal" : undefined}
          required={f.required}
          maxLength={f.maxLength}
          placeholder={f.placeholder}
          defaultValue={f.defaultValue}
          disabled={f.disabled}
        />
      )}
      {f.hint && <span style={{ fontSize: 10.5, color: "var(--t55)", marginTop: 3 }}>{f.hint}</span>}
    </div>
  );
}

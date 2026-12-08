"use client";
/* Shared between FieldsAdmin.tsx (the fields table + edit/promote form) and AddFieldWizard.tsx
   (the Salesforce-style "New Custom Field" wizard, create-only) — one source of truth for the
   object/type/section/role vocabulary and the DependsOn picker, instead of two copies that could
   drift apart. Mirrors lib/db/custom-fields.ts's server-side lists by hand (not imported — that
   module pulls in drizzle-orm/schema.ts, server-only weight neither of these "use client"
   components should bundle); keep in sync by hand if the server-side lists change. */
import { useState } from "react";
import { Select } from "@/components/crm/Select";
import type { ConditionGroup, LegacyDynamicLogic } from "@/lib/logic/condition-tree";

export const OBJECTS = [
  { value: "lead", label: "Leads" },
  { value: "account", label: "Accounts" },
  { value: "contact", label: "Contacts" },
  { value: "opportunity", label: "Opportunities" },
  { value: "product", label: "Products" },
  { value: "document", label: "Documents" },
] as const;

/** Superset of the old plain {value,label} list — icon+blurb power the wizard's Step 1 picker;
 *  FieldsAdmin's existing edit-form <Select> just ignores the extra keys. */
export const TYPES = [
  { value: "text", label: "Text", icon: "text", blurb: "A short line of text, up to 255 characters." },
  { value: "textarea", label: "Long text", icon: "note", blurb: "A paragraph or more of plain text." },
  { value: "number", label: "Number / Amount", icon: "hash", blurb: "A whole or decimal number." },
  { value: "currency", label: "Currency", icon: "dollar", blurb: "A monetary amount, shown with a currency symbol." },
  { value: "percent", label: "Percent", icon: "percent", blurb: "A number shown with a % sign." },
  { value: "checkbox", label: "Checkbox", icon: "check", blurb: "A true/false toggle — checked or unchecked." },
  { value: "select", label: "Dropdown", icon: "list", blurb: "Pick exactly one value from a list you define." },
  { value: "multiselect", label: "Multi-select", icon: "list", blurb: "Pick one or more values from a list you define." },
  { value: "date", label: "Date", icon: "calendar", blurb: "A calendar date, no time." },
  { value: "datetime", label: "Date/Time", icon: "calendar", blurb: "A calendar date with a time." },
  { value: "time", label: "Time", icon: "clock", blurb: "A time of day, no date." },
  { value: "url", label: "URL", icon: "link", blurb: "A web address." },
  { value: "email", label: "Email", icon: "mail", blurb: "An email address, validated on save." },
  { value: "phone", label: "Phone", icon: "phone", blurb: "A phone number, formatted automatically." },
  { value: "lookup", label: "Lookup (link to another record)", icon: "target", blurb: "Points to a record on another object." },
] as const;

// Lookup fields can only target objects with a detail page + search entry — OBJECTS' first four
// entries (lead/account/contact/opportunity come before product/document there).
export const LOOKUP_TARGETS = OBJECTS.slice(0, 4);

/** Mirrors lib/db/custom-fields.ts's SECTIONS_BY_ENTITY. */
export const SECTIONS: Record<string, { value: string; label: string }[]> = {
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


export type AdminFieldDef = {
  id: string;
  key: string;
  label: string;
  fieldType: string;
  options: string[] | null;
  validation: { maxLength?: number; min?: number; max?: number; decimalPlaces?: number } | null;
  required: boolean;
  entityTypes: string[];
  section: string | null;
  position: number;
  dynamicLogic: LegacyDynamicLogic | ConditionGroup | null;
  minRole: string | null;
  lookupConfig: { entityType: string } | null;
  dependsOn: { controllingKey: string; valueMap: Record<string, string[]> } | null;
};

/** Mirrors lib/auth/constants.ts's ROLES ordering. Everyone below "Member" (i.e. Read-only) has no
 *  meaningfully-different minRole from null/"everyone", so it's left off this picker — a field
 *  either has no gate or gates at Member+. */
export const VISIBLE_TO: { value: string; label: string }[] = [
  { value: "", label: "Everyone (default)" },
  { value: "Member", label: "Member and up" },
  { value: "Manager", label: "Manager and up" },
  { value: "Admin", label: "Admin only" },
];

export type DiscoveredField = {
  key: string;
  entityType: string;
  sampleValue: string;
  recordCount: number;
};

export function humanizeKey(key: string): string {
  const spaced = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim();
  return spaced.split(/\s+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

/** Client-side preview only, mirroring lib/db/custom-fields.ts's slugify() exactly — the server
 *  re-derives the real key from `label` the same way on save, this just shows what to expect
 *  before submitting (a field's key can't be typed directly, only derived from its label). */
export function slugifyPreview(label: string): string {
  return (
    label
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "field"
  );
}

/** M157 Phase 7 — "when the controlling field is X, only offer these of my own options." Only
 *  meaningful for a select/multiselect field on exactly one object. Serializes to a hidden
 *  `dependsOn` JSON input, same transport ConditionTreeEditor's `dynamicLogic` hidden input
 *  already uses — parsed leniently by parseFieldDefForm, re-validated server-side by
 *  validateFieldDefInput's sanitizeDependsOn (the real source of truth). */
export function DependsOnEditor({
  singleEntity,
  allFields,
  selfId,
  optionsText,
  initial,
}: {
  singleEntity: string | null;
  allFields: AdminFieldDef[];
  selfId?: string;
  optionsText: string;
  initial: { controllingKey: string; valueMap: Record<string, string[]> } | null;
}) {
  const candidates = singleEntity
    ? allFields.filter(
        (f) => f.entityTypes.includes(singleEntity) && (f.fieldType === "select" || f.fieldType === "checkbox") && f.id !== selfId
      )
    : [];
  const [controllingKey, setControllingKey] = useState(initial?.controllingKey ?? "");
  const [valueMap, setValueMap] = useState<Record<string, string[]>>(initial?.valueMap ?? {});

  if (!singleEntity) {
    return (
      <div className="field">
        <label>Depends on (optional)</label>
        <span style={{ fontSize: 10.5, color: "var(--t40)" }}>Only available when this field applies to exactly one object.</span>
      </div>
    );
  }

  const myOptions = optionsText.split(",").map((o) => o.trim()).filter(Boolean);
  const controller = candidates.find((f) => f.key === controllingKey);
  const controllerValues = controller ? (controller.fieldType === "checkbox" ? ["true", "false"] : controller.options ?? []) : [];
  const payload = controllingKey ? { controllingKey, valueMap } : null;

  function toggle(controllerValue: string, myOption: string) {
    setValueMap((cur) => {
      const set = new Set(cur[controllerValue] ?? []);
      if (set.has(myOption)) set.delete(myOption);
      else set.add(myOption);
      return { ...cur, [controllerValue]: [...set] };
    });
  }

  return (
    <div className="field">
      <label htmlFor="f-depends-on-key">Depends on (optional)</label>
      <Select
        id="f-depends-on-key"
        value={controllingKey}
        onChange={setControllingKey}
        options={[{ value: "", label: "No dependency" }, ...candidates.map((f) => ({ value: f.key, label: f.label }))]}
      />
      {controllingKey && myOptions.length > 0 && (
        <div style={{ overflowX: "auto", marginTop: 8 }}>
          <table style={{ borderCollapse: "collapse", fontSize: 12 }}>
            <thead>
              <tr>
                <th style={{ padding: "4px 8px", textAlign: "left" }}>When {controller?.label ?? "controlling field"} is…</th>
                {myOptions.map((o) => (
                  <th key={o} style={{ padding: "4px 8px", fontWeight: 500 }}>
                    {o}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {controllerValues.map((cv) => (
                <tr key={cv} style={{ borderTop: "1px solid var(--hair)" }}>
                  <th scope="row" style={{ padding: "4px 8px", fontWeight: 400, textAlign: "left" }}>{cv}</th>
                  {myOptions.map((o) => (
                    <td key={o} style={{ padding: "4px 8px", textAlign: "center" }}>
                      <input
                        type="checkbox"
                        checked={(valueMap[cv] ?? []).includes(o)}
                        onChange={() => toggle(cv, o)}
                        aria-label={`Allow "${o}" when ${controller?.label ?? "controlling field"} is "${cv}"`}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <input type="hidden" name="dependsOn" value={payload ? JSON.stringify(payload) : ""} />
      <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 6, display: "block" }}>
        {candidates.length === 0
          ? "No same-object dropdown/checkbox field to depend on yet."
          : "Pick a same-object dropdown/checkbox field, then check which of this field's own options are allowed for each of its values."}
      </span>
    </div>
  );
}

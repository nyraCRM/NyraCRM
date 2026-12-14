/* The read-only grid for a record's admin-defined custom fields — renders every field assigned to
   this object type (Admin → Fields), not just the ones this particular record happens to have a
   value for, so it's obvious what's missing, not just what's filled in.

   The one card passed `entityFieldDefs` (Additional details) also surfaces any OTHER key present
   in `values` that isn't backed by a Field Def at all — a
   Lemlist custom CSV column or enrichment field lands in customFields on import (lib/lemlist/
   client.ts's `extra`), but an admin has to explicitly assign a matching Field Def before it's
   "official"; without this fallback that data would sit in the database forever, genuinely
   invisible. `excludeKeys` is for the handful of keys a page already shows via its own dedicated
   UI (e.g. Lead's phone/linkedin) so they don't also show up here as unlabeled extras.

   `systemFields` (Created Date / Created By / Activity) are the one thing every object type has
   in common regardless of its own admin-defined fields — real typed columns, not customFields
   JSONB, so they can't flow through the fieldDefs/values mechanism above. Every detail page passes
   its own three via this prop; render first, always visible (never dropped by the "nothing to
   show" early-return).

   Deliberately owns no card chrome of its own (no title, no `.card`/`.card-h`) — every caller
   wraps this in components/crm/EditableCard.tsx, which supplies the outer card, the title, and the
   edit toggle; this component is purely EditableCard's read-only `children` for the "Additional
   details" bubble on every object. */
import type { FieldDef } from "./CustomFieldInputs";
import { formatPhoneDisplay } from "@/lib/leads/phone";
import { fmtDateTime } from "@/lib/format-date";
import { LookupValue } from "./LookupField";

export type SystemField = { label: string; value: string };

export function EmailAddress({ address }: { address: string }) {
  const split = address.lastIndexOf("@") + 1;
  return <>{address.slice(0, split)}<wbr />{address.slice(split)}</>;
}

/** Type-aware read-only rendering for one field def's value — plain String() was the only
 *  behavior before M126's four new field types; url/multiselect/currency each read badly as a
 *  raw string (an unclickable link, a JS array's toString, an unformatted number). `validation`
 *  is only consulted for percent's `decimalPlaces`; `lookupConfig` (M157 Phase 6) for which
 *  object type a "lookup" value's id resolves against. */
function renderValue(
  fieldType: string,
  value: unknown,
  validation?: { decimalPlaces?: number } | null,
  lookupConfig?: { entityType: string } | null
): React.ReactNode {
  if (fieldType === "url" && typeof value === "string") {
    return (
      <a href={value} target="_blank" rel="noreferrer" style={{ color: "var(--p)" }}>
        {value.replace(/^https?:\/\//, "")}
      </a>
    );
  }
  if (fieldType === "email" && typeof value === "string") {
    return (
      <a href={`mailto:${value}`} style={{ color: "var(--p)" }}>
        <EmailAddress address={value} />
      </a>
    );
  }
  if (fieldType === "multiselect" && Array.isArray(value)) {
    return value.join(", ");
  }
  if (fieldType === "currency" && typeof value === "number") {
    return value.toLocaleString("en-US");
  }
  if (fieldType === "percent" && typeof value === "number") {
    const places = validation?.decimalPlaces;
    return `${places != null ? value.toFixed(places) : value}%`;
  }
  if (fieldType === "phone" && typeof value === "string") {
    return formatPhoneDisplay(value);
  }
  if (fieldType === "datetime" && typeof value === "string") {
    return fmtDateTime(value);
  }
  if (fieldType === "lookup" && typeof value === "string" && lookupConfig) {
    return <LookupValue id={value} entityType={lookupConfig.entityType} />;
  }
  return typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
}

function humanizeKey(key: string): string {
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  return spaced
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export default function CustomFieldsCard({
  fieldDefs,
  values,
  excludeKeys,
  systemFields,
  padding = "16px 18px",
  bare = false,
  entityFieldDefs,
}: {
  fieldDefs: FieldDef[];
  values: Record<string, unknown> | null | undefined;
  /** Keys already shown elsewhere on the page (a dedicated typed field) — excluded from both the
   *  assigned-fields list (callers already do this before passing fieldDefs) and the extras below. */
  excludeKeys?: Set<string>;
  /** Created Date / Created By / Activity — see the file header comment. Always rendered first,
   *  regardless of whether this object has any admin-defined fields or custom-field extras. */
  systemFields?: SystemField[];
  padding?: string;
  /** Render only the field cells (no grid wrapper) so a caller can flow them into its own
   *  .fieldgrid beside its core fields — nesting a whole grid in one cell squashed every custom
   *  field into a single narrow column. */
  bare?: boolean;
  /** Opt-in for unassigned keys (see header). Every field def on this entity, unfiltered by role —
   *  a key owned by a field on another card, or one this viewer's role hides, is never an "extra".
   *  Omitted everywhere but Additional details, so other cards show only their own fields. */
  entityFieldDefs?: FieldDef[];
}) {
  const definedKeys = new Set([...fieldDefs, ...(entityFieldDefs ?? [])].map((f) => f.key));
  const extraEntries = Object.entries(entityFieldDefs ? values ?? {} : {}).filter(
    ([key, value]) =>
      !definedKeys.has(key) &&
      !excludeKeys?.has(key) &&
      value !== undefined &&
      value !== null &&
      value !== ""
  );
  if (!systemFields?.length && fieldDefs.length === 0 && extraEntries.length === 0) {
    if (bare) return null;
    return <div style={{ padding: "4px 2px", fontSize: 12, color: "var(--t55)" }}>Nothing here yet.</div>;
  }

  const cells = (
    <>
      {systemFields?.map((f) => (
        <div key={f.label} className="fld">
          <div
            title={f.label}
            className="fld-l"
          >
            {f.label}
          </div>
          <div className="fld-v">{f.value}</div>
        </div>
      ))}
      {fieldDefs.map((f) => {
        const value = values?.[f.key];
        const empty = value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
        return (
          <div key={f.key} className="fld">
            <div
              title={f.label}
              className="fld-l"
            >
              {f.label}
            </div>
            <div className={empty ? "fld-v unset" : "fld-v"}>
              {empty ? "Not set" : renderValue(f.fieldType, value, f.validation, f.lookupConfig)}
            </div>
          </div>
        );
      })}
      {extraEntries.map(([key, value]) => (
        <div key={key} className="fld">
          <div
            title={humanizeKey(key)}
            className="fld-l"
          >
            {humanizeKey(key)}
          </div>
          <div className="fld-v">
            {typeof value === "boolean" ? (value ? "Yes" : "No") : String(value)}
          </div>
        </div>
      ))}
    </>
  );
  return bare ? cells : <div className="fieldgrid" style={{ padding }}>{cells}</div>;
}

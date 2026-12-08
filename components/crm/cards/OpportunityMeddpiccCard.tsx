/* Read-only body of the Opportunity "MEDDPICC" card — see OpportunityOverviewCard.tsx's header
   comment for why this is extracted (shared between the live record page and the admin Layout
   designer's real-record preview). */
import Link from "next/link";
import CustomFieldsCard from "@/components/crm/CustomFieldsCard";
import type { FieldDef } from "@/components/crm/CustomFieldInputs";

export type MeddpiccRow = {
  label: string;
  value: string | null | undefined;
  contactId: string | null;
  kind: "text" | "contact";
};

export default function OpportunityMeddpiccCard({
  rows,
  meddpiccFieldDefs,
  customFields,
}: {
  rows: MeddpiccRow[];
  meddpiccFieldDefs: FieldDef[];
  customFields: Record<string, unknown> | null | undefined;
}) {
  return (
    <div className="card-b fieldgrid">
      {rows.map((f, i) => (
        <div className="fld" key={i}>
          <div className="fld-l">{f.label}</div>
          {f.value && f.contactId ? (
            <Link href={`/d/contacts/${f.contactId}`} className="fld-v" style={{ display: "block" }}>
              {f.value}
            </Link>
          ) : (
            <div className={f.value ? "fld-v" : "fld-v unset"}>{f.value || "Not set"}</div>
          )}
        </div>
      ))}
      <CustomFieldsCard fieldDefs={meddpiccFieldDefs} values={customFields} bare />
    </div>
  );
}

/* Read-only body of the Opportunity "Commercial" card — see OpportunityOverviewCard.tsx's header
   comment for why this is extracted. Money chain/MSA stay derived read-only links here, same as
   on the live page — only admin-assigned extra fields (below) are ever editable on this card. */
import Link from "next/link";
import { DocChip } from "@/components/crm/primitives";
import CustomFieldsCard from "@/components/crm/CustomFieldsCard";
import type { FieldDef } from "@/components/crm/CustomFieldInputs";
import OpportunityProductsPicker from "@/components/deals/OpportunityProductsPicker";

type Result = { ok: true; message?: string } | { ok: false; error: string };
type ProductOption = { id: string; sku: string; name: string };

export default function OpportunityCommercialCard({
  opportunityId,
  docStatus,
  docNo,
  msa,
  msaMeta,
  commercialFieldDefs,
  customFields,
  selectedProducts,
  availableProducts,
  productsEditable,
  onSaveProducts,
}: {
  opportunityId: string;
  docStatus: string | null | undefined;
  docNo: string | null | undefined;
  msa: { status: string; docNo: string } | null | undefined;
  msaMeta: Record<string, string>;
  commercialFieldDefs: FieldDef[];
  customFields: Record<string, unknown> | null | undefined;
  /** M169 — items 9-10: multi-product tag set, a real relation not a custom field. */
  selectedProducts: ProductOption[];
  availableProducts: ProductOption[];
  productsEditable: boolean;
  onSaveProducts: (opportunityId: string, productIds: string[]) => Promise<Result>;
}) {
  return (
    <div className="card-b fieldgrid">
      <div className="fld">
        <div className="fld-l">Money chain</div>
        {docStatus ? (
          <Link href="/d/quote" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <DocChip d={docStatus} /> <span style={{ fontFamily: "var(--mono)", fontSize: 11, color: "var(--t55)" }}>{docNo}</span>
          </Link>
        ) : (
          <div className="fld-v unset">No quote yet — value is estimated.</div>
        )}
      </div>
      <div className="fld">
        <div className="fld-l">Contract (MSA)</div>
        {msa ? (
          <Link href="/d/msas" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <span className="dot" style={{ background: msaMeta[msa.status] }} />
            <span style={{ fontFamily: "var(--mono)", fontSize: 11 }}>{msa.docNo}</span>
            <span style={{ fontSize: 11, color: "var(--t55)" }}>{msa.status}</span>
          </Link>
        ) : (
          <div className="fld-v unset">No MSA on this opportunity.</div>
        )}
      </div>
      <div className="fld" style={{ gridColumn: "1 / -1" }}>
        <OpportunityProductsPicker
          opportunityId={opportunityId}
          selected={selectedProducts}
          available={availableProducts}
          editable={productsEditable}
          onSave={onSaveProducts}
        />
      </div>
      <CustomFieldsCard fieldDefs={commercialFieldDefs} values={customFields} bare />
    </div>
  );
}

/* Read-only body of the Opportunity "Overview" card — extracted from app/d/opportunities/[id]/
   page.tsx so the admin Layout designer (RecordLayoutDesigner) can render the exact same content
   when previewing a real record, instead of a placeholder box. Pure/presentational: no data
   fetching, safe to import from either the live (server) page or the designer (client). */
import CustomFieldsCard from "@/components/crm/CustomFieldsCard";
import type { FieldDef } from "@/components/crm/CustomFieldInputs";
import { fmtDate } from "@/lib/format-date";

export default function OpportunityOverviewCard({
  name,
  value,
  estimated,
  sourceLabel,
  expectedCloseDate,
  isClosedLost,
  lossReason,
  nextStep,
  nextStepDue,
  overviewFieldDefs,
  customFields,
}: {
  name: string;
  value: string;
  estimated: boolean;
  sourceLabel: string | null | undefined;
  /** "YYYY-MM-DD" or null — drives the Forecast view (/d/forecast). */
  expectedCloseDate?: string | null;
  /** True once this opportunity's stage is the Closed Lost system stage — gates the Loss reason
   *  row below, which is meaningless on an open or won deal. */
  isClosedLost?: boolean;
  /** One of OPPORTUNITY_LOSS_REASONS or null — drives the Win Rate & Loss Reasons report
   *  (/d/reports). Only rendered when isClosedLost. */
  lossReason?: string | null;
  /** M169 — item 8. Editing this rolls the old value into the Timeline as a note (see
   *  app/d/actions.ts's updateOpportunityOverview) — that IS the "rolling history". */
  nextStep?: string | null;
  nextStepDue?: string | null;
  overviewFieldDefs: FieldDef[];
  customFields: Record<string, unknown> | null | undefined;
}) {
  return (
    <div className="card-b fieldgrid">
      <div className="fld">
        <div className="fld-l">Opportunity name</div>
        <div className="fld-v">{name}</div>
      </div>
      <div className="fld">
        <div className="fld-l">{estimated ? "Estimated value" : "Quoted value"}</div>
        <div className="fld-v">{value}</div>
      </div>
      <div className="fld">
        <div className="fld-l">Source</div>
        <div className={sourceLabel ? "fld-v" : "fld-v unset"}>
          {sourceLabel || "Not set"}
        </div>
      </div>
      <div className="fld">
        <div className="fld-l">Expected close date</div>
        <div className={expectedCloseDate ? "fld-v" : "fld-v unset"}>
          {expectedCloseDate ? fmtDate(expectedCloseDate) : "Not set"}
        </div>
      </div>
      <div className="fld">
        <div className="fld-l">Next step</div>
        <div className={nextStep ? "fld-v" : "fld-v unset"}>
          {nextStep || "Not set"}
          {nextStep && nextStepDue && <span style={{ color: "var(--t55)", fontWeight: 400 }}> · due {fmtDate(nextStepDue)}</span>}
        </div>
      </div>
      {isClosedLost && (
        <div className="fld">
          <div className="fld-l">Loss reason</div>
          <div className={lossReason ? "fld-v" : "fld-v unset"} style={lossReason ? { color: "var(--reddeep)" } : undefined}>
            {lossReason || "Not set — won't show up in Win Rate & Loss Reasons"}
          </div>
        </div>
      )}
      <CustomFieldsCard fieldDefs={overviewFieldDefs} values={customFields} bare />
    </div>
  );
}

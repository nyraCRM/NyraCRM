import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import ValidationRulesAdmin, { type AdminValidationRule } from "@/components/admin/ValidationRulesAdmin";
import { type ConditionCandidate } from "@/components/admin/ConditionTreeEditor";
import { authEnabled } from "@/lib/auth/config";
import { requireAdmin } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { listValidationRules } from "@/lib/db/validation-rules";
import { listFieldDefs } from "@/lib/db/custom-fields";
import {
  LEAD_TYPED_CANDIDATES,
  OPPORTUNITY_TYPED_CANDIDATES,
  ACCOUNT_TYPED_CANDIDATES,
  CONTACT_TYPED_CANDIDATES,
  buildConditionCandidates,
} from "@/lib/logic/record-facts";
import { ACCOUNT_LIFECYCLE_STATUSES } from "@/lib/crm-data";
import { listLeadStatuses } from "@/lib/data/leads";
import { listStages } from "@/lib/data/deals";

export const metadata = { title: "Admin · Validation — Nyra" };
export const dynamic = "force-dynamic";

export default async function AdminValidationPage() {
  if (!authEnabled()) {
    return (
      <>
        <Hero
          eyebrow={<>Validation <Sep /> no-code rules</>}
          lead="Keep the data"
          res="honest."
          stats="Block a save with a custom error when a condition doesn't hold. Available once the workspace is in production mode."
        />
        <div style={{ height: 20 }} />
        <div className="note">
          <Icon name="sparkles" />
          <span>
            The admin console is live in <b>production mode</b> only. Connect a database and set{" "}
            <code>SESSION_SECRET</code>, then sign in — validation rules appear here.
          </span>
        </div>
      </>
    );
  }

  await requireAdmin();
  const db = getDb();
  const [rules, leadStatuses, oppStages, leadFieldDefs, oppFieldDefs, accountFieldDefs, contactFieldDefs] = await Promise.all([
    listValidationRules(db) as Promise<AdminValidationRule[]>,
    listLeadStatuses(),
    listStages(),
    listFieldDefs(db, "lead"),
    listFieldDefs(db, "opportunity"),
    listFieldDefs(db, "account"),
    listFieldDefs(db, "contact"),
  ]);
  const statusesByEntity = {
    lead: leadStatuses.map((s) => s.label),
    opportunity: oppStages.map((s) => s.label),
    account: [...ACCOUNT_LIFECYCLE_STATUSES],
  };
  // Shared "typed candidates ∪ real custom field defs, with live status options" construction —
  // lib/logic/record-facts.ts's buildConditionCandidates, also used by
  // app/admin/workflows/page.tsx (extracted once Saved Views, M158, made it a third consumer).
  const conditionCandidatesByEntity: Record<string, ConditionCandidate[]> = {
    lead: buildConditionCandidates(LEAD_TYPED_CANDIDATES, leadFieldDefs, statusesByEntity.lead),
    opportunity: buildConditionCandidates(OPPORTUNITY_TYPED_CANDIDATES, oppFieldDefs, statusesByEntity.opportunity),
    account: buildConditionCandidates(ACCOUNT_TYPED_CANDIDATES, accountFieldDefs, statusesByEntity.account),
    contact: buildConditionCandidates(CONTACT_TYPED_CANDIDATES, contactFieldDefs, []),
  };

  return (
    <>
      <Hero
        eyebrow={<>Validation <Sep /> no-code rules</>}
        lead="Keep the data"
        res="honest."
        stats="Block a save with a custom error message when a condition doesn't hold — Close Date after Open Date, an Economic Buyer set before Proposal, whatever your process actually requires."
      />
      <div style={{ height: 18 }} />
      <ValidationRulesAdmin rules={rules} conditionCandidatesByEntity={conditionCandidatesByEntity} />
    </>
  );
}

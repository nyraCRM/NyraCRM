import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import WorkflowRulesAdmin, { type WorkflowFieldCandidate, type AdminWorkflowRule } from "@/components/admin/WorkflowRulesAdmin";
import { authEnabled } from "@/lib/auth/config";
import { requireAdmin } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { listWorkflowRules } from "@/lib/db/workflow-rules";
import { listFieldDefs } from "@/lib/db/custom-fields";
import { listDisqualifyReasons } from "@/lib/db/disqualify-reasons";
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

export const metadata = { title: "Admin · Workflows — Nyra" };
export const dynamic = "force-dynamic";

export default async function AdminWorkflowsPage() {
  if (!authEnabled()) {
    return (
      <>
        <Hero
          eyebrow={<>Workflows <Sep /> no-code rules</>}
          lead="Automate the"
          res="obvious stuff."
          stats="Notify a record's owner when it reaches a status. Available once the workspace is in production mode."
        />
        <div style={{ height: 20 }} />
        <div className="note">
          <Icon name="sparkles" />
          <span>
            The admin console is live in <b>production mode</b> only. Connect a database and set{" "}
            <code>SESSION_SECRET</code>, then sign in — workflow rules appear here.
          </span>
        </div>
      </>
    );
  }

  await requireAdmin();
  const db = getDb();
  const [rules, leadStatuses, oppStages, leadFieldDefs, oppFieldDefs, accountFieldDefs, contactFieldDefs, disqualifyReasonRows] = await Promise.all([
    listWorkflowRules(db) as Promise<AdminWorkflowRule[]>,
    listLeadStatuses(),
    listStages(),
    listFieldDefs(db, "lead"),
    listFieldDefs(db, "opportunity"),
    listFieldDefs(db, "account"),
    listFieldDefs(db, "contact"),
    listDisqualifyReasons(db),
  ]);
  const disqualifyReasons = disqualifyReasonRows.map((r) => ({ category: r.category, reason: r.reason, systemKey: r.systemKey }));
  const statusesByEntity = {
    lead: leadStatuses.map((s) => s.label),
    opportunity: oppStages.map((s) => s.label),
    // M135: Account's lifecycleStatus is a fixed set (no admin-configurable statuses table like
    // Lead/Opportunity have), so this is the one entry not sourced from a DB query. Contact has no
    // status concept at all — its rules can only use the no_activity trigger (see
    // WorkflowRulesAdmin.tsx), so it gets no entry here at all.
    account: [...ACCOUNT_LIFECYCLE_STATUSES],
  };
  // Defs-only (no typed candidates) — feeds the "update field" action's own target-field picker,
  // a narrower list than conditionCandidatesByEntity below.
  const fieldDefsByEntity = {
    lead: leadFieldDefs.map((d) => ({ key: d.key, label: d.label, fieldType: d.fieldType, options: d.options })),
    opportunity: oppFieldDefs.map((d) => ({ key: d.key, label: d.label, fieldType: d.fieldType, options: d.options })),
    account: accountFieldDefs.map((d) => ({ key: d.key, label: d.label, fieldType: d.fieldType, options: d.options })),
    contact: contactFieldDefs.map((d) => ({ key: d.key, label: d.label, fieldType: d.fieldType, options: d.options })),
  };
  // Shared "typed candidates ∪ real custom field defs, with live status options" construction —
  // lib/logic/record-facts.ts's buildConditionCandidates, also used by
  // app/admin/validation/page.tsx (extracted once Saved Views, M158, made it a third consumer).
  const conditionCandidatesByEntity: Record<string, WorkflowFieldCandidate[]> = {
    lead: buildConditionCandidates(LEAD_TYPED_CANDIDATES, leadFieldDefs, statusesByEntity.lead),
    opportunity: buildConditionCandidates(OPPORTUNITY_TYPED_CANDIDATES, oppFieldDefs, statusesByEntity.opportunity),
    account: buildConditionCandidates(ACCOUNT_TYPED_CANDIDATES, accountFieldDefs, statusesByEntity.account),
    contact: buildConditionCandidates(CONTACT_TYPED_CANDIDATES, contactFieldDefs, []),
  };

  return (
    <>
      <Hero
        eyebrow={<>Workflows <Sep /> no-code rules</>}
        lead="Automate the"
        res="obvious stuff."
        stats="When a record reaches a status, has gone quiet for a while, or its fields match some conditions — notify its owner, create a follow-up task, update one of its fields, or move a Lead's status (including disqualifying it with a real reason)."
      />
      <div style={{ height: 18 }} />
      <WorkflowRulesAdmin rules={rules} statusesByEntity={statusesByEntity} fieldDefsByEntity={fieldDefsByEntity} conditionCandidatesByEntity={conditionCandidatesByEntity} disqualifyReasons={disqualifyReasons} />
    </>
  );
}

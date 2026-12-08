import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import ApprovalProcessesAdmin, { type AdminApprovalProcess, type StageRoleOption } from "@/components/admin/ApprovalProcessesAdmin";
import { type ConditionCandidate } from "@/components/admin/ConditionTreeEditor";
import { authEnabled } from "@/lib/auth/config";
import { requireAdmin } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { listApprovalProcesses } from "@/lib/db/approvals";
import { listFieldDefs } from "@/lib/db/custom-fields";
import { OPPORTUNITY_TYPED_CANDIDATES, buildConditionCandidates } from "@/lib/logic/record-facts";
import { listStages } from "@/lib/data/deals";

export const metadata = { title: "Admin · Approvals — Nyra" };
export const dynamic = "force-dynamic";

export default async function AdminApprovalsPage() {
  if (!authEnabled()) {
    return (
      <>
        <Hero
          eyebrow={<>Approvals <Sep /> no-code sign-off</>}
          lead="Ask, don't"
          res="get refused."
          stats="Require a Manager's sign-off before a deal moves. Available once the workspace is in production mode."
        />
        <div style={{ height: 20 }} />
        <div className="note">
          <Icon name="sparkles" />
          <span>
            The admin console is live in <b>production mode</b> only. Connect a database and set{" "}
            <code>SESSION_SECRET</code>, then sign in — approval processes appear here.
          </span>
        </div>
      </>
    );
  }

  await requireAdmin();
  const db = getDb();
  const [processes, stages, oppFieldDefs] = await Promise.all([
    listApprovalProcesses(db),
    listStages(),
    listFieldDefs(db, "opportunity"),
  ]);

  // Keyed by systemRole, not label — a stage an admin renames must keep matching (see
  // approvalProcesses.toStageRole). Stages with no role can't be targeted, since there'd be
  // nothing rename-safe to store.
  const stageOptions: StageRoleOption[] = stages
    .filter((s) => s.systemRole)
    .map((s) => ({ value: s.systemRole as string, label: s.label }));

  const conditionCandidates: ConditionCandidate[] = buildConditionCandidates(
    OPPORTUNITY_TYPED_CANDIDATES,
    oppFieldDefs,
    stages.map((s) => s.label)
  );

  return (
    <>
      <Hero
        eyebrow={<>Approvals <Sep /> no-code sign-off</>}
        lead="Ask, don't"
        res="get refused."
        stats="A rep moving a deal into a gated stage raises a request instead of hitting a wall. The deal locks, any Manager or Admin decides, and the reason stays on the record."
      />
      <div style={{ height: 18 }} />
      <ApprovalProcessesAdmin
        processes={processes as AdminApprovalProcess[]}
        stageOptions={stageOptions}
        conditionCandidates={conditionCandidates}
      />
    </>
  );
}

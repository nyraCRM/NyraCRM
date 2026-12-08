import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import LeadStatusesAdmin, { type AdminLeadStatus } from "@/components/admin/LeadStatusesAdmin";
import DisqualifyReasonsAdmin, { type AdminDisqualifyReason } from "@/components/admin/DisqualifyReasonsAdmin";
import OpportunityStagesAdmin, { type AdminOpportunityStage } from "@/components/admin/OpportunityStagesAdmin";
import { authEnabled } from "@/lib/auth/config";
import { requireAdmin } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { listLeadStatusRows } from "@/lib/db/lead-statuses";
import { listDisqualifyReasons } from "@/lib/db/disqualify-reasons";
import { listStageRows } from "@/lib/db/opportunity-stages";

export const metadata = { title: "Admin · Pipeline — Nyra" };
export const dynamic = "force-dynamic";

export default async function AdminPipelinePage() {
  if (!authEnabled()) {
    return (
      <>
        <Hero
          eyebrow={<>Pipeline <Sep /> lead statuses</>}
          lead="Shape the"
          res="funnel."
          stats="Rename, recolor, reorder, and add lead statuses and disqualify reasons. Available once the workspace is in production mode."
        />
        <div style={{ height: 20 }} />
        <div className="note">
          <Icon name="sparkles" />
          <span>
            The admin console is live in <b>production mode</b> only. Connect a database and set{" "}
            <code>SESSION_SECRET</code>, then sign in — pipeline management appears here.
          </span>
        </div>
      </>
    );
  }

  await requireAdmin();
  const db = getDb();
  const [statusRows, reasonRows, stageRows] = await Promise.all([listLeadStatusRows(db), listDisqualifyReasons(db), listStageRows(db)]);
  const statuses: AdminLeadStatus[] = statusRows.map((r) => ({ id: r.id, label: r.label, color: r.color ?? "#969696", position: r.position, systemRole: r.systemRole }));
  const reasons: AdminDisqualifyReason[] = reasonRows.map((r) => ({ id: r.id, category: r.category, reason: r.reason, systemKey: r.systemKey }));
  const stages: AdminOpportunityStage[] = stageRows.map((r) => ({ id: r.id, label: r.label, color: r.color ?? "#969696", position: r.position, systemRole: r.systemRole, probability: r.probability }));

  return (
    <>
      <Hero
        eyebrow={<>Pipeline <Sep /> lead statuses</>}
        lead="Shape the"
        res="funnel."
        stats="Every status a lead can sit at — rename, recolor, and reorder freely, including the five the pipeline automation runs off (marked System below). Add your own for anything in between."
      />
      <div style={{ height: 18 }} />
      <LeadStatusesAdmin statuses={statuses} />
      <div style={{ height: 18 }} />
      <OpportunityStagesAdmin stages={stages} />
      <div style={{ height: 18 }} />
      <DisqualifyReasonsAdmin reasons={reasons} />
    </>
  );
}

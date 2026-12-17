import { IntegrationActions } from "@/components/crm/integrations/Actions";
import Link from "next/link";
import { Hero } from "@/components/crm/primitives";
import { TaskRows } from "@/components/crm/interactive";
import RevenueFunnel from "@/components/deals/RevenueFunnel";
import LeadStatsPanel, { ActiveLeadsByStatus } from "@/components/crm/LeadStatsPanel";
import { listTaskViews } from "@/lib/data/tasks";
import { getLeadsFunnel, getLeadConversionTrend } from "@/lib/data/leads";
import { hasDb } from "@/lib/db/client";

export const dynamic = "force-dynamic";

export default async function OutreachDashboard() {
  const [tasks, leadFunnel, conversionTrend] = await Promise.all([
    listTaskViews(),
    getLeadsFunnel(),
    getLeadConversionTrend(),
  ]);
  const dueTasks = tasks.filter((t) => !t.done && (t.bucket === "today" || t.bucket === "over"));
  const needToday = dueTasks.slice(0, 4);

  // Lead funnel's own terminal ("Converted") and per-stage dropped ("Disqualified") buckets
  // already carry everything the stats panel needs — no separate lead-list fetch required, same
  // trick DealStatsPanel's pipeline-by-stage bars use against getDealsFunnel().
  const convertedStage = leadFunnel.stages[leadFunnel.stages.length - 1];
  const converted = convertedStage?.label === "Converted" ? convertedStage.count : 0;
  const disqualified = leadFunnel.stages.reduce((s, st) => s + (st.dropped?.count ?? 0), 0);
  const active = leadFunnel.stages.reduce((s, st) => s + (st.pending?.count ?? 0), 0);
  const conversionRate = converted + disqualified > 0 ? Math.round((converted / (converted + disqualified)) * 100) : 0;

  return (
    <div className="dashboard-page">
      <Hero lead="Outreach" stats={<><b>{active}</b> active leads <span className="sep">·</span> <b>{converted}</b> converted <span className="sep">·</span> <b>{dueTasks.length}</b> tasks needing attention</>} actions={<IntegrationActions slot="dashboard" />} />


      <div className="dashboard-grid">
        <div>
          <RevenueFunnel data={leadFunnel} title="Lead funnel" valueToggle={false} emptyMessage="No leads yet." />
        </div>
        <div>
          <LeadStatsPanel
            conversionTrend={conversionTrend}
            converted={converted}
            disqualified={disqualified}
            active={active}
            conversionRate={conversionRate}
          />
        </div>
      </div>

      <div className="dashboard-grid">
        <div>
          <div className="card">
        <div className="card-h">
          <h2>Needs you today</h2>
          <div className="r">
            <Link href="/o/tasks" className="see">
              All tasks
            </Link>
          </div>
        </div>
        <div className="tasklist">
          <TaskRows tasks={needToday} persist={hasDb()} />
        </div>
      </div>
        </div>
        <div>
          <ActiveLeadsByStatus statusStages={leadFunnel.stages.filter((s) => s.label !== "Converted")} />
        </div>
      </div>
    </div>
  );
}

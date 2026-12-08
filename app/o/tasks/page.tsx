import { IntegrationActions } from "@/components/crm/integrations/Actions";
import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import { TaskRows } from "@/components/crm/interactive";
import NewTask from "@/components/crm/NewTask";
import { listTaskViews } from "@/lib/data/tasks";
import { hasDb } from "@/lib/db/client";

// Read per-request so auto-created + completed tasks show live.
export const dynamic = "force-dynamic";

export default async function TasksPage() {
  const otasks = await listTaskViews();
  const open = otasks.filter((t) => !t.done);
  const overdue = open.filter((t) => t.bucket === "over").length;
  const today = open.filter((t) => t.bucket === "today").length;
  const upcoming = open.filter((t) => t.bucket === "up").length;
  return (
    <>
      <Hero
        eyebrow={<>Tasks <Sep /> what needs you</>}
        lead="What needs you,"
        res="today."
        stats="Review assigned calls and follow-ups."
        actions={
          <>
            <IntegrationActions slot="tasks" />
            {hasDb() ? <NewTask /> : null}
          </>
        }
      />
      <div className="kpis">
        <div className="kpi" style={{ "--accent": "var(--red)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Overdue</span>
            <span className="kpi-ic"><Icon name="clock" /></span>
          </div>
          <div className="kpi-v">{overdue}</div>
          <div className="kpi-m">needs attention</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--yel)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Today</span>
            <span className="kpi-ic"><Icon name="check" /></span>
          </div>
          <div className="kpi-v">{today}</div>
          <div className="kpi-m">due today</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--p)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Upcoming</span>
            <span className="kpi-ic"><Icon name="calendar" /></span>
          </div>
          <div className="kpi-v">{upcoming}</div>
          <div className="kpi-m">on the horizon</div>
        </div>
      </div>
      <div style={{ height: 18 }} />
      <div className="card">
        <div className="tasklist" style={{ paddingBottom: 6 }}>
          <TaskRows tasks={otasks} grouped persist={hasDb()} searchable />
        </div>
      </div>
      {!hasDb() && (
        <div className="note">
          <Icon name="sparkles" />
          <span>
            Showing <b>demo tasks</b>. Connect a Postgres database (set <code>DATABASE_URL</code>)
            to save tasks and follow-ups here.
          </span>
        </div>
      )}
    </>
  );
}

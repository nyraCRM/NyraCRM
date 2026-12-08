import { Icon } from "@/components/crm/icons";
import { Hero } from "@/components/crm/primitives";
import { ReplyList } from "@/components/crm/interactive";
import { listReplyViews } from "@/lib/data/replies";
import { hasDb } from "@/lib/db/client";

// Read per-request so replies synced from lemlist show live; never queried at build.
export const dynamic = "force-dynamic";

export default async function RepliesPage() {
  const rows = await listReplyViews();
  const positive = rows.filter((r) => r.kind === "positive").length;
  const meetings = rows.filter((r) => r.kind === "meeting").length;
  const converted = rows.filter((r) => r.opportunityId).length;
  return (
    <>
      <Hero
        lead="Reply activity"
        stats="Review outreach replies, follow up with interested leads, and convert booked demos."
      />
      {rows.length > 0 && (
        <div className="kpis">
          <div className="kpi" style={{ "--accent": "var(--p)" } as React.CSSProperties}>
            <div className="kpi-top">
              <span className="kpi-l">Total replies</span>
              <span className="kpi-ic"><Icon name="mail" /></span>
            </div>
            <div className="kpi-v">{rows.length}</div>
            <div className="kpi-m">to action</div>
          </div>
          <div className="kpi" style={{ "--accent": "var(--mint)" } as React.CSSProperties}>
            <div className="kpi-top">
              <span className="kpi-l">Positive</span>
              <span className="kpi-ic"><Icon name="sparkles" /></span>
            </div>
            <div className="kpi-v">{positive}</div>
            <div className="kpi-m">ready to work</div>
          </div>
          <div className="kpi" style={{ "--accent": "var(--blue)" } as React.CSSProperties}>
            <div className="kpi-top">
              <span className="kpi-l">Meetings booked</span>
              <span className="kpi-ic"><Icon name="star" /></span>
            </div>
            <div className="kpi-v">{meetings}</div>
            <div className="kpi-m">via reply</div>
          </div>
          <div className="kpi" style={{ "--accent": "var(--pk)" } as React.CSSProperties}>
            <div className="kpi-top">
              <span className="kpi-l">Converted</span>
              <span className="kpi-ic"><Icon name="handshake" /></span>
            </div>
            <div className="kpi-v">{converted}</div>
            <div className="kpi-m">now opportunities</div>
          </div>
        </div>
      )}
      <div style={{ height: 18 }} />
      <div className="card">
        <div className="card-h">
          <h3>Replies to action</h3>
        </div>
        <div className="feed">
          <ReplyList replies={rows} searchable />
        </div>
      </div>
      {!hasDb() && (
        <div className="note">
          <Icon name="sparkles" />
          <span>
            Showing <b>demo replies</b>. Connect a Postgres database (set <code>DATABASE_URL</code>)
            to see replies logged on your leads.
          </span>
        </div>
      )}
      <div className="note">
        <Icon name="arrowright" />
        <span>
          <b>This is the handoff.</b> Converting a positive reply or booked demo creates an{" "}
          <b>Opportunity</b> and moves the relationship into <b>Deals</b> mode.
        </span>
      </div>
    </>
  );
}

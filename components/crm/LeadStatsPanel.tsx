/* Outreach dashboard's stats column, sitting beside the (60%-width) lead funnel — mirrors
   components/deals/DealStatsPanel.tsx exactly, unit-swapped for leads: a lead carries no monetary
   value the way an opportunity does, so every number here is a plain count, not £. Three stacked
   cards — Leads converted (a trend line by week, off lib/data/leads.ts's getLeadConversionTrend()),
   Lead outcomes (a Converted/Disqualified/Active donut with the conversion rate in the centre), and
   Active leads by status (a compact bar list, reusing getLeadsFunnel()'s own `pending` bucket per
   stage — no separate computation needed, same trick DealStatsPanel's stage bars use). Server
   component — nothing here is interactive. */
import type { FunnelStage, ArrTrend } from "@/lib/data/deals";

const RING_R = 46;
const RING_C = 2 * Math.PI * RING_R;

function DonutSegment({ frac, offset, color }: { frac: number; offset: number; color: string }) {
  if (frac <= 0) return null;
  const len = frac * RING_C;
  return (
    <circle
      cx="60" cy="60" r={RING_R} fill="none" stroke={color} strokeWidth="12"
      strokeDasharray={`${len} ${RING_C - len}`}
      strokeDashoffset={-offset * RING_C}
      strokeLinecap="butt"
    />
  );
}

function ConversionTrendChart({ trend }: { trend: ArrTrend }) {
  const W = 280, H = 84, padB = 16;
  const max = Math.max(1, ...trend.points.map((p) => p.value));
  const n = trend.points.length;
  const step = n > 1 ? W / (n - 1) : W;
  const xy = (i: number) => [i * step, (H - padB) - ((H - padB) * trend.points[i].value) / max] as const;

  if (n === 0) return null;
  const line = trend.points.map((_, i) => xy(i)).map(([x, y], i) => `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const area = `${line} L ${((n - 1) * step).toFixed(1)} ${H - padB} L 0 ${H - padB} Z`;
  const first = trend.points[0].weekStart.slice(5);
  const last = trend.points[n - 1].weekStart.slice(5);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ display: "block", width: "100%", height: "auto" }} preserveAspectRatio="xMidYMid meet">
      <defs>
        <linearGradient id="leadTrendFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--mint)" stopOpacity="0.35" />
          <stop offset="1" stopColor="var(--mint)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#leadTrendFill)" />
      <path d={line} fill="none" stroke="var(--mint)" strokeWidth="2" />
      <text x={2} y={H} fontSize="9.5" fill="var(--t40)">{first}</text>
      <text x={W - 2} y={H} fontSize="9.5" fill="var(--t40)" textAnchor="end">{last}</text>
    </svg>
  );
}

export default function LeadStatsPanel({
  conversionTrend,
  converted,
  disqualified,
  active,
  conversionRate,
}: {
  conversionTrend: ArrTrend;
  converted: number;
  disqualified: number;
  active: number;
  conversionRate: number;
}) {
  const decidedTotal = converted + disqualified;
  const convertedFrac = decidedTotal > 0 ? converted / decidedTotal : 0;
  const disqualifiedFrac = decidedTotal > 0 ? disqualified / decidedTotal : 0;

  return (
    <div className="dashboard-stats dashboard-stats-two">
      <div className="card">
        <div className="card-h">
          <h2>Leads converted</h2>
        </div>
        <div className="dashboard-card-body">
          <div style={{ fontSize: 26, fontWeight: 700, color: "var(--text)", fontFamily: "var(--mono)" }}>{conversionTrend.total}</div>
          <div style={{ fontSize: 11.5, color: "var(--t55)", marginTop: 2, marginBottom: 10 }}>
            leads converted · by week
          </div>
          {conversionTrend.total > 0 ? (
            <ConversionTrendChart trend={conversionTrend} />
          ) : (
            <div style={{ fontSize: 12, color: "var(--t40)", padding: "10px 0" }}>No converted leads yet.</div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-h">
          <h2>Lead outcomes</h2>
        </div>
        <div className="dashboard-card-body dashboard-outcomes">
          <div style={{ position: "relative", width: 120, height: 120, flex: "0 0 auto" }}>
            <svg width="120" height="120" style={{ transform: "rotate(-90deg)" }}>
              <circle cx="60" cy="60" r={RING_R} fill="none" stroke="var(--hair)" strokeWidth="12" />
              <DonutSegment frac={convertedFrac} offset={0} color="var(--mint)" />
              <DonutSegment frac={disqualifiedFrac} offset={convertedFrac} color="var(--red)" />
            </svg>
            <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
              <span style={{ fontSize: 19, fontWeight: 700, color: "var(--text)", fontFamily: "var(--mono)" }}>{conversionRate}%</span>
              <span style={{ fontSize: 9, color: "var(--t40)" }}>conversion</span>
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12.5 }}>
            <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <i style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--mint)", display: "inline-block" }} />
              Converted <b style={{ marginLeft: "auto", fontFamily: "var(--mono)" }}>{converted}</b>
            </span>
            <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <i style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--red)", display: "inline-block" }} />
              Disqualified <b style={{ marginLeft: "auto", fontFamily: "var(--mono)" }}>{disqualified}</b>
            </span>
            <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <i style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--org)", display: "inline-block" }} />
              Active <b style={{ marginLeft: "auto", fontFamily: "var(--mono)" }}>{active}</b>
            </span>
          </div>
        </div>
      </div>


    </div>
  );
}


export function ActiveLeadsByStatus({ statusStages }: { statusStages: FunnelStage[] }) {
  const maxStageCount = Math.max(1, ...statusStages.map((s) => s.pending?.count ?? 0));
  return (
      <div className="card">
        <div className="card-h">
          <h2>Active leads by status</h2>
        </div>
        <div className="dashboard-card-body">
          {statusStages.map((s) => {
            const count = s.pending?.count ?? 0;
            return (
              <div key={s.label} style={{ marginBottom: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4 }}>
                  <span style={{ color: "var(--t72)" }}>{s.label}</span>
                  <span style={{ fontFamily: "var(--mono)", color: "var(--text)", fontWeight: 600 }}>{count}</span>
                </div>
                <div className="bar">
                  <div className="fill" style={{ width: (count / maxStageCount) * 100 + "%", background: s.color }} />
                </div>
              </div>
            );
          })}
        </div>
      </div>
  );
}

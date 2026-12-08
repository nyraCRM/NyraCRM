/* Deals dashboard's stats column, sitting beside the (now 60%-width) RevenueFunnel — replaces the
   KPI tile row that used to sit above the funnel (Open pipeline / Weighted forecast / Won /
   Win rate / Stagnant). Direct ask, modeled on a reference screenshot: three stacked cards —
   Closed-Won ARR (a trend line by close week), Deal Outcomes (a Won/Lost/Open donut with the win
   rate in the centre), and Open pipeline by stage (a compact bar list — the same shape the old
   "Pipeline by stage" card showed before the funnel replaced it, just narrower). All three reuse
   data the page already computes/fetches (getDealsFunnel()'s own `pending` buckets for the stage
   bars, listOpps()'s won/lost/open split for the donut) plus one new fetch, getClosedWonArrTrend().
   Server component — nothing here is interactive, unlike RevenueFunnel's Count/Value toggle. */
import type { FunnelStage, ArrTrend, ClosedArrSummary } from "@/lib/data/deals";
import { moneyShort } from "@/lib/crm-data";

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

function ArrTrendChart({ trend }: { trend: ArrTrend }) {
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
        <linearGradient id="arrFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--mint)" stopOpacity="0.35" />
          <stop offset="1" stopColor="var(--mint)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#arrFill)" />
      <path d={line} fill="none" stroke="var(--mint)" strokeWidth="2" />
      <text x={2} y={H} fontSize="9.5" fill="var(--t40)">{first}</text>
      <text x={W - 2} y={H} fontSize="9.5" fill="var(--t40)" textAnchor="end">{last}</text>
    </svg>
  );
}

export default function DealStatsPanel({
  arrTrend,
  arrSummary,
  won,
  lost,
  open,
  winRate,
  currency,
}: {
  arrTrend: ArrTrend;
  /** M167 — quarter-to-date + fiscal-year-to-date Closed ARR, alongside the trailing-25-week
   *  trend above. Fiscal year boundaries come from the org's admin-configurable start month
   *  (default January = calendar year), Settings -> Fiscal year start. */
  arrSummary: ClosedArrSummary;
  won: number;
  lost: number;
  open: number;
  winRate: number;
  currency: string;
}) {
  const closedTotal = won + lost;
  const wonFrac = closedTotal > 0 ? won / closedTotal : 0;
  const lostFrac = closedTotal > 0 ? lost / closedTotal : 0;

  return (
    <div className="dashboard-stats dashboard-stats-two">
      <div className="card">
        <div className="card-h">
          <h2>Closed-Won ARR</h2>
        </div>
        <div className="dashboard-card-body">
          <div style={{ fontSize: 26, fontWeight: 700, color: "var(--text)", fontFamily: "var(--mono)" }}>{moneyShort(arrTrend.total, currency)}</div>
          <div style={{ fontSize: 11.5, color: "var(--t55)", marginTop: 2, marginBottom: 10 }}>
            {arrTrend.dealCount} deal{arrTrend.dealCount === 1 ? "" : "s"} won · ARR by close week
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 18, marginBottom: 12, fontSize: 11.5 }}>
            <span>
              <b style={{ fontFamily: "var(--mono)", fontSize: 14, color: "var(--text)" }}>{moneyShort(arrSummary.qtd, currency)}</b>
              <span style={{ color: "var(--t40)" }}> QTD · {arrSummary.qtdCount} deal{arrSummary.qtdCount === 1 ? "" : "s"}</span>
            </span>
            <span>
              <b style={{ fontFamily: "var(--mono)", fontSize: 14, color: "var(--text)" }}>{moneyShort(arrSummary.fytd, currency)}</b>
              <span style={{ color: "var(--t40)" }}> FYTD · {arrSummary.fytdCount} deal{arrSummary.fytdCount === 1 ? "" : "s"}</span>
            </span>
          </div>
          {arrTrend.total > 0 ? (
            <ArrTrendChart trend={arrTrend} />
          ) : (
            <div style={{ fontSize: 12, color: "var(--t40)", padding: "10px 0" }}>No closed-won deals yet.</div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-h">
          <h2>Deal outcomes</h2>
        </div>
        <div className="dashboard-card-body dashboard-outcomes">
          <div style={{ position: "relative", width: 120, height: 120, flex: "0 0 auto" }}>
            <svg width="120" height="120" style={{ transform: "rotate(-90deg)" }}>
              <circle cx="60" cy="60" r={RING_R} fill="none" stroke="var(--hair)" strokeWidth="12" />
              <DonutSegment frac={wonFrac} offset={0} color="var(--mint)" />
              <DonutSegment frac={lostFrac} offset={wonFrac} color="var(--red)" />
            </svg>
            <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
              <span style={{ fontSize: 19, fontWeight: 700, color: "var(--text)", fontFamily: "var(--mono)" }}>{winRate}%</span>
              <span style={{ fontSize: 9, color: "var(--t40)" }}>win rate</span>
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12.5 }}>
            <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <i style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--mint)", display: "inline-block" }} />
              Won <b style={{ marginLeft: "auto", fontFamily: "var(--mono)" }}>{won}</b>
            </span>
            <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <i style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--red)", display: "inline-block" }} />
              Lost <b style={{ marginLeft: "auto", fontFamily: "var(--mono)" }}>{lost}</b>
            </span>
            <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <i style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--org)", display: "inline-block" }} />
              Open <b style={{ marginLeft: "auto", fontFamily: "var(--mono)" }}>{open}</b>
            </span>
          </div>
        </div>
      </div>


    </div>
  );
}


export function OpenPipelineByStage({ pipelineStages, currency }: { pipelineStages: FunnelStage[]; currency: string }) {
  const maxStageVal = Math.max(1, ...pipelineStages.map((s) => s.pending?.value ?? 0));
  const totalPipelineVal = pipelineStages.reduce((s, st) => s + (st.pending?.value ?? 0), 0);
  return (
      <div className="card">
        <div className="card-h">
          <h2>Open pipeline by stage</h2>
        </div>
        <div className="dashboard-card-body">
          {pipelineStages.map((s) => {
            const val = s.pending?.value ?? 0;
            const count = s.pending?.count ?? 0;
            const pctOfTotal = totalPipelineVal > 0 ? Math.round((val / totalPipelineVal) * 100) : 0;
            return (
              <div key={s.label} style={{ marginBottom: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4 }}>
                  <span style={{ color: "var(--t72)" }}>
                    {s.label} <span style={{ color: "var(--t40)" }}>· {count} deal{count === 1 ? "" : "s"}</span>
                  </span>
                  <span style={{ fontFamily: "var(--mono)", color: "var(--text)", fontWeight: 600 }}>
                    {moneyShort(val, currency)} <span style={{ color: "var(--t40)", fontWeight: 400 }}>· {pctOfTotal}%</span>
                  </span>
                </div>
                <div className="bar">
                  <div className="fill" style={{ width: (val / maxStageVal) * 100 + "%", background: s.color }} />
                </div>
              </div>
            );
          })}
        </div>
      </div>
  );
}

"use client";
/* Deals dashboard's stage-wise revenue funnel — replaces the old flat "Pipeline by stage" bar
   list (app/d/page.tsx). Direct ask: a real tapering funnel where each stage peels off two
   straight lines — DROPPED (opportunities that moved to Closed Lost from exactly this stage) on
   the left, PENDING (still sitting at this stage, not yet moved on) on the right — with Closed Won
   as the funnel's clean terminal stage. Data comes from lib/data/deals.ts's getDealsFunnel(),
   which derives "dropped from where" off statusChangeLogs, not a guess.

   M76: generalized (title/valueToggle/emptyMessage/formatValue props) so the Outreach dashboard
   could reuse this same component for its own lead-status funnel (app/o/page.tsx, data from
   lib/data/leads.ts's getLeadsFunnel() — Disqualified/Converted instead of Closed Lost/Closed
   Won) rather than duplicating ~250 lines of SVG geometry for a second, visually-identical funnel.
   `valueToggle` defaults on for Deals (opportunities have a real £ value); Outreach passes it off
   since a lead carries no monetary value of its own — count is the only mode that means anything.

   M74 follow-up: dropped/pending switched from curved sankey-style ribbons to straight lines
   (direct ask — simpler to read at a glance, and the geometry no longer needs bezier edge
   interpolation at all, since a straight line only ever leaves from the stage's own flat band, not
   a point mid-taper). M75 follow-up: that line's stroke was still value-scaled thickness with
   round caps, which read as a fat pill/button rather than a line — fixed to a plain, fixed-width
   (2px) line with a small dot at the far end; the number/percentage label is what actually carries
   the magnitude now, same as it always did, not the stroke width. The funnel body itself switched
   from one continuous purple gradient spanning every stage to a separate light-to-dark gradient
   per stage, using that stage's own `color` from the DB (`opportunity_stages.color` — the same
   colors already used everywhere else in this app, e.g. the Opportunities board's stage columns)
   rather than a single fixed hue. Re-themed onto this app's own light/dark CSS custom properties
   per AGENTS.md's brand rule. */
import { useMemo, useState } from "react";
import type { FunnelData, FunnelStage } from "@/lib/data/deals";
import { moneyShort } from "@/lib/crm-data";

type Mode = "count" | "value";

const BAND = 46;
const GAP = 30;
const TOP = 54;
const MAXW = 220;

function fmtCount(n: number): string {
  return String(n);
}
function pct(part: number, whole: number): string {
  return whole > 0 ? ((part / whole) * 100).toFixed(1) + "%" : "0%";
}

function y0(i: number) {
  return TOP + i * (BAND + GAP);
}
function y1(i: number) {
  return y0(i) + BAND;
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mix(hex: string, target: [number, number, number], amt: number): string {
  const [r, g, b] = hexToRgb(hex);
  const m = (a: number, t: number) => Math.max(0, Math.min(255, Math.round(a + (t - a) * amt)));
  return "#" + [m(r, target[0]), m(g, target[1]), m(b, target[2])].map((v) => v.toString(16).padStart(2, "0")).join("");
}
/** Lighter/darker variant of a stage's own hex color, for that stage's top-to-bottom gradient —
 *  blends toward white/black rather than just adjusting alpha, so it stays a solid, printable fill
 *  at both ends. */
function lighten(hex: string, amt = 0.42): string {
  return mix(hex, [255, 255, 255], amt);
}
function darken(hex: string, amt = 0.38): string {
  return mix(hex, [0, 0, 0], amt);
}

/** One stage's own trapezoid — its flat band plus the taper down into the *next* stage's width
 *  (the attrition curve visually "belongs" to the stage losing width, not the one it's entering).
 *  The terminal stage has no taper — its band is a plain rect, closed off by the tail path below
 *  it (drawn separately) instead. */
function stagePath(i: number, stages: FunnelStage[], w: (s: FunnelStage) => number, cx: number, isLast: boolean): string {
  const wi = w(stages[i]);
  let d = `M ${cx - wi / 2} ${y0(i)} L ${cx - wi / 2} ${y1(i)} `;
  if (!isLast) {
    const wn = w(stages[i + 1]);
    const aL = cx - wi / 2, bL = cx - wn / 2;
    d += `C ${aL} ${y1(i) + GAP * 0.55}, ${bL} ${y0(i + 1) - GAP * 0.55}, ${bL} ${y0(i + 1)} `;
    d += `L ${cx + wn / 2} ${y0(i + 1)} `;
    const aR = cx + wi / 2, bR = cx + wn / 2;
    d += `C ${bR} ${y0(i + 1) - GAP * 0.55}, ${aR} ${y1(i) + GAP * 0.55}, ${aR} ${y1(i)} `;
  } else {
    d += `L ${cx + wi / 2} ${y1(i)} `;
  }
  d += `L ${cx + wi / 2} ${y0(i)} Z`;
  return d;
}

export default function RevenueFunnel({
  data,
  title = "Revenue funnel",
  valueToggle = true,
  // "USD" fallback (not imported from lib/db/org-settings.ts — that module pulls in the Postgres
  // driver, which a "use client" component can't bundle) matches this app's pre-existing default;
  // callers with a real workspace currency (app/d/page.tsx) pass it explicitly.
  currency = "USD",
  formatValue = (n: number) => moneyShort(n, currency),
  emptyMessage = "No opportunities yet.",
}: {
  data: FunnelData;
  title?: string;
  /** Off for a funnel whose records carry no monetary value (e.g. Outreach's leads) — hides the
   *  Count/Value switcher entirely and stays in count mode. */
  valueToggle?: boolean;
  /** The workspace's admin-configured default currency — only used to build the default
   *  `formatValue`; ignored if `formatValue` is passed explicitly. */
  currency?: string;
  formatValue?: (n: number) => string;
  emptyMessage?: string;
}) {
  const [mode, setMode] = useState<Mode>("count");
  const stages = data.stages;
  const effectiveMode: Mode = valueToggle ? mode : "count";

  const val = (b: { count: number; value: number }) => (effectiveMode === "count" ? b.count : b.value);
  const fmt = (n: number) => (effectiveMode === "count" ? fmtCount(n) : formatValue(n));

  const geometry = useMemo(() => {
    if (stages.length === 0) return null;
    const maxV = Math.max(1, val(stages[0]));
    const unit = MAXW / maxV;
    const w = (s: FunnelStage) => Math.max(30, val(s) * unit);
    const W = 760;
    const CX = W / 2;
    const LEFT_END = 145;
    const RIGHT_END = W - 145;
    const last = stages.length - 1;
    const height = y1(last) + 110;

    const segments = stages.map((s, i) => ({
      stage: s,
      bw: w(s),
      cy: y0(i) + BAND / 2,
      path: stagePath(i, stages, w, CX, i === last),
      gradTop: lighten(s.color),
      gradBottom: darken(s.color),
    }));

    const tailW = Math.max(26, w(stages[last]) * 0.6);
    const tailD = `M ${CX - w(stages[last]) / 2} ${y1(last)} L ${CX - tailW / 2} ${y1(last) + 44} L ${CX + tailW / 2} ${y1(last) + 44} L ${CX + w(stages[last]) / 2} ${y1(last)} Z`;

    const lines = stages.map((s, i) => {
      const bw = w(s);
      const cy = y0(i) + BAND / 2;
      const drop = s.dropped && { v: val(s.dropped), x0: CX - bw / 2, y: cy };
      const pend = s.pending && { v: val(s.pending), x0: CX + bw / 2, y: cy };
      return { stage: s, bw, cy, drop, pend };
    });

    return { W, CX, LEFT_END, RIGHT_END, height, segments, tailD, lines, last };
  }, [stages, effectiveMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const totalCount = stages.reduce((max, s) => Math.max(max, s.count), 0);

  return (
    <div className="card">
      <div className="card-h">
        <h2>{title}</h2>
        {valueToggle && (
          <div className="r">
            <div className="tabs" style={{ margin: 0, padding: 3 }}>
              <button type="button" aria-pressed={mode === "count"} className={"tab" + (mode === "count" ? " on" : "")} onClick={() => setMode("count")}>
                Count
              </button>
              <button type="button" aria-pressed={mode === "value"} className={"tab" + (mode === "value" ? " on" : "")} onClick={() => setMode("value")}>
                Value
              </button>
            </div>
          </div>
        )}
      </div>

      {!geometry || totalCount === 0 ? (
        <div className="dashboard-card-body" style={{ fontSize: 12, color: "var(--t40)" }}>{emptyMessage}</div>
      ) : (
        <div className="dashboard-card-body">
          <div style={{ background: "var(--hair)", border: "1px solid var(--border)", borderRadius: "var(--r-md)", padding: "8px 4px 4px" }}>
            <svg viewBox={`0 0 ${geometry.W} ${geometry.height}`} style={{ display: "block", width: "100%", height: "auto" }} role="img" aria-label={`${title} by stage, with dropped and pending breakdowns`}>
              <defs>
                {geometry.segments.map((seg, i) => (
                  <linearGradient key={i} id={`stageGrad-${i}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor={seg.gradTop} />
                    <stop offset="1" stopColor={seg.gradBottom} />
                  </linearGradient>
                ))}
              </defs>

              <text x={40} y={26} fontSize="10" letterSpacing="1.6" fill="var(--t40)" fontWeight={650} style={{ fontFamily: "var(--mono)" }}>
                DROPPED
              </text>
              <text x={geometry.W - 40} y={26} fontSize="10" letterSpacing="1.6" fill="var(--t40)" fontWeight={650} textAnchor="end" style={{ fontFamily: "var(--mono)" }}>
                PENDING
              </text>

              {geometry.segments.map((seg, i) => (
                <path key={i} d={seg.path} fill={`url(#stageGrad-${i})`} />
              ))}
              <path d={geometry.tailD} fill={geometry.segments[geometry.last].gradBottom} />
              <text x={geometry.CX} y={y1(geometry.last) + 70} textAnchor="middle" fontSize="16" fontWeight={700} fill="var(--text)" style={{ fontFamily: "var(--mono)" }}>
                {fmt(val(stages[geometry.last]))}
              </text>
              <text x={geometry.CX} y={y1(geometry.last) + 87} textAnchor="middle" fontSize="11" fill="var(--t40)">
                {stages[geometry.last].label.toLowerCase()} · leaves the funnel here
              </text>

              {geometry.lines.map(({ stage: s, bw, cy, drop, pend }) => (
                <g key={s.label}>
                  {bw >= Math.max(108, s.label.length * 7) ? (
                    <>
                      <text x={geometry.CX} y={cy - 3} textAnchor="middle" fontSize="12" fill="rgba(255,255,255,.9)">
                        {s.label}
                      </text>
                      <text x={geometry.CX} y={cy + 16} textAnchor="middle" fontSize="17" fontWeight={700} fill="#fff" style={{ fontFamily: "var(--mono)" }}>
                        {fmt(val(s))}
                      </text>
                    </>
                  ) : (
                    <>
                      <line x1={geometry.CX + bw / 2 + 6} y1={cy} x2={geometry.CX + bw / 2 + 40} y2={cy} stroke="var(--border-s)" strokeWidth={1} strokeDasharray="2 3" />
                      <text x={geometry.CX + bw / 2 + 46} y={cy - 22} fontSize="12" fill="var(--text)">
                        {s.label}
                      </text>
                      <text x={geometry.CX + bw / 2 + 46} y={cy - 5} fontSize="15" fontWeight={700} fill="var(--text)" style={{ fontFamily: "var(--mono)" }}>
                        {fmt(val(s))}
                      </text>
                    </>
                  )}

                  {drop && (
                    <g>
                      <line x1={drop.x0} y1={drop.y} x2={geometry.LEFT_END} y2={drop.y} stroke="var(--red)" strokeWidth={2} opacity={0.75} />
                      <circle cx={geometry.LEFT_END} cy={drop.y} r={2.5} fill="var(--red)" />
                      <text x={40} y={drop.y - 10} fontSize="11">
                        <tspan fontSize="13.5" fontWeight={700} fill="var(--red)" style={{ fontFamily: "var(--mono)" }}>
                          {fmt(drop.v) + "  "}
                        </tspan>
                        <tspan fill="var(--red)">dropped {pct(drop.v, val(s))}</tspan>
                      </text>
                    </g>
                  )}

                  {pend && (
                    <g>
                      <line x1={pend.x0} y1={pend.y} x2={geometry.RIGHT_END} y2={pend.y} stroke="var(--yel)" strokeWidth={2} opacity={0.75} />
                      <circle cx={geometry.RIGHT_END} cy={pend.y} r={2.5} fill="var(--yel)" />
                      <text x={geometry.RIGHT_END + 12} y={pend.y - 10} fontSize="11">
                        <tspan fontSize="13.5" fontWeight={700} fill="var(--yel)" style={{ fontFamily: "var(--mono)" }}>
                          {fmt(pend.v) + "  "}
                        </tspan>
                        <tspan fill="var(--yel)">pending {pct(pend.v, val(s))}</tspan>
                      </text>
                    </g>
                  )}
                </g>
              ))}
            </svg>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 16, marginTop: 12, fontSize: 12, color: "var(--t55)" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <i style={{ width: 11, height: 11, borderRadius: 3, background: "var(--red)", opacity: 0.6, display: "inline-block" }} />
              Dropped, by stage
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <i style={{ width: 11, height: 11, borderRadius: 3, background: "var(--yel)", opacity: 0.6, display: "inline-block" }} />
              Still pending in stage
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

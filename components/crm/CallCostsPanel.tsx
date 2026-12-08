"use client";
/* Call costs tab (M58) — analysis engine ported line-for-line from S9N-Dialer-CompanyAcct's
   costs.html (per the user's explicit "copy it as is" instruction), rendered with this app's own
   .kpis/.kpi/.card/.tablewrap design system instead of that page's bespoke standalone CSS (same
   call M56 made rebuilding the dialer's own layout — reuse this app's tokens, not S9N's). Data
   comes from app/o/calls/actions.ts's fetchCallCosts(), which wraps lib/twilio/costs.ts's direct
   ports of call_charges.js/usage_breakdown.js/balance.js. */
import { useEffect, useState } from "react";
import { Icon } from "./icons";
import { fetchCallCosts, type CallCostsData } from "@/app/o/calls/actions";
import type { CallChargeRow, CallChargesResult } from "@/lib/twilio/costs";
import { pairCallLegs, type CallLegPair } from "@/lib/twilio/call-legs";
import { symbolFor, fmtMoney } from "@/lib/twilio/money";

const BENCHMARK = 0.012; // currency/min — typical blended outbound reference (edit to your price sheet)
const AMD_RATE = 0.006; // currency per AMD pickup (Twilio bills only on answer)
const TALK_MIN = 20; // seconds; a completed call >= this is a likely conversation
const CONNECTED = "completed";
const FAILSET = new Set(["no-answer", "busy", "failed", "canceled"]);
const STATUS_COLOR: Record<string, string> = {
  completed: "var(--mint)",
  "no-answer": "var(--yel)",
  busy: "var(--org)",
  failed: "var(--red)",
  canceled: "var(--t40)",
};

function fmtMoney4(cur: string, n: number | null | undefined) {
  if (n == null || Number.isNaN(n)) return "—";
  return symbolFor(cur) + n.toFixed(4);
}
function pct(n: number) {
  return (n * 100).toFixed(0) + "%";
}
function daysAgo(n: number) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}
function nextDay(dateStr: string) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

type Preset = "today" | "yesterday" | "7" | "30" | "custom";
const PRESET_LABEL: Record<Preset, string> = { today: "Today", yesterday: "Yesterday", "7": "Last 7 Days", "30": "Last 30 Days", custom: "Custom" };

/** since/until (both YYYY-MM-DD, `until` exclusive — see lib/twilio/costs.ts) for a fixed preset.
 *  "Last N Days" includes today as one of the N (matches how every other dashboard period picker
 *  in this app already counts "N days" — daysAgo(N-1) through today, not N-1 days ago through
 *  yesterday), so Today is really just Last 1 Day with its own label. */
function rangeForPreset(preset: Exclude<Preset, "custom">): { since: string; until: string } {
  const today = daysAgo(0);
  const tomorrow = daysAgo(-1);
  switch (preset) {
    case "today":
      return { since: today, until: tomorrow };
    case "yesterday":
      return { since: daysAgo(1), until: today };
    case "7":
      return { since: daysAgo(6), until: tomorrow };
    case "30":
      return { since: daysAgo(29), until: tomorrow };
  }
}

type Analysis = {
  total: number;
  recTotal: number;
  transTotal: number;
  transUsage: number;
  transAll: number;
  storage: number;
  other: number;
  amdCalls: number;
  amd: number;
  amdIsActual: boolean;
  amdCount: number;
  amdRate: number;
  allIn: number;
  addOns: number;
  calls: number;
  connected: number;
  talk: number;
  wasted: number;
  wastedCost: number;
  wastedPct: number;
  costPerConnected: number;
  costPerTalk: number;
  allInPerTalk: number;
  costPerMin: number;
  legsPerTalk: number;
  sub60: number;
  avgSec: number;
  byStatus: Record<string, { calls: number; cost: number }>;
  unpriced: number;
};

function analyse(d: CallChargesResult, usage: CallCostsData["usage"]): Analysis {
  const calls = d.calls || [];
  const total = d.totalCharges || 0;
  const recTotal = d.totalRecording || 0;
  const transTotal = d.totalTranscription || 0;
  let connected = 0, talk = 0, wasted = 0, wastedCost = 0, secs = 0, sub60 = 0, amdCalls = 0;
  const byStatus: Record<string, { calls: number; cost: number }> = {};

  for (const c of calls) {
    const cost = c.price != null ? c.price : null;
    const dur = c.duration || 0;
    const st = c.status || "unknown";
    byStatus[st] = byStatus[st] || { calls: 0, cost: 0 };
    byStatus[st].calls++;
    if (cost != null) byStatus[st].cost += cost;
    if (st === CONNECTED) {
      connected++;
      secs += dur;
      if (dur >= TALK_MIN) talk++;
      if (dur > 0 && dur < 60) sub60++;
    }
    if (FAILSET.has(st)) {
      wasted++;
      if (cost != null) wastedCost += cost;
    }
    if (st === CONNECTED && c.direction === "outbound-api") amdCalls++;
  }

  const mins = secs / 60;
  const amdEst = amdCalls * AMD_RATE;
  const amdActual = usage && usage.amd && (usage.amd.price > 0 || usage.amd.count > 0) ? usage.amd.price : null;
  const amdIsActual = amdActual != null;
  const amd = amdIsActual ? amdActual : amdEst;
  const amdCount = amdIsActual && usage!.amd.count > 0 ? usage!.amd.count : amdCalls;
  const amdRate = amdCount > 0 ? amd / amdCount : AMD_RATE;
  const storage = usage && usage.recordingStorage && usage.recordingStorage.price > 0 ? usage.recordingStorage.price : 0;
  // Real-time transcription (this app's only transcription mechanism, see lib/twilio/costs.ts's
  // getCallCharges() comment) bills through Usage Records, not per call — transTotal above is the
  // classic per-recording API's total, which stays at 0 for this app in practice. transAll is what
  // every aggregate figure (Cost by type, KPIs, add-ons/all-in) should actually show.
  const transUsage = usage && usage.transcription && usage.transcription.price > 0 ? usage.transcription.price : 0;
  const transAll = transTotal + transUsage;
  // Everything Twilio billed this period that isn't a voice-call leg (already in `total` above)
  // or one of the three named add-ons — chiefly SMS/MMS and phone-number rental. Without this,
  // "Today's spend" silently omits real cost (see lib/twilio/costs.ts's getUsageBreakdown).
  const other = usage && usage.other && usage.other.price > 0 ? usage.other.price : 0;
  const addOns = amd + recTotal + transAll + storage + other;
  const allIn = total + addOns;

  return {
    total, recTotal, transTotal, transUsage, transAll, storage, other, amdCalls, amd, amdIsActual, amdCount, amdRate, allIn, addOns,
    calls: calls.length, connected, talk, wasted, wastedCost,
    wastedPct: total > 0 ? wastedCost / total : 0,
    costPerConnected: connected > 0 ? total / connected : 0,
    costPerTalk: talk > 0 ? total / talk : 0,
    allInPerTalk: talk > 0 ? allIn / talk : 0,
    costPerMin: mins > 0 ? total / mins : 0,
    legsPerTalk: talk > 0 ? calls.length / talk : 0,
    sub60,
    avgSec: connected > 0 ? secs / connected : 0,
    byStatus,
    unpriced: d.unpricedCalls || 0,
  };
}

function InsightBanner({ a, cur }: { a: Analysis; cur: string }) {
  const parts: string[] = [];
  if (a.wastedPct >= 0.3) parts.push(`**${fmtMoney(cur, a.wastedCost)}** (${pct(a.wastedPct)}) went on calls that never connected`);
  if (a.legsPerTalk >= 2.2) parts.push(`you place **${a.legsPerTalk.toFixed(1)} call attempts** per conversation reached`);
  if (a.costPerMin > BENCHMARK * 1.6 && a.costPerMin < 5) parts.push(`your effective rate is **${fmtMoney4(cur, a.costPerMin)}/min** vs a ~${fmtMoney4(cur, BENCHMARK)}/min benchmark`);

  let cls = "ok", ic = "✓", h = "Spend looks proportionate";
  if (parts.length >= 2) { cls = "bad"; ic = "⚠"; h = "Your cost per conversation is being inflated"; }
  else if (parts.length === 1) { cls = "warn"; ic = "⚠"; h = "One thing is driving your cost up"; }

  const body =
    parts.length === 0
      ? `Across ${a.calls} billed calls you spent ${fmtMoney(cur, a.total)} — about ${fmtMoney4(cur, a.costPerConnected)} per connected call. Nothing stands out as wasteful.`
      : `You spent **${fmtMoney(cur, a.total)}** to reach ~**${a.talk}** likely conversations (${fmtMoney4(cur, a.costPerTalk)} each). Chiefly, ${parts.join("; and ")}.`;

  return (
    <div className={"costs-insight " + cls}>
      <div className="ic">{ic}</div>
      <div>
        <h3>{h}</h3>
        <p dangerouslySetInnerHTML={{ __html: body.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>") }} />
      </div>
    </div>
  );
}

function Kpi({ label, value, sub, accent, tip }: { label: string; value: React.ReactNode; sub?: string; accent?: string; tip?: string }) {
  return (
    <div className="kpi" style={{ "--accent": accent ?? "var(--p)" } as React.CSSProperties} title={tip}>
      <div className="kpi-top">
        <span className="kpi-l">{label}</span>
      </div>
      <div className="kpi-v">{value}</div>
      {sub && <div className="kpi-m">{sub}</div>}
    </div>
  );
}

function DailyChart({ byDay, cur }: { byDay: CallChargesResult["byDay"]; cur: string }) {
  const days = Object.keys(byDay).filter((k) => k !== "unknown").sort();
  if (!days.length) return <div className="empty">No dated calls in range.</div>;
  const W = 560, H = 190, padL = 46, padB = 26, padT = 10, padR = 8;
  const iw = W - padL - padR, ih = H - padT - padB;
  const max = Math.max(1, ...days.map((k) => byDay[k].cost));
  const n = days.length;
  const bw = Math.max(3, Math.min(30, iw / n - 4));
  const step = iw / n;

  return (
    <svg className="costs-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
      {[0, 1, 2, 3].map((g) => {
        const yv = (max * g) / 3;
        const yy = padT + ih - (ih * g) / 3;
        return (
          <g key={g}>
            <line className="grid-line" x1={padL} y1={yy} x2={W - padR} y2={yy} />
            <text className="axis" x={padL - 6} y={yy + 3} textAnchor="end">{symbolFor(cur)}{yv.toFixed(yv < 1 ? 2 : 0)}</text>
          </g>
        );
      })}
      {days.map((k, i) => {
        const v = byDay[k].cost, c = byDay[k].calls;
        const bh = Math.max(1, ih * (v / max));
        const x = padL + i * step + (step - bw) / 2;
        const y = padT + ih - bh;
        return (
          <rect key={k} className="bar" x={x.toFixed(1)} y={y.toFixed(1)} width={bw.toFixed(1)} height={bh.toFixed(1)} rx={3} fill="var(--p)">
            <title>{k} — {fmtMoney(cur, v)} · {c} calls</title>
          </rect>
        );
      })}
      {[0, Math.floor(n / 2), n - 1].map((i) =>
        i >= 0 && i < n ? (
          <text key={i} className="axis" x={padL + i * step + step / 2} y={H - 8} textAnchor="middle">{days[i].slice(5)}</text>
        ) : null
      )}
    </svg>
  );
}

function StatusCard({ a, cur }: { a: Analysis; cur: string }) {
  const order = ["completed", "no-answer", "busy", "failed", "canceled"];
  const present = order.filter((k) => a.byStatus[k]);
  for (const k of Object.keys(a.byStatus)) if (!present.includes(k)) present.push(k);
  const maxCost = Math.max(1, ...present.map((k) => a.byStatus[k].cost));
  return (
    <div className="card">
      <div className="card-h"><h3>Spend by outcome</h3></div>
      <div style={{ padding: "6px 18px 14px" }}>
        {present.map((k) => {
          const o = a.byStatus[k];
          const col = STATUS_COLOR[k] || "var(--t40)";
          const w = Math.max(2, (o.cost / maxCost) * 100);
          return (
            <div key={k} className="costs-row" title={`${fmtMoney(cur, o.cost)} across ${o.calls} calls`}>
              <span className="dot" style={{ background: col }} />
              <span className="nm">{k.replace("-", " ")}</span>
              <span className="track"><span className="fill" style={{ width: w + "%", background: col }} /></span>
              <span className="amt"><b>{fmtMoney(cur, o.cost)}</b> · {o.calls} calls</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function CostByTypeCard({ a, cur }: { a: Analysis; cur: string }) {
  const denom = a.allIn > 0 ? a.allIn : 1;
  const items = [
    { k: "Voice calls", v: a.total, col: "var(--p)", badge: null as "est" | "actual" | null, note: `${a.calls} legs` },
    { k: "AMD", v: a.amd, col: "var(--yel)", badge: (a.amdIsActual ? "actual" : "est") as "est" | "actual", note: `${a.amdCount} pickups × ${fmtMoney4(cur, a.amdRate)} ${a.amdIsActual ? "actual" : "est"}` },
    { k: "Recording", v: a.recTotal, col: "var(--blue)", badge: null, note: "opt-in per call" },
    {
      k: "Transcription",
      v: a.transAll,
      col: "var(--mint)",
      badge: (a.transUsage > 0 ? "actual" : null) as "est" | "actual" | null,
      note: "live, real-time — billed at the account level, not per call",
    },
  ];
  if (a.storage > 0) items.push({ k: "Recording storage", v: a.storage, col: "var(--t40)", badge: null, note: "monthly" });
  if (a.other > 0) items.push({ k: "Other (SMS, phone numbers, etc.)", v: a.other, col: "var(--red)", badge: "actual", note: "everything else Twilio billed this period, not itemized above" });

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-h"><h3>Cost by type</h3></div>
      <div style={{ padding: "6px 18px 14px" }}>
        {items.map((it) => {
          const w = Math.max(it.v > 0 ? 2 : 0, (it.v / denom) * 100);
          return (
            <div key={it.k} className="costs-row" style={it.v > 0 ? undefined : { opacity: 0.5 }} title={`${fmtMoney(cur, it.v)} · ${it.note}`}>
              <span className="dot" style={{ background: it.col }} />
              <span className="nm" style={{ width: 150, textTransform: "none" }}>
                {it.k}
                {it.badge && <span className={"costs-badge " + it.badge}>{it.badge}</span>}
              </span>
              <span className="track"><span className="fill" style={{ width: w + "%", background: it.col }} /></span>
              <span className="amt"><b>{fmtMoney(cur, it.v)}</b> · {a.allIn > 0 ? pct(it.v / a.allIn) : "0%"}</span>
            </div>
          );
        })}
        <div className="costs-bench" style={{ flexWrap: "wrap" }}>
          <div><div className="kpi-l">Telephony</div><div style={{ fontSize: 18, fontWeight: 800 }}>{fmtMoney(cur, a.total)}</div></div>
          <div style={{ fontSize: 20, color: "var(--t40)" }}>+</div>
          <div><div className="kpi-l">Add-ons</div><div style={{ fontSize: 18, fontWeight: 800 }}>{fmtMoney(cur, a.addOns)}</div></div>
          <div style={{ fontSize: 20, color: "var(--t40)" }}>=</div>
          <div><div className="kpi-l">Estimated all-in</div><div style={{ fontSize: 18, fontWeight: 800, color: "var(--p)" }}>{fmtMoney(cur, a.allIn)}</div></div>
          <div className="verdict" style={{ marginLeft: "auto", color: "var(--t55)", background: "var(--bg)" }}>{a.talk ? `${fmtMoney4(cur, a.allInPerTalk)} / conversation` : ""}</div>
        </div>
      </div>
    </div>
  );
}

function BenchmarkCard({ a, cur }: { a: Analysis; cur: string }) {
  const ratio = a.costPerMin / BENCHMARK;
  let verdict = "No talk time yet", vcol = "var(--t40)", vbg = "var(--bg)";
  if (a.costPerMin > 0) {
    if (ratio <= 1.4) { verdict = "In line"; vcol = "#1a7a45"; vbg = "rgba(61,214,128,0.12)"; }
    else if (ratio <= 2.2) { verdict = `${ratio.toFixed(1)}× benchmark`; vcol = "#8a6d00"; vbg = "rgba(230,184,0,0.12)"; }
    else { verdict = `${ratio.toFixed(1)}× benchmark`; vcol = "#b91c1c"; vbg = "rgba(239,68,68,0.1)"; }
  }
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-h"><h3>Effective rate vs benchmark</h3></div>
      <div style={{ padding: "6px 18px 16px" }}>
        <div className="costs-bench">
          <div className="big">{fmtMoney4(cur, a.costPerMin)}<span style={{ fontSize: 13, fontWeight: 600, color: "var(--t55)" }}>/min</span></div>
          <div className="vs">vs {fmtMoney4(cur, BENCHMARK)}/min typical</div>
          <div className="verdict" style={{ color: vcol, background: vbg }}>{verdict}</div>
        </div>
        {a.costPerMin > BENCHMARK * 1.6 && (
          <p style={{ fontSize: 12.5, color: "var(--t55)", marginTop: 12, lineHeight: 1.55 }}>
            A rate well above benchmark usually comes from <strong>per-minute rounding on short calls</strong> ({a.sub60} connected calls under 60s, each billed a full minute),
            {" "}<strong>extra legs</strong> from parallel dialing and the conference bridge, or <strong>AMD / recording add-ons</strong> (billed separately, so the true gap is even larger).
            {" "}Avg connected call is {Math.round(a.avgSec)}s.
          </p>
        )}
      </div>
    </div>
  );
}

function rowTotal(c: CallChargeRow) {
  return (c.price ?? 0) + (c.recording || 0) + (c.transcription || 0);
}
function pairTotal(p: CallLegPair) {
  return rowTotal(p.primary) + (p.browserLeg ? rowTotal(p.browserLeg) : 0);
}

const LEDGER_PAGE_SIZE = 15;
type LedgerSort = "recent" | "cost";

function CallLedgerTable({ calls, cur }: { calls: CallChargeRow[]; cur: string }) {
  const [sortBy, setSortBy] = useState<LedgerSort>("recent");
  const [page, setPage] = useState(1);
  // Every real call is 2 Twilio Call resources (the rep's browser leg + the leg that actually
  // reaches the destination) — pairCallLegs() (lib/twilio/call-legs.ts) puts them back together
  // into one row per real call, so the ledger doesn't show every call twice.
  const pairs = pairCallLegs(calls);
  // Reset to page 1 whenever the underlying call set changes (a new date-range fetch) or the sort
  // mode changes — adjusted during render (React's own pattern for "reset state when a prop/derived
  // value changes") rather than in a useEffect, same reasoning as the identical PowerDialQueue fix:
  // an effect-based reset fires after the initial commit as an extra render, which
  // react-hooks/set-state-in-effect flags for exactly that reason.
  const [prevCalls, setPrevCalls] = useState(calls);
  const [prevSortBy, setPrevSortBy] = useState(sortBy);
  if (calls !== prevCalls || sortBy !== prevSortBy) {
    setPrevCalls(calls);
    setPrevSortBy(sortBy);
    setPage(1);
  }

  const sorted = pairs
    .slice()
    .sort((x, y) => (sortBy === "cost" ? pairTotal(y) - pairTotal(x) : (y.primary.startTime ?? "").localeCompare(x.primary.startTime ?? "")));
  const pageCount = Math.max(1, Math.ceil(sorted.length / LEDGER_PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const paged = sorted.slice((safePage - 1) * LEDGER_PAGE_SIZE, safePage * LEDGER_PAGE_SIZE);

  const grand = sorted.reduce(
    (acc, p) => {
      acc.voice += p.primary.price ?? 0;
      acc.rec += p.primary.recording || 0;
      acc.trans += p.primary.transcription || 0;
      acc.browser += p.browserLeg ? rowTotal(p.browserLeg) : 0;
      acc.total += pairTotal(p);
      return acc;
    },
    { voice: 0, rec: 0, trans: 0, browser: 0, total: 0 }
  );

  const cell = (v: number) => (v > 0 ? fmtMoney4(cur, v) : <span style={{ color: "var(--t40)" }}>—</span>);

  return (
    <div className="card">
      <div className="card-h">
        <h3>Call ledger</h3>
        <span className="r">
          <div className="tabs" style={{ margin: 0 }}>
            <button type="button" className={"tab" + (sortBy === "recent" ? " on" : "")} onClick={() => setSortBy("recent")}>
              Most recent
            </button>
            <button type="button" className={"tab" + (sortBy === "cost" ? " on" : "")} onClick={() => setSortBy("cost")}>
              Highest cost
            </button>
          </div>
        </span>
      </div>
      {!sorted.length ? (
        <div className="empty">No calls in range.</div>
      ) : (
        <>
          <div className="tablewrap">
            <table>
              <thead>
                <tr>
                  <th>When</th>
                  <th>To</th>
                  <th>Status</th>
                  <th>Dir</th>
                  <th>Dur</th>
                  <th>Voice</th>
                  <th>Rec</th>
                  <th title="Real-time transcription is billed at the account level, not per call — see Cost by type above for the real total.">Trans†</th>
                  <th title="This app's own browser leg into Twilio — a separate billed Call resource alongside the outbound leg to the left, merged onto this row.">Browser leg</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {paged.map((p) => {
                  const c = p.primary;
                  return (
                    <tr
                      key={p.key}
                      title={p.browserLeg ? `Merged with browser leg ${p.browserLeg.sid} (${p.browserLeg.duration}s, ${p.browserLeg.status})` : undefined}
                    >
                      <td style={{ fontFamily: "var(--mono)", fontSize: 11 }}>{c.startTime ? c.startTime.slice(5, 16).replace("T", " ") : "—"}</td>
                      <td style={{ fontFamily: "var(--mono)", fontSize: 11 }}>{c.to || "—"}</td>
                      <td><span style={{ color: STATUS_COLOR[c.status] || "var(--t40)" }}>{(c.status || "").replace("-", " ")}</span></td>
                      <td style={{ color: "var(--t55)" }}>{(c.direction || "").replace("outbound-", "")}</td>
                      <td>{c.duration}s</td>
                      <td>{cell(c.price ?? 0)}</td>
                      <td>{cell(c.recording || 0)}</td>
                      <td>{cell(c.transcription || 0)}</td>
                      <td>{p.browserLeg ? cell(rowTotal(p.browserLeg)) : <span style={{ color: "var(--t40)" }}>—</span>}</td>
                      <td style={{ fontWeight: 700 }}>{fmtMoney4(cur, pairTotal(p))}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={5} style={{ fontWeight: 700 }}>
                    Grand total · {sorted.length} call{sorted.length === 1 ? "" : "s"}
                  </td>
                  <td style={{ fontWeight: 700 }}>{fmtMoney4(cur, grand.voice)}</td>
                  <td style={{ fontWeight: 700 }}>{fmtMoney4(cur, grand.rec)}</td>
                  <td style={{ fontWeight: 700 }}>{cell(grand.trans)}</td>
                  <td style={{ fontWeight: 700 }}>{cell(grand.browser)}</td>
                  <td style={{ fontWeight: 700 }}>{fmtMoney4(cur, grand.total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <div style={{ fontSize: 10.5, color: "var(--t40)", padding: "8px 18px 0" }}>
            † Trans column is always blank/zero here — real-time transcription can&rsquo;t be attributed to an individual call. The grand total above is only the sum of this table&rsquo;s (empty) Trans column, not your real transcription spend — see Cost by type for that.
          </div>
          {sorted.length > LEDGER_PAGE_SIZE && (
            <div className="pager">
              <span>{sorted.length} calls</span>
              <span className="sp" />
              <button className="pillbtn" style={{ padding: "5px 11px" }} onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage <= 1}>
                <Icon name="arrowleft" />
              </button>
              <span>Page {safePage} of {pageCount}</span>
              <button className="pillbtn" style={{ padding: "5px 11px" }} onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={safePage >= pageCount}>
                <Icon name="arrowright" />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

type FetchResult = { key: string; data: CallCostsData } | { key: string; error: string };

export default function CallCostsPanel({ twilioEnabled }: { twilioEnabled: boolean }) {
  const [preset, setPreset] = useState<Preset>("30");
  // Only meaningful when preset === "custom" — default to a real (non-empty) range so switching
  // into Custom shows something immediately instead of two blank date pickers.
  const [customFrom, setCustomFrom] = useState(daysAgo(6));
  const [customTo, setCustomTo] = useState(daysAgo(0));
  // Tagged by a `since|until` key rather than split across loading/error/data flags — setState
  // only ever happens inside the fetch's own .then() callback (never synchronously in the effect
  // body itself), and "loading" is derived by comparing the current period's key against whichever
  // period the stored result actually answers, rather than tracked as its own piece of state.
  const [result, setResult] = useState<FetchResult | null>(null);

  const range = preset === "custom" ? (customFrom && customTo ? { since: customFrom, until: nextDay(customTo) } : null) : rangeForPreset(preset);
  const key = range ? `${range.since}|${range.until}` : null;

  useEffect(() => {
    if (!twilioEnabled || !range || !key) return;
    let cancelled = false;
    fetchCallCosts(range.since, range.until).then((res) => {
      if (cancelled) return;
      setResult(res.ok ? { key, data: res.data } : { key, error: res.error });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` already captures everything range depends on
  }, [key, twilioEnabled]);

  if (!twilioEnabled) {
    return (
      <div className="note">
        <Icon name="sparkles" />
        <span>Connect Twilio (see the env vars in <code>docs/twilio-dialer.md</code>) to see real call costs here.</span>
      </div>
    );
  }

  const loading = Boolean(range) && (!result || result.key !== key);
  const error = !loading && result && "error" in result ? result.error : null;
  const data = !loading && result && "data" in result ? result.data : null;
  const d = data?.charges;
  const cur = d?.currency ?? "USD";
  const a = d ? analyse(d, data?.usage ?? null) : null;
  const balance = data?.balance;

  return (
    <div>
      <div className="costs-periods">
        <div className="tabs" style={{ margin: 0 }}>
          {(["today", "yesterday", "7", "30", "custom"] as const).map((p) => (
            <button key={p} type="button" className={"tab" + (preset === p ? " on" : "")} onClick={() => setPreset(p)}>
              {PRESET_LABEL[p]}
            </button>
          ))}
        </div>
        {preset === "custom" && (
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input type="date" value={customFrom} max={customTo} onChange={(e) => setCustomFrom(e.target.value)} aria-label="From date" />
            <span style={{ color: "var(--t55)", fontSize: 12 }}>to</span>
            <input type="date" value={customTo} min={customFrom} max={daysAgo(0)} onChange={(e) => setCustomTo(e.target.value)} aria-label="To date" />
          </div>
        )}
        {balance && <span className="chip">Balance · {fmtMoney(balance.currency, balance.balance)}</span>}
        {a && <span style={{ fontSize: 12, color: "var(--t55)" }}>{a.calls} calls · {fmtMoney(cur, a.total)} telephony + {fmtMoney(cur, a.addOns)} add-ons ≈ {fmtMoney(cur, a.allIn)} all-in</span>}
      </div>

      {!range && <div className="empty">Pick both a from and to date.</div>}
      {loading && <div className="empty">Pulling call charges from Twilio…</div>}
      {error && !loading && (
        <div className="note">
          <Icon name="sparkles" />
          <span>{error}</span>
        </div>
      )}

      {a && d && !loading && !error && (
        <>
          <InsightBanner a={a} cur={cur} />
          <div className="kpis" style={{ marginTop: 0, marginBottom: 16 }}>
            <Kpi label="Telephony spend" value={fmtMoney(cur, a.total)} sub={`+${fmtMoney(cur, a.addOns)} add-ons ≈ ${fmtMoney(cur, a.allIn)} all-in`} accent="var(--p)" />
            <Kpi label="Per conversation" value={fmtMoney4(cur, a.costPerTalk)} sub={`≈${a.talk} convos ≥${TALK_MIN}s`} />
            <Kpi label="Per connected call" value={fmtMoney4(cur, a.costPerConnected)} sub={`${a.connected} completed`} />
            <Kpi
              label="Effective rate"
              value={<>{fmtMoney4(cur, a.costPerMin)}<span style={{ fontSize: 13, fontWeight: 600, color: "var(--t55)" }}>/min</span></>}
              sub={`benchmark ≈${fmtMoney4(cur, BENCHMARK)}/min`}
              accent={a.costPerMin > BENCHMARK * 1.6 ? "var(--red)" : undefined}
            />
            <Kpi label="Wasted spend" value={fmtMoney(cur, a.wastedCost)} sub={`${pct(a.wastedPct)} on no-connect`} accent={a.wastedPct >= 0.3 ? "var(--red)" : undefined} />
            <Kpi label="Attempts / convo" value={a.legsPerTalk ? `${a.legsPerTalk.toFixed(1)}×` : "—"} sub="dialed per conversation" accent={a.legsPerTalk >= 2.2 ? "var(--red)" : undefined} />
          </div>

          <CostByTypeCard a={a} cur={cur} />

          <div className="grid2" style={{ marginBottom: 16 }}>
            <div className="card">
              <div className="card-h"><h3>Daily spend</h3></div>
              <div style={{ padding: "6px 18px 16px" }}><DailyChart byDay={d.byDay} cur={cur} /></div>
            </div>
            <StatusCard a={a} cur={cur} />
          </div>

          <BenchmarkCard a={a} cur={cur} />
          <CallLedgerTable calls={d.calls} cur={cur} />

          <div style={{ fontSize: 11, color: "var(--t40)", marginTop: 16, lineHeight: 1.6 }}>
            Voice and recording figures are Twilio&rsquo;s exact per-resource charges, joined to each call by CallSid.{" "}
            {a.amdIsActual
              ? `AMD is your actual spend from Twilio Usage Records (${fmtMoney4(cur, a.amdRate)}/pickup), since it can't be attributed per call. `
              : `AMD is estimated (${fmtMoney4(cur, AMD_RATE)}/pickup) — Usage Records weren't reachable and Twilio doesn't expose AMD per call. `}
            Transcription here is live, real-time transcription (not the classic per-recording kind), which Twilio only bills at the account level via Usage Records{a.transUsage > 0 ? "" : " — none was reachable for this range"} — like AMD, it can&rsquo;t be attributed to an individual call, so it shows in Cost by type above but not as a per-call column below.{" "}
            &ldquo;Other&rdquo; in Cost by type is everything else this account&rsquo;s Twilio Usage Records billed for the period (SMS/MMS, phone-number rental, Sync, etc.) that isn&rsquo;t itemized above — the one gap left is timing: a call/message from the last few minutes may not be priced by Twilio yet, so a live balance check can briefly run ahead of what&rsquo;s shown here.{" "}
            {a.unpriced > 0 && `${a.unpriced} call(s) carry no voice charge — non-connecting calls aren't billed, and a very recent call may not be priced yet. `}
            &ldquo;Likely conversation&rdquo; = a completed call of at least {TALK_MIN}s.
          </div>
        </>
      )}
    </div>
  );
}

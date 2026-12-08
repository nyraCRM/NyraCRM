import Link from "next/link";
import { Hero, Sep, Chip } from "@/components/crm/primitives";
import { Icon } from "@/components/crm/icons";
import { money, stageColor } from "@/lib/crm-data";
import { getForecast, type ForecastBucket } from "@/lib/data/deals";
import { getCurrentCurrency } from "@/lib/db/org-settings";
import { fmtDate } from "@/lib/format-date";
import { hasDb, getDb } from "@/lib/db/client";
import { getCurrentUser } from "@/lib/auth/dal";
import { ownerScopeIds, parseOwnerScope, type OwnerScope } from "@/lib/auth/team";
import { getPipelineWaterfall, nearestSnapshotDate, listSnapshotDates, ymd, type PipelineWaterfall } from "@/lib/db/opportunity-snapshots";

export const metadata = { title: "Deals · Forecast — Nyra" };
export const dynamic = "force-dynamic";

// M164 — bucket order for display; "no_date" last since it's a data-quality nudge, not a real
// near/far distinction.
const DISPLAY_ORDER: ForecastBucket["key"][] = ["overdue", "this_month", "next_month", "later", "no_date"];

const SCOPE_LABEL: Record<OwnerScope, string> = { all: "Whole company", team: "My team", mine: "Mine" };

/** How far back the waterfall reaches by default. nearestSnapshotDate snaps this to whichever
 *  day the cron actually ran, so a missed night degrades to a slightly longer window rather than
 *  an empty card. */
const WATERFALL_LOOKBACK_DAYS = 7;

/** One signed row of the waterfall. `up` is what a positive number MEANS here, not its sign —
 *  won money is good and leaves the open pipeline, so it's shown as a subtraction in mint. */
function Movement({ label, amount, sub, currency, tone }: { label: string; amount: number; sub: string; currency: string; tone: string }) {
  if (amount === 0) return null;
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "6px 0", borderBottom: "1px solid var(--hair)" }}>
      <div style={{ width: 150, flexShrink: 0, fontSize: 12.5, fontWeight: 600 }}>{label}</div>
      <div style={{ flex: 1, fontSize: 11.5, color: "var(--t55)" }}>{sub}</div>
      <div style={{ fontFamily: "var(--mono)", fontSize: 12, fontWeight: 600, color: tone, whiteSpace: "nowrap" }}>
        {money(amount, currency)}
      </div>
    </div>
  );
}

function Waterfall({ w, currency }: { w: PipelineWaterfall; currency: string }) {
  const net = w.ending - w.starting;
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-h">
        <h2>What changed</h2>
        <span style={{ fontSize: 11.5, color: "var(--t55)" }}>
          {fmtDate(w.from)} → {fmtDate(w.to)}
        </span>
      </div>
      <div style={{ padding: "10px 18px 14px" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "6px 0", borderBottom: "1px solid var(--hair)" }}>
          <div style={{ width: 150, flexShrink: 0, fontSize: 12.5, fontWeight: 600, color: "var(--t55)" }}>Open pipeline then</div>
          <div style={{ flex: 1 }} />
          <div style={{ fontFamily: "var(--mono)", fontSize: 12, fontWeight: 600, color: "var(--t55)" }}>{money(w.starting, currency)}</div>
        </div>

        <Movement label="Created" amount={w.created} sub={`${w.counts.created} new opportunit${w.counts.created === 1 ? "y" : "ies"}`} currency={currency} tone="var(--blue)" />
        <Movement label="Increased" amount={w.increased} sub="existing deals revised up" currency={currency} tone="var(--blue)" />
        <Movement label="Decreased" amount={-w.decreased} sub="existing deals revised down" currency={currency} tone="var(--reddeep)" />
        <Movement
          label="Won"
          amount={-w.won}
          sub={w.wonAtClose === w.won ? `${w.counts.won} closed won` : `${w.counts.won} closed won — booked at ${money(w.wonAtClose, currency)}`}
          currency={currency}
          tone="var(--green)"
        />
        <Movement label="Lost" amount={-w.lost} sub={`${w.counts.lost} closed lost`} currency={currency} tone="var(--reddeep)" />
        <Movement label="Removed" amount={-w.removed} sub={`${w.counts.removed} deleted or merged away`} currency={currency} tone="var(--t55)" />

        <div style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "9px 0 2px" }}>
          <div style={{ width: 150, flexShrink: 0, fontSize: 12.5, fontWeight: 700 }}>Open pipeline now</div>
          <div style={{ flex: 1, fontSize: 11.5, color: net >= 0 ? "var(--green)" : "var(--reddeep)" }}>
            {net === 0 ? "no net change" : `${net > 0 ? "+" : "−"}${money(Math.abs(net), currency)} net`}
          </div>
          <div style={{ fontFamily: "var(--mono)", fontSize: 13, fontWeight: 700 }}>{money(w.ending, currency)}</div>
        </div>
      </div>

      {(w.counts.slipped > 0 || w.counts.pulledIn > 0) && (
        <div style={{ padding: "0 18px 14px", fontSize: 11.5, color: "var(--t55)" }}>
          {w.counts.slipped > 0 && (
            <>
              <b style={{ color: "var(--reddeep)" }}>{w.counts.slipped} deal{w.counts.slipped === 1 ? "" : "s"} slipped</b>{" "}
              ({money(w.slippedValue, currency)}) — still open, close date pushed out.
            </>
          )}
          {w.counts.slipped > 0 && w.counts.pulledIn > 0 && <> · </>}
          {w.counts.pulledIn > 0 && <>{w.counts.pulledIn} pulled in.</>}
        </div>
      )}

      {w.top.length > 0 && (
        <div className="tablewrap">
          <table>
            <thead>
              <tr>
                <th>Biggest movements</th>
                <th className="num">Change</th>
              </tr>
            </thead>
            <tbody>
              {w.top.map((m) => (
                <tr key={m.opportunityId}>
                  <td>
                    <Link href={`/d/opportunities/${m.opportunityId}`} style={{ fontWeight: 600 }}>{m.name}</Link>
                  </td>
                  <td className="num" style={{ fontFamily: "var(--mono)", color: m.delta > 0 ? "var(--green)" : "var(--reddeep)" }}>
                    {m.delta > 0 ? "+" : "−"}{money(Math.abs(m.delta), currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default async function ForecastPage({ searchParams }: { searchParams: Promise<{ scope?: string }> }) {
  const { scope: scopeRaw } = await searchParams;
  const scope = parseOwnerScope(scopeRaw);
  const user = await getCurrentUser().catch(() => null);
  // Demo mode has no real users and no account owners, so every narrowed scope would come back
  // empty — fall back to "all" and hide the switcher rather than show an empty forecast.
  const scopable = hasDb() && user != null;
  const ownerIds = scopable ? await ownerScopeIds(getDb(), scope, user.id) : null;
  const [forecast, currency] = await Promise.all([getForecast(ownerIds), getCurrentCurrency()]);
  const byKey = new Map(forecast.buckets.map((b) => [b.key, b]));

  // M171 — forecast history. Needs two distinct snapshot days to say anything, so the card is
  // absent (with an explanation) until the nightly cron has run at least twice.
  let waterfall: PipelineWaterfall | null = null;
  let snapshotDays = 0;
  if (hasDb()) {
    const db = getDb();
    const dates = await listSnapshotDates(db, 2);
    snapshotDays = dates.length;
    const latest = dates[0];
    if (latest) {
      const target = new Date();
      target.setDate(target.getDate() - WATERFALL_LOOKBACK_DAYS);
      // Fall back to the oldest day we have when history is younger than the lookback window —
      // a 3-day-old comparison beats no card at all, and the header states the real dates.
      const from = (await nearestSnapshotDate(db, ymd(target))) ?? dates[dates.length - 1];
      if (from && from !== latest) waterfall = await getPipelineWaterfall(db, from, latest, ownerIds);
    }
  }
  const thisMonth = byKey.get("this_month")!;
  const totalOpen = forecast.buckets.reduce((s, b) => s + b.opps.length, 0);
  const totalWeighted = forecast.buckets.reduce((s, b) => s + b.weighted, 0);

  return (
    <>
      <Hero
        eyebrow={<>Forecast <Sep /> {totalOpen} open opportunities</>}
        lead="What's actually"
        res="coming in."
        stats={
          <>
            <b>{money(Math.round(totalWeighted), currency)}</b> weighted across the open pipeline <Sep />{" "}
            Commit / Best Case are rolled up from each stage&apos;s own probability (Admin → Pipeline) — no separate forecast field to keep in sync.
          </>
        }
      />

      {scopable && (
        <>
          <div className="tabs">
            {(Object.keys(SCOPE_LABEL) as OwnerScope[]).map((s) => (
              <Link key={s} href={`/d/forecast?scope=${s}`} className={"tab" + (s === scope ? " on" : "")}>
                {SCOPE_LABEL[s]}
              </Link>
            ))}
          </div>
          <div style={{ height: 14 }} />
        </>
      )}

      <div className="kpis">
        <div className="kpi" style={{ "--accent": "var(--mint)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Closed this month</span>
            <span className="kpi-ic"><Icon name="check" /></span>
          </div>
          <div className="kpi-v">{money(forecast.closedWonThisMonth, currency)}</div>
          <div className="kpi-m">{forecast.closedWonCount} deal{forecast.closedWonCount === 1 ? "" : "s"} won</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--org)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Commit — this month</span>
            <span className="kpi-ic"><Icon name="target" /></span>
          </div>
          <div className="kpi-v">{money(Math.round(thisMonth.commit), currency)}</div>
          <div className="kpi-m">stage probability ≥ 75%</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--p)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Best case — this month</span>
            <span className="kpi-ic"><Icon name="target" /></span>
          </div>
          <div className="kpi-v">{money(Math.round(thisMonth.bestCase), currency)}</div>
          <div className="kpi-m">stage probability ≥ 40%</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--blue)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Pipeline — this month</span>
            <span className="kpi-ic"><Icon name="dashboard" /></span>
          </div>
          <div className="kpi-v">{money(thisMonth.pipeline, currency)}</div>
          <div className="kpi-m">{thisMonth.opps.length} opportunit{thisMonth.opps.length === 1 ? "y" : "ies"} expected to close</div>
        </div>
      </div>

      <div style={{ height: 18 }} />

      {waterfall ? (
        <Waterfall w={waterfall} currency={currency} />
      ) : (
        hasDb() && (
          <div className="note" style={{ marginBottom: 16 }}>
            <Icon name="sparkles" />
            <span>
              {snapshotDays === 0
                ? "Forecast history starts tonight — the daily snapshot runs at 05:00, and this becomes a pipeline waterfall once there are two days to compare."
                : "One day of history so far. The waterfall appears after tomorrow's snapshot."}
            </span>
          </div>
        )
      )}

      {DISPLAY_ORDER.map((key) => {
        const bucket = byKey.get(key)!;
        if (bucket.opps.length === 0) return null;
        const isOverdue = key === "overdue";
        const isNoDate = key === "no_date";
        return (
          <div key={key} style={{ marginBottom: 16 }} className="card">
            <div className="card-h">
              <h2 style={{ color: isOverdue ? "var(--reddeep)" : undefined }}>{bucket.label}</h2>
              <div className="r" style={{ gap: 10, alignItems: "center" }}>
                {!isNoDate && <Chip>{money(Math.round(bucket.weighted), currency)} weighted</Chip>}
                <span style={{ fontSize: 12, color: "var(--t55)" }}>
                  {money(bucket.pipeline, currency)} · {bucket.opps.length} opp{bucket.opps.length === 1 ? "" : "s"}
                </span>
              </div>
            </div>
            {isNoDate && (
              <div style={{ padding: "0 18px 4px", fontSize: 11.5, color: "var(--t55)" }}>
                No expected close date set — these don&apos;t factor into any month above. Set one from each opportunity&apos;s Overview card.
              </div>
            )}
            <div className="tablewrap">
              <table>
                <thead>
                  <tr>
                    <th>Opportunity</th>
                    <th>Account</th>
                    <th>Stage</th>
                    <th>Expected close</th>
                    <th>Value</th>
                  </tr>
                </thead>
                <tbody>
                  {bucket.opps.map((o) => (
                    <tr key={o.id}>
                      <td>
                        <Link href={`/d/opportunities/${o.id}`} style={{ fontWeight: 600 }}>{o.name}</Link>
                      </td>
                      <td style={{ color: "var(--t55)" }}>{o.account}</td>
                      <td>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <span className="dot" style={{ background: stageColor[o.stage] ?? "#969696" }} />
                          {o.stage}
                        </span>
                      </td>
                      <td style={{ color: o.expectedCloseDate ? undefined : "var(--t40)", fontSize: 12 }}>
                        {o.expectedCloseDate ? fmtDate(o.expectedCloseDate) : "Not set"}
                      </td>
                      <td className="num" style={{ fontFamily: "var(--mono)" }}>{money(o.value, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}

      {totalOpen === 0 && (
        <div className="note">
          <Icon name="sparkles" />
          <span>
            {scope === "all"
              ? "No open opportunities yet — the forecast fills in once deals are on the pipeline."
              : `No open opportunities owned by ${scope === "mine" ? "you" : "your team"}. Switch to Whole company to see the rest.`}
          </span>
        </div>
      )}
    </>
  );
}

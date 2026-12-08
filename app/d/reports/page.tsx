import { Hero, Sep, Chip } from "@/components/crm/primitives";
import { money } from "@/lib/crm-data";
import { getSourcePerformance, getWinLossReport } from "@/lib/data/deals";
import { getCurrentCurrency } from "@/lib/db/org-settings";
import SourcePerformanceTable from "@/components/deals/SourcePerformanceTable";

export const metadata = { title: "Deals · Reports — Nyra" };
export const dynamic = "force-dynamic";

/** A labeled horizontal bar, width proportional to `value/max` — the same "boring div, not a
 *  chart library" approach as everywhere else data gets visualized in this app (see
 *  RevenueFunnel.tsx's own header for why a hand-rolled shape beat pulling in a dependency there
 *  too). Floored at 2% so a real non-zero value never renders as an invisible sliver. */
function Bar({ label, value, max, formatted, tone, dim }: { label: string; value: number; max: number; formatted: string; tone: string; dim?: boolean }) {
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "5px 0", opacity: dim ? 0.6 : 1 }}>
      <div style={{ width: 150, flexShrink: 0, fontSize: 12.5, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</div>
      <div style={{ flex: 1, height: 8, borderRadius: 4, background: "var(--hair)", overflow: "hidden" }}>
        <div style={{ width: `${pct}%`, height: "100%", background: tone, borderRadius: 4 }} />
      </div>
      <div style={{ width: 110, textAlign: "right", flexShrink: 0, fontFamily: "var(--mono)", fontSize: 11.5, fontWeight: 600, color: "var(--t55)" }}>{formatted}</div>
    </div>
  );
}

export default async function ReportsPage() {
  const [sources, winLoss, currency] = await Promise.all([getSourcePerformance(), getWinLossReport(), getCurrentCurrency()]);
  const maxWon = Math.max(1, ...sources.map((s) => s.wonValue));
  const maxReason = Math.max(1, ...winLoss.byReason.map((r) => r.count));
  const rankedSources = sources.filter((s) => s.wonValue > 0);

  return (
    <>
      <Hero
        eyebrow={<>Reports <Sep /> source performance & win/loss</>}
        lead="What's working."
        res="What isn't."
        stats={<>Two curated views — real numbers from your own pipeline, no benchmarks or estimates mixed in.</>}
      />

      {/* The two views side by side — the source table needs the width, the win/loss summary is a
          short rail — so both answers are visible without scrolling. */}
      <div className="dashrow wide" style={{ marginTop: 22 }}>
      <div className="card">
        <div className="card-h">
          <h2>Source performance</h2>
          <span style={{ fontSize: 11.5, color: "var(--t55)" }}>Ranked by Closed Won value</span>
        </div>
        {rankedSources.length > 0 && (
          <div style={{ padding: "8px 18px 2px" }}>
            {rankedSources.map((s) => (
              <Bar key={s.source} label={s.source} value={s.wonValue} max={maxWon} formatted={money(s.wonValue, currency)} tone="var(--mint)" />
            ))}
          </div>
        )}
        <SourcePerformanceTable sources={sources} currency={currency} />
      </div>

      <div className="card">
        <div className="card-h">
          <h2>Win rate & loss reasons</h2>
          <Chip>{winLoss.winRate == null ? "No closed deals yet" : `${Math.round(winLoss.winRate * 100)}% win rate`}</Chip>
        </div>
        <div style={{ display: "flex", gap: 32, padding: "10px 18px 6px", flexWrap: "wrap" }}>
          <div>
            <div style={{ fontSize: 11, color: "var(--t55)", marginBottom: 2 }}>Won</div>
            <div style={{ fontSize: 19, fontWeight: 700, color: "var(--green)" }}>{money(winLoss.wonValue, currency)}</div>
            <div style={{ fontSize: 11, color: "var(--t40)" }}>{winLoss.wonCount} deal{winLoss.wonCount === 1 ? "" : "s"}</div>
          </div>
          <div>
            <div style={{ fontSize: 11, color: "var(--t55)", marginBottom: 2 }}>Lost</div>
            <div style={{ fontSize: 19, fontWeight: 700, color: "var(--reddeep)" }}>{money(winLoss.lostValue, currency)}</div>
            <div style={{ fontSize: 11, color: "var(--t40)" }}>{winLoss.lostCount} deal{winLoss.lostCount === 1 ? "" : "s"}</div>
          </div>
        </div>
        <div style={{ padding: "8px 18px 18px" }}>
          <div style={{ fontSize: 10.5, fontWeight: 600, color: "var(--t55)", marginBottom: 6, textTransform: "uppercase", letterSpacing: "0.05em" }}>
            Loss reasons
          </div>
          {winLoss.byReason.length === 0 ? (
            <div style={{ fontSize: 12, color: "var(--t40)" }}>No lost deals yet.</div>
          ) : (
            winLoss.byReason.map((r) => (
              <Bar
                key={r.reason}
                label={r.reason}
                value={r.count}
                max={maxReason}
                formatted={`${r.count} · ${money(r.value, currency)}`}
                tone={r.reason === "Not specified" ? "var(--t40)" : "var(--reddeep)"}
                dim={r.reason === "Not specified"}
              />
            ))
          )}
          {winLoss.byReason.some((r) => r.reason === "Not specified") && (
            <div style={{ fontSize: 11, color: "var(--t55)", marginTop: 8 }}>
              &ldquo;Not specified&rdquo; means a deal was marked Closed Lost with no reason picked — set one from that opportunity&apos;s Overview card.
            </div>
          )}
        </div>
      </div>
      </div>
    </>
  );
}

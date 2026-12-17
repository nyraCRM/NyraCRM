import Link from "next/link";
import { Hero, Sdot, Sep, AvG } from "@/components/crm/primitives";
import { money, currencySymbol, stageColor, senti } from "@/lib/crm-data";
import { listOpps, listContactsWithAccounts, getDealsFunnel, getClosedWonArrTrend, getClosedArrSummary, listStages, STAGNANT_DAYS } from "@/lib/data/deals";
import { getCurrentCurrency, getCurrentFiscalYearStartMonth } from "@/lib/db/org-settings";
import { hasDb, getDb } from "@/lib/db/client";
import { listLeadSourceRows } from "@/lib/db/lead-sources";
import NewRecord from "@/components/deals/NewRecord";
import RevenueFunnel from "@/components/deals/RevenueFunnel";
import DealStatsPanel, { OpenPipelineByStage } from "@/components/deals/DealStatsPanel";
import { createOpportunity } from "@/app/d/actions";

export const metadata = { title: "Deals · Dashboard — Nyra" };
export const dynamic = "force-dynamic"; // reads the DB per-request when DATABASE_URL is set

export default async function DealsDashboard() {
  const fyStartMonth = await getCurrentFiscalYearStartMonth();
  const [all, contactChoices, funnel, arrTrend, arrSummary, currency, sourceRows, stages] = await Promise.all([
    listOpps(),
    listContactsWithAccounts(),
    getDealsFunnel(),
    getClosedWonArrTrend(),
    getClosedArrSummary(fyStartMonth),
    getCurrentCurrency(),
    hasDb() ? listLeadSourceRows(getDb()) : Promise.resolve([]),
    listStages(),
  ]);
  const contactOpts = contactChoices.map((c) => ({ value: c.id, label: c.name }));
  const sourceOpts = sourceRows.map((s) => ({ value: s.label, label: s.label }));
  // M159 — per-stage forecast weight now lives on the stage row itself (Admin → Pipeline),
  // replacing the old hardcoded STAGE_WEIGHT literal that broke the moment a stage was renamed.
  const stageWeight = new Map(stages.map((s) => [s.label, (s.probability ?? 0) / 100]));
  const open = all.filter((o) => o.stage !== "Closed Won" && o.stage !== "Closed Lost");
  const won = all.filter((o) => o.stage === "Closed Won");
  const lost = all.filter((o) => o.stage === "Closed Lost");
  const pipeline = open.reduce((s, o) => s + o.value, 0);
  const weighted = open.reduce((s, o) => s + o.value * (stageWeight.get(o.stage) ?? 0), 0);
  const winRate = won.length + lost.length ? Math.round((won.length / (won.length + lost.length)) * 100) : 0;
  // M166 — stagnant redefined from days-in-stage to days-since-last-communication.
  const isStagnant = (o: (typeof open)[number]) => o.daysSinceActivity != null && o.daysSinceActivity >= STAGNANT_DAYS;
  const recent = [...open]
    .sort((a, b) => Number(isStagnant(b)) - Number(isStagnant(a)) || Number(b.fromOutreach) - Number(a.fromOutreach))
    .slice(0, 5);

  return (
    <div className="dashboard-page">
      <Hero
        lead="Deals dashboard"
        stats={
          <>
            <b>{open.length}</b> open opportunities <Sep /> <b>{money(pipeline, currency)}</b> open pipeline <Sep /> <b>{money(weighted, currency)}</b> weighted <Sep />{" "}
            <Sdot c={senti.happy} label={`${winRate}% win rate`} />
          </>
        }
        actions={
          <NewRecord
            button="New opportunity"
            buttonClass="pillbtn"
            title="New opportunity"
            subtitle="The contact you pick becomes the primary contact"
            icon="handshake"
            submitLabel="Create opportunity"
            action={createOpportunity}
            disabledReason={contactOpts.length === 0 ? "Add a contact on an account first — an opportunity belongs to a contact." : undefined}
            fields={[
              { name: "name", label: "Opportunity name", required: true, full: true, placeholder: "Cognitive OS rollout" },
              { name: "primaryContactId", label: "Primary contact", type: "select", required: true, options: contactOpts },
              { name: "stageLabel", label: "Stage", type: "select", options: stages.map((s) => ({ value: s.label, label: s.label })) },
              { name: "sourceLabel", label: "Source", type: "select", options: sourceOpts },
              { name: "estimatedValue", label: `Estimated value (${currencySymbol(currency)})`, type: "number", placeholder: "25000" },
            ]}
          />
        }
      />

      <div className="dashboard-grid">
        <div>
          <RevenueFunnel data={funnel} currency={currency} />
        </div>
        <div>
          <DealStatsPanel
            arrTrend={arrTrend}
            arrSummary={arrSummary}
            won={won.length}
            lost={lost.length}
            open={open.length}
            winRate={winRate}
            currency={currency}
          />
        </div>
      </div>

      <div className="dashboard-grid">
        <div>
      <div className="card">
        <div className="card-h">
          <h2>Needs attention</h2>
          <div className="r">
            <Link href="/d/opportunities" className="see">All</Link>
          </div>
        </div>
        <div style={{ padding: "2px 0" }}>
          {recent.length === 0 && (
            <div style={{ fontSize: 12, color: "var(--t40)", padding: "12px 18px" }}>No open opportunities yet.</div>
          )}
          {recent.map((o) => (
            <Link key={o.id} href={`/d/opportunities/${o.id}`} className="seqperf" style={{ display: "flex", alignItems: "center", gap: 11 }}>
              <span className="dot" style={{ background: stageColor[o.stage], width: 8, height: 8, flex: "0 0 auto" }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 12.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{o.name}</div>
                <div style={{ fontSize: 11, color: isStagnant(o) ? "var(--reddeep)" : "var(--t55)" }}>
                  {o.account} · {o.stage}{o.fromOutreach ? " · from Outreach" : ""}
                  {isStagnant(o) ? ` · stagnant ${o.daysSinceActivity}d` : ""}
                </div>
              </div>
              <span style={{ marginLeft: "auto", fontFamily: "var(--mono)", fontSize: 11, fontWeight: 700 }}>{money(o.value, currency)}</span>
            </Link>
          ))}
        </div>
      </div>

        </div>
        <div>
          <OpenPipelineByStage pipelineStages={funnel.stages.filter((s) => s.label !== "Closed Won")} currency={currency} />
        </div>
      </div>

      {/* recently won */}
      <div style={{ height: 16 }} />
      <div className="card">
        <div className="card-h">
          <h2>Closed won</h2>
        </div>
        <div className="tablewrap">
          <table>
            <thead>
              <tr>
                <th>Opportunity</th>
                <th>Account</th>
                <th className="num">Value</th>
                <th>Document</th>
              </tr>
            </thead>
            <tbody>
              {won.length === 0 && (
                <tr><td colSpan={4} style={{ color: "var(--t40)", fontSize: 12 }}>No closed-won deals yet.</td></tr>
              )}
              {won.map((o, i) => (
                <tr key={o.id}>
                  <td>
                    <Link href={`/d/opportunities/${o.id}`} style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 600 }}>
                      <AvG name={o.name} i={i} s={26} />
                      {o.name}
                    </Link>
                  </td>
                  <td style={{ color: "var(--t55)" }}>{o.account}</td>
                  <td className="num">{money(o.value, currency)}</td>
                  <td style={{ fontFamily: "var(--mono)", fontSize: 11, color: "var(--t55)" }}>{o.docNo ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

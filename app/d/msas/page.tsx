import { totalInCurrency, xeRateLabel } from "@/lib/currency/xe";
import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import { money, currencySymbol } from "@/lib/crm-data";
import { listMsas, listOpps } from "@/lib/data/deals";
import NewRecord from "@/components/deals/NewRecord";
import MsasTable from "@/components/deals/MsasTable";
import { createMsa } from "@/app/d/actions";
import { hasDb } from "@/lib/db/client";
import { getCurrentCurrency } from "@/lib/db/org-settings";

export const metadata = { title: "Deals · MSAs — Nyra" };
export const dynamic = "force-dynamic";

const RENEWAL_WINDOW_DAYS = 30;

export default async function MsasPage() {
  const [rows, opps, currency] = await Promise.all([listMsas(), listOpps(), getCurrentCurrency()]);
  const oppOpts = opps.map((o) => ({ value: o.id, label: o.name }));
  const activeCount = rows.filter((m) => m.status === "Active").length;
  const total = await totalInCurrency(rows.filter((m) => m.status === "Active"), currency);
  const activeValue = total.value === null ? "—" : money(total.value, currency);
  const autoRenew = rows.filter((m) => m.autoRenew).length;
  const renewingSoon = rows.filter(
    (m) => m.status === "Active" && m.daysToExpiry != null && m.daysToExpiry >= 0 && m.daysToExpiry <= RENEWAL_WINDOW_DAYS
  );
  return (
    <>
      <Hero
        eyebrow={<>MSAs <Sep /> {rows.length} contracts</>}
        lead="Master service"
        res="agreements."
        stats={<>Signed contracts at the opportunity level — separate from the money chain.</>}
        actions={
          <NewRecord
            button="New MSA"
            title="New MSA"
            subtitle="A signed contract on an opportunity"
            icon="file"
            submitLabel="Create MSA"
            action={createMsa}
            disabledReason={oppOpts.length === 0 ? "Create an opportunity first — an MSA belongs to one." : undefined}
            fields={[
              { name: "opportunityId", label: "Opportunity", type: "select", required: true, full: true, options: oppOpts },
              { name: "title", label: "Title", full: true, placeholder: "Master Service Agreement" },
              { name: "status", label: "Status", type: "select", options: ["Draft", "Sent", "Signed", "Active", "Expired", "Terminated"].map((v) => ({ value: v, label: v })) },
              { name: "documentNumber", label: "Number", placeholder: "MSA-0012" },
              { name: "termMonths", label: "Term (months)", type: "number", placeholder: "12" },
              { name: "contractValue", label: `Contract value (${currencySymbol(currency)})`, type: "number", placeholder: "96000" },
            ]}
          />
        }
      />
      <div className="kpis">
        <div className="kpi" style={{ "--accent": "var(--mint)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Active</span>
            <span className="kpi-ic"><Icon name="file" /></span>
          </div>
          <div className="kpi-v">{activeCount}</div>
          <div className="kpi-m">of {rows.length} contracts</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--blue)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Active value</span>
            <span className="kpi-ic"><Icon name="target" /></span>
          </div>
          <div className="kpi-v">{activeValue}</div>
          <div className="kpi-m">{xeRateLabel(total) ?? currency}</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--p)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Auto-renew</span>
            <span className="kpi-ic"><Icon name="check" /></span>
          </div>
          <div className="kpi-v">{autoRenew}</div>
          <div className="kpi-m">of {rows.length} contracts</div>
        </div>
        {hasDb() && (
          <div className="kpi" style={{ "--accent": renewingSoon.length ? "var(--yel)" : "var(--mint)" } as React.CSSProperties}>
            <div className="kpi-top">
              <span className="kpi-l">Renewing soon</span>
              <span className="kpi-ic"><Icon name="clock" /></span>
            </div>
            <div className="kpi-v">{renewingSoon.length}</div>
            <div className="kpi-m">within {RENEWAL_WINDOW_DAYS} days</div>
          </div>
        )}
      </div>
      <MsasTable rows={rows} renewalWindowDays={RENEWAL_WINDOW_DAYS} />
    </>
  );
}

import { totalInCurrency, xeRateLabel } from "@/lib/currency/xe";
import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import { money } from "@/lib/crm-data";
import { listDocuments, listOpps } from "@/lib/data/deals";
import NewRecord from "@/components/deals/NewRecord";
import QuoteTable from "@/components/deals/QuoteTable";
import { createQuote } from "@/app/d/actions";
import { getCurrentCurrency, CURRENCIES } from "@/lib/db/org-settings";

// Reached from within an Opportunity (not a sidebar surface). The money chain
// is a single status-driven record per opportunity: Quote → Invoice → Receipt.
export const metadata = { title: "Deals · Quote — Nyra" };
export const dynamic = "force-dynamic";

export default async function QuotePage() {
  const [rows, opps, currency] = await Promise.all([listDocuments(), listOpps(), getCurrentCurrency()]);
  const oppOpts = opps.map((o) => ({ value: o.id, label: o.name }));
  const total = await totalInCurrency(rows, currency);
  const displayTotal = total.value === null ? "—" : money(total.value, currency);
  const receipted = rows.filter((d) => d.status === "Receipt").length;
  return (
    <>
      <Hero
        eyebrow={<>Quote <Sep /> {rows.length} on the money chain</>}
        lead="Quote → Invoice"
        res="→ Receipt."
        stats="One status-driven record per opportunity."
        actions={
          <NewRecord
            button="New quote"
            title="New quote"
            subtitle="A document on an opportunity's money chain"
            icon="file"
            submitLabel="Create quote"
            action={createQuote}
            disabledReason={oppOpts.length === 0 ? "Create an opportunity first — a quote belongs to one." : undefined}
            fields={[
              { name: "opportunityId", label: "Opportunity", type: "select", required: true, full: true, options: oppOpts },
              { name: "status", label: "Stage of chain", type: "select", options: ["Quote", "Invoice", "Receipt"].map((v) => ({ value: v, label: v })) },
              { name: "documentNumber", label: "Number", placeholder: "QUO-0035" },
              { name: "subtotal", label: "Value net", type: "number", placeholder: "25000" },
              { name: "currency", label: "Currency", type: "select", defaultValue: currency, options: CURRENCIES.map((c) => ({ value: c.code, label: c.label })) },
            ]}
          />
        }
      />
      <div className="kpis">
        <div className="kpi" style={{ "--accent": "var(--p)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">On the chain</span>
            <span className="kpi-ic"><Icon name="file" /></span>
          </div>
          <div className="kpi-v">{rows.length}</div>
          <div className="kpi-m">documents</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--blue)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Total value</span>
            <span className="kpi-ic"><Icon name="target" /></span>
          </div>
          <div className="kpi-v">{displayTotal}</div>
          <div className="kpi-m">{xeRateLabel(total) ?? currency}</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--mint)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Receipted</span>
            <span className="kpi-ic"><Icon name="receipt" /></span>
          </div>
          <div className="kpi-v">{receipted}</div>
          <div className="kpi-m">fully collected</div>
        </div>
      </div>
      <QuoteTable rows={rows} />
    </>
  );
}

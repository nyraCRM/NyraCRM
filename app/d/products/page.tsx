import { totalInCurrency, xeRateLabel } from "@/lib/currency/xe";
import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import ProductsTable from "@/components/deals/ProductsTable";
import { money } from "@/lib/crm-data";
import { listProducts } from "@/lib/data/deals";
import { getCurrentCurrency } from "@/lib/db/org-settings";
import { getCurrentUser } from "@/lib/auth/dal";
import { isAdmin } from "@/lib/auth/rbac";

export const metadata = { title: "Deals · Products — Nyra" };
export const dynamic = "force-dynamic";

export default async function ProductsPage() {
  const [rows, user, currency] = await Promise.all([listProducts(), getCurrentUser().catch(() => null), getCurrentCurrency()]);
  const total = await totalInCurrency(rows.map(({ price, currency }) => ({ value: price, currency })), currency);
  const average = total.value === null ? "—" : money(total.value / (rows.length || 1), currency);
  const active = rows.filter((p) => p.active).length;
  return (
    <>
      <Hero
        eyebrow={<>Products <Sep /> {active} active SKUs</>}
        lead="The price book."
        res="Line items pull from here."
        stats="Quotes are built from line items referencing these catalog SKUs."
        actions={
          user && isAdmin(user.role) ? (
            <Link href="/admin/products" className="pillbtn dark">
              <Icon name="box" />
              Manage catalog
            </Link>
          ) : undefined
        }
      />
      <div className="kpis">
        <div className="kpi" style={{ "--accent": "var(--mint)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Active SKUs</span>
            <span className="kpi-ic"><Icon name="box" /></span>
          </div>
          <div className="kpi-v">{active}</div>
          <div className="kpi-m">of {rows.length} total</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--p)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Product lines</span>
            <span className="kpi-ic"><Icon name="layers" /></span>
          </div>
          <div className="kpi-v">{new Set(rows.map((p) => p.line)).size}</div>
          <div className="kpi-m">in the catalog</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--blue)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Avg list price</span>
            <span className="kpi-ic"><Icon name="target" /></span>
          </div>
          <div className="kpi-v">{average}</div>
          <div className="kpi-m">{xeRateLabel(total) ?? currency}</div>
        </div>
      </div>
      <ProductsTable rows={rows} />
    </>
  );
}

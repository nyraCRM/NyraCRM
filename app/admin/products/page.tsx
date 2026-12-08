import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import { currencySymbol } from "@/lib/crm-data";
import { listProducts } from "@/lib/data/deals";
import NewRecord from "@/components/deals/NewRecord";
import ProductsAdmin from "@/components/admin/ProductsAdmin";
import { createProductAction } from "@/app/admin/actions";
import { authEnabled } from "@/lib/auth/config";
import { requireAdmin } from "@/lib/auth/dal";
import { getCurrentCurrency } from "@/lib/db/org-settings";

const opts = (xs: string[]) => xs.map((v) => ({ value: v, label: v }));

export const metadata = { title: "Admin · Products — Nyra" };
export const dynamic = "force-dynamic";

export default async function AdminProductsPage() {
  if (!authEnabled()) {
    return (
      <>
        <Hero
          eyebrow={<>Products <Sep /> catalog admin</>}
          lead="Manage the"
          res="price book."
          stats="Add and retire catalog SKUs. Available once the workspace is in production mode."
        />
        <div style={{ height: 20 }} />
        <div className="note">
          <Icon name="sparkles" />
          <span>
            The admin console is live in <b>production mode</b> only. Connect a database and set{" "}
            <code>SESSION_SECRET</code>, then sign in — product management appears here.
          </span>
        </div>
      </>
    );
  }

  await requireAdmin();
  const [rows, currency] = await Promise.all([listProducts(), getCurrentCurrency()]);
  const active = rows.filter((p) => p.active).length;

  return (
    <>
      <Hero
        eyebrow={<>Products <Sep /> catalog admin</>}
        lead="The"
        res="price book."
        stats="Quote line items reference these catalog SKUs — moved here from Deals (M44) so only Admins can add or retire one."
        actions={
          <NewRecord
            button="Add product"
            title="New product"
            subtitle="A catalog SKU / price-book entry"
            icon="box"
            submitLabel="Add product"
            action={createProductAction}
            fields={[
              { name: "sku", label: "SKU", required: true, placeholder: "PRO-SEAT" },
              { name: "name", label: "Name", required: true, placeholder: "Pro — per seat" },
              { name: "listPrice", label: `List price (${currencySymbol(currency)})`, type: "number", placeholder: "1200" },
              { name: "productLine", label: "Product Type", type: "select", options: opts(["Kit", "Pro", "Insights", "Enterprise"]) },
              { name: "unit", label: "Unit", type: "select", options: opts(["per seat", "per user", "flat", "per day"]) },
              { name: "billingFrequency", label: "Billing", type: "select", options: opts(["one-off", "monthly", "annual"]) },
              { name: "active", label: "Status", type: "select", options: opts(["Active", "Retired"]) },
            ]}
          />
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
      </div>
      <ProductsAdmin rows={rows} />
    </>
  );
}

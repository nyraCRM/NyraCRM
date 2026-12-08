"use client";
/* Admin -> Products row actions (Edit / Retire). The page itself stays a server component for the
   Hero/KPIs/"Add product" modal (NewRecord); this client island owns just the table body so an
   edit or retire doesn't need a full page reload's worth of re-fetching to reflect. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Chip } from "@/components/crm/primitives";
import { prodLineMeta, money, currencySymbol } from "@/lib/crm-data";
import { updateProductAction, toggleProductActiveAction } from "@/app/admin/actions";
import type { ProductView } from "@/lib/data/deals";

type ActionResult = { ok: boolean; message?: string; error?: string };

const PRODUCT_LINES = ["Kit", "Pro", "Insights", "Enterprise"];
const UNITS = ["per seat", "per user", "flat", "per day"];
const BILLING = ["one-off", "monthly", "annual"];

export default function ProductsAdmin({ rows }: { rows: ProductView[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const msgTone = msg?.ok ? "var(--mint)" : "var(--red)";

  function run(fn: () => Promise<ActionResult>) {
    start(async () => {
      const r = await fn();
      setMsg({ ok: r.ok, text: r.ok ? (r.message ?? "Done.") : (r.error ?? "Failed.") });
      if (r.ok) router.refresh();
    });
  }

  return (
    <div className="card">
      {msg && (
        <div
          role="status"
          aria-live="polite"
          style={{
            margin: 18,
            marginBottom: 0,
            fontSize: 12,
            color: msgTone,
            background: `color-mix(in srgb, ${msgTone} 10%, transparent)`,
            border: `1px solid color-mix(in srgb, ${msgTone} 30%, transparent)`,
            borderRadius: "var(--r-md)",
            padding: "8px 11px",
          }}
        >
          {msg.text}
        </div>
      )}
      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              <th>SKU</th>
              <th>Name</th>
              <th>Product Type</th>
              <th>Unit</th>
              <th>Billing</th>
              <th>List price</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={8} style={{ color: "var(--t40)", fontSize: 12 }}>No products in the catalog yet.</td></tr>
            )}
            {rows.map((p) =>
              editingId === p.id ? (
                <EditRow
                  key={p.id}
                  product={p}
                  pending={pending}
                  onCancel={() => setEditingId(null)}
                  onSave={(fd) =>
                    run(async () => {
                      const r = await updateProductAction(p.id, fd);
                      if (r.ok) setEditingId(null);
                      return r;
                    })
                  }
                />
              ) : (
                <tr key={p.id} style={{ opacity: p.active ? 1 : 0.55 }}>
                  <td style={{ fontFamily: "var(--mono)", fontSize: 11.5, fontWeight: 600 }}>{p.sku}</td>
                  <td style={{ fontWeight: 600 }}>{p.name}</td>
                  <td>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <span className="dot" style={{ background: prodLineMeta[p.line] ?? "#969696" }} />
                      {p.line}
                    </span>
                  </td>
                  <td style={{ color: "var(--t55)" }}>{p.unit}</td>
                  <td><Chip>{p.freq}</Chip></td>
                  <td className="num" style={{ fontFamily: "var(--mono)" }}>{money(p.price, p.currency)}</td>
                  <td style={{ color: p.active ? "var(--mint)" : "var(--t40)", fontSize: 12, fontWeight: 600 }}>
                    {p.active ? "Active" : "Retired"}
                  </td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    <button className="tab" disabled={pending} onClick={() => setEditingId(p.id)}>Edit</button>{" "}
                    <button
                      className="tab"
                      disabled={pending}
                      onClick={() => {
                        if (p.active && !window.confirm(`Retire "${p.name}"? It stays visible on past quotes but won't be offered on new ones.`)) return;
                        run(() => toggleProductActiveAction(p.id, !p.active));
                      }}
                    >
                      {p.active ? "Retire" : "Reactivate"}
                    </button>
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function EditRow({
  product,
  pending,
  onCancel,
  onSave,
}: {
  product: ProductView;
  pending: boolean;
  onCancel: () => void;
  onSave: (fd: FormData) => void;
}) {
  return (
    <tr style={{ borderTop: "1px solid var(--hair)" }}>
      <td colSpan={8} style={{ padding: "12px 18px" }}>
        <form action={onSave} style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
          <div className="field" style={{ minWidth: 140 }}>
            <label htmlFor={`p-sku-${product.id}`}>SKU</label>
            <input id={`p-sku-${product.id}`} name="sku" defaultValue={product.sku} required autoFocus />
          </div>
          <div className="field" style={{ minWidth: 180, flex: 1 }}>
            <label htmlFor={`p-name-${product.id}`}>Name</label>
            <input id={`p-name-${product.id}`} name="name" defaultValue={product.name} required />
          </div>
          <div className="field" style={{ minWidth: 130 }}>
            <label htmlFor={`p-price-${product.id}`}>List price ({currencySymbol(product.currency)})</label>
            <input id={`p-price-${product.id}`} name="listPrice" type="number" defaultValue={product.price} />
          </div>
          <div className="field" style={{ minWidth: 130 }}>
            <label htmlFor={`p-line-${product.id}`}>Product Type</label>
            <select id={`p-line-${product.id}`} name="productLine" defaultValue={product.line}>
              {PRODUCT_LINES.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </div>
          <div className="field" style={{ minWidth: 110 }}>
            <label htmlFor={`p-unit-${product.id}`}>Unit</label>
            <select id={`p-unit-${product.id}`} name="unit" defaultValue={product.unit}>
              {UNITS.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </div>
          <div className="field" style={{ minWidth: 110 }}>
            <label htmlFor={`p-freq-${product.id}`}>Billing</label>
            <select id={`p-freq-${product.id}`} name="billingFrequency" defaultValue={product.freq}>
              {BILLING.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </div>
          <div className="field" style={{ minWidth: 110 }}>
            <label htmlFor={`p-active-${product.id}`}>Status</label>
            <select id={`p-active-${product.id}`} name="active" defaultValue={product.active ? "Active" : "Retired"}>
              <option value="Active">Active</option>
              <option value="Retired">Retired</option>
            </select>
          </div>
          <div style={{ display: "flex", gap: 6, marginLeft: "auto" }}>
            <button type="button" className="tab" disabled={pending} onClick={onCancel}>Cancel</button>
            <button type="submit" className="pillbtn dark" disabled={pending}>{pending ? "Saving…" : "Save"}</button>
          </div>
        </form>
      </td>
    </tr>
  );
}

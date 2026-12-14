"use client";
import { AskRecord } from "@/components/crm/AskNyra";
import { useState } from "react";
import { Chip } from "@/components/crm/primitives";
import { Icon } from "@/components/crm/icons";
import { prodLineMeta, money } from "@/lib/crm-data";
import type { ProductView } from "@/lib/data/deals";

const PAGE_SIZE = 25;

export default function ProductsTable({ rows }: { rows: ProductView[] }) {
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const paged = rows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return (
    <div className="card">
      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              <th>SKU</th>
              <th>Name</th>
              <th>Line</th>
              <th>Unit</th>
              <th>Billing</th>
              <th>List price</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={7} style={{ color: "var(--t40)", fontSize: 12 }}>No products in the catalog yet.</td></tr>
            )}
            {paged.map((p) => (
              <tr key={p.id} style={{ opacity: p.active ? 1 : 0.55 }}>
                <td style={{ fontFamily: "var(--mono)", fontSize: 11.5, fontWeight: 600 }}>{p.sku}</td>
                <td style={{ fontWeight: 600 }}>{p.name}<AskRecord row object="products" id={p.id} name={p.name} /></td>
                <td>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <span className="dot" style={{ background: prodLineMeta[p.line] ?? "#969696" }} />
                    {p.line}
                  </span>
                </td>
                <td style={{ color: "var(--t55)" }}>{p.unit}</td>
                <td><Chip>{p.freq}</Chip></td>
                <td className="num" style={{ fontFamily: "var(--mono)" }}>{money(p.price, p.currency)}</td>
                <td style={{ color: p.active ? "#3DD680" : "var(--t40)", fontSize: 12, fontWeight: 600 }}>
                  {p.active ? "Active" : "Retired"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > PAGE_SIZE && (
        <div className="pager">
          <span>{rows.length} products</span>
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
    </div>
  );
}

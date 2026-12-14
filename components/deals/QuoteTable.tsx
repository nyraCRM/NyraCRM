"use client";
import { AskRecord } from "@/components/crm/AskNyra";
import { useState } from "react";
import Link from "next/link";
import { DocChip, AvG } from "@/components/crm/primitives";
import { Icon } from "@/components/crm/icons";
import { money } from "@/lib/crm-data";
import type { DocView } from "@/lib/data/deals";

const PAGE_SIZE = 25;
const FLOW = ["Quote", "Invoice", "Receipt"];

export default function QuoteTable({ rows }: { rows: DocView[] }) {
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
              <th>Document</th>
              <th>Opportunity</th>
              <th>Account</th>
              <th>Stage of chain</th>
              <th>Value (net)</th>
              <th>Opened</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={6} style={{ color: "var(--t40)", fontSize: 12 }}>No quotes yet.</td></tr>
            )}
            {paged.map((d, i) => {
              const idx = FLOW.indexOf(d.status);
              return (
                <tr key={d.id}>
                  <td>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <DocChip d={d.status} />
                      <span style={{ fontFamily: "var(--mono)", fontSize: 11.5, fontWeight: 600 }}>{d.docNo}</span><AskRecord row object="commercial_documents" id={d.id} name={d.docNo} />
                    </div>
                  </td>
                  <td>
                    <Link href={`/d/opportunities/${d.oppId}`} style={{ display: "flex", alignItems: "center", gap: 9, fontWeight: 600 }}>
                      <AvG name={d.oppName} i={i} s={24} />
                      {d.oppName}
                    </Link>
                  </td>
                  <td style={{ color: "var(--t55)" }}>{d.account}</td>
                  <td>
                    <span style={{ display: "inline-flex", gap: 5 }}>
                      {FLOW.map((f, fi) => (
                        <span
                          key={f}
                          title={f}
                          style={{
                            width: 22, height: 4, borderRadius: 2,
                            background: fi <= idx ? "var(--p)" : "var(--line)",
                          }}
                        />
                      ))}
                    </span>
                  </td>
                  <td className="num" style={{ fontFamily: "var(--mono)" }}>{money(d.value, d.currency)}</td>
                  <td style={{ color: "var(--t55)" }}>{d.opened}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length > PAGE_SIZE && (
        <div className="pager">
          <span>{rows.length} documents</span>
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

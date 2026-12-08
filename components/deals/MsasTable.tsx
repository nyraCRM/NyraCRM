"use client";
import { useState } from "react";
import Link from "next/link";
import { AvG } from "@/components/crm/primitives";
import { Icon } from "@/components/crm/icons";
import { msaMeta, money } from "@/lib/crm-data";
import type { MsaView } from "@/lib/data/deals";

const PAGE_SIZE = 25;

export default function MsasTable({ rows, renewalWindowDays }: { rows: MsaView[]; renewalWindowDays: number }) {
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
              <th>MSA</th>
              <th>Account</th>
              <th>Opportunity</th>
              <th>Status</th>
              <th>Term</th>
              <th>Effective → Expiry</th>
              <th>Value</th>
              <th>Renewal</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={8} style={{ color: "var(--t40)", fontSize: 12 }}>No MSAs yet.</td></tr>
            )}
            {paged.map((m, i) => (
              <tr key={m.id}>
                <td style={{ fontFamily: "var(--mono)", fontSize: 11.5, fontWeight: 600 }}>{m.docNo}</td>
                <td>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 600 }}>
                    <AvG name={m.account} i={i} s={26} />
                    {m.account}
                  </div>
                </td>
                <td>
                  <Link href={`/d/opportunities/${m.oppId}`} style={{ color: "var(--t55)" }}>{m.oppName}</Link>
                </td>
                <td>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: 12 }}>
                    <span className="dot" style={{ background: msaMeta[m.status] ?? "#969696" }} />
                    {m.status}
                  </span>
                </td>
                <td className="num">{m.term} mo</td>
                <td style={{ fontSize: 12, color: m.status === "Active" && m.daysToExpiry != null && m.daysToExpiry >= 0 && m.daysToExpiry <= renewalWindowDays ? "var(--yel)" : "var(--t55)" }}>
                  {m.effective} → {m.expiry}
                  {m.status === "Active" && m.daysToExpiry != null && m.daysToExpiry >= 0 && m.daysToExpiry <= renewalWindowDays && (
                    <> · {m.daysToExpiry}d left</>
                  )}
                </td>
                <td className="num" style={{ fontFamily: "var(--mono)" }}>{money(m.value, m.currency)}</td>
                <td style={{ fontSize: 12, color: m.autoRenew ? "#3DD680" : "var(--t40)" }}>
                  {m.autoRenew ? "Auto-renew" : "Manual"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > PAGE_SIZE && (
        <div className="pager">
          <span>{rows.length} MSAs</span>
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

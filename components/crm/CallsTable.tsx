"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/crm/primitives";
import { Icon } from "@/components/crm/icons";
import RecordSearch from "@/components/crm/RecordSearch";
import { callKindMeta } from "@/lib/crm-data";
import type { CallLogRow } from "@/lib/data/calls";

const PAGE_SIZE = 25;

export default function CallsTable({ rows }: { rows: CallLogRow[] }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => [r.name, r.account, r.subject, r.notes].filter(Boolean).join(" ").toLowerCase().includes(q));
  }, [rows, query]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  if (!rows.length) {
    return <div className="empty">No calls logged yet — outcomes appear here as soon as the dialer disposes a call.</div>;
  }
  return (
    <>
      <div style={{ padding: "0 18px 12px" }}>
        <RecordSearch
          value={query}
          onChange={(v) => {
            setQuery(v);
            setPage(1); // a new search should always land back on page 1, not wherever the old result set left off
          }}
          placeholder="Search calls…"
        />
      </div>
    <div className="tablewrap">
      <table>
        <thead>
          <tr>
            <th>Contact</th>
            <th>Account</th>
            <th>Outcome</th>
            <th>Notes</th>
            <th>Operator</th>
            <th>When</th>
          </tr>
        </thead>
        <tbody>
          {rows.length > 0 && filtered.length === 0 && (
            <tr><td colSpan={6} style={{ color: "var(--t40)", fontSize: 12 }}>No calls match &ldquo;{query}&rdquo;.</td></tr>
          )}
          {paged.map((r) => (
            <tr
              key={r.id}
              className={r.leadId ? "rowlink" : ""}
              onClick={r.leadId ? () => router.push(`/o/leads/${r.leadId}`) : undefined}
            >
              <td style={{ fontWeight: 600 }}>{r.name}</td>
              <td>{r.account}</td>
              <td><Badge txt={r.subject} c={callKindMeta[r.kind] ?? "#969696"} /></td>
              <td style={{ color: "var(--t55)" }}>{r.notes || "—"}</td>
              <td style={{ color: "var(--t55)", textTransform: "capitalize" }}>{r.operator || "—"}</td>
              <td style={{ color: "var(--t55)", fontFamily: "var(--mono)", fontSize: 11 }}>{r.when}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {filtered.length > PAGE_SIZE && (
      <div className="pager">
        <span>{filtered.length} calls</span>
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
    </>
  );
}

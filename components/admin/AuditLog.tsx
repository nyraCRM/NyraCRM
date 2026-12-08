"use client";
import { useState, useTransition } from "react";
import type { AuditRow } from "@/lib/audit";
import { Icon } from "@/components/crm/icons";
import { loadMoreAuditLogAction } from "@/app/admin/actions";

/* Colour by the entity prefix of the action (account.created → "account"). Rendered as a dot
   background (below), not text, so "user" keeps --red rather than the text-safe --reddeep. */
const TINT: Record<string, string> = {
  account: "#8B78F5", opportunity: "#F28B68", contact: "#1A8AF6", lead: "#E24AF2",
  product: "#3DD680", document: "#E6B800", msa: "#6B6878", user: "var(--red)",
};

function fmt(d: Date | string): string {
  return new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/* Client-side only — no export API yet, so the CSV is built straight from the rows
   already on the page. An /api export endpoint can replace this later if we need to
   export more than what's loaded (pagination, date-range filters, etc). */
function csvCell(v: string): string {
  return `"${v.replace(/"/g, '""')}"`;
}

function toCsv(rows: AuditRow[]): string {
  const lines = [["When", "Who", "Action", "Detail"].map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [fmt(r.createdAt), r.actorName ?? "System", r.action, r.summary ?? ""].map(csvCell).join(",")
    );
  }
  return lines.join("\r\n");
}

function exportCsv(rows: AuditRow[]) {
  const blob = new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

const PAGE_SIZE = 60;

export default function AuditLog({ rows }: { rows: AuditRow[] }) {
  const [loaded, setLoaded] = useState<AuditRow[]>(rows);
  // The initial page.tsx fetch is capped at PAGE_SIZE with no count — a full first page just means
  // "maybe more", confirmed for real once loadMoreAuditLogAction reports back.
  const [hasMore, setHasMore] = useState(rows.length === PAGE_SIZE);
  const [pending, start] = useTransition();

  function loadMore() {
    start(async () => {
      const r = await loadMoreAuditLogAction(loaded.length);
      setLoaded((prev) => [...prev, ...r.rows]);
      setHasMore(r.hasMore);
    });
  }

  return (
    <div className="card">
      <div className="card-h">
        <h3>Audit log</h3>
        <div className="r">
          <span className="chip">{loaded.length} recent events</span>
          <button
            type="button"
            className="pillbtn"
            onClick={() => exportCsv(loaded)}
            disabled={loaded.length === 0}
          >
            <Icon name="download" />
            Export CSV
          </button>
        </div>
      </div>
      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>Action</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {loaded.length === 0 && (
              <tr><td colSpan={4} style={{ color: "var(--t40)", fontSize: 12 }}>No activity yet.</td></tr>
            )}
            {loaded.map((r) => {
              const entity = r.action.split(".")[0];
              return (
                <tr key={r.id}>
                  <td style={{ color: "var(--t55)", whiteSpace: "nowrap" }}>{fmt(r.createdAt)}</td>
                  <td style={{ fontWeight: 600 }}>{r.actorName ?? "System"}</td>
                  <td>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                      <span className="dot" style={{ background: TINT[entity] ?? "#969696", width: 7, height: 7 }} />
                      <span style={{ fontFamily: "var(--mono)", fontSize: 11 }}>{r.action}</span>
                    </span>
                  </td>
                  <td style={{ color: "var(--t55)" }}>{r.summary ?? "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {hasMore && (
        <div style={{ padding: 14, textAlign: "center" }}>
          <button type="button" className="tab" onClick={loadMore} disabled={pending}>
            {pending ? "Loading…" : "Load more"}
          </button>
        </div>
      )}
    </div>
  );
}

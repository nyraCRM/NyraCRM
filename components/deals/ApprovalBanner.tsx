"use client";
/* The approval control on an opportunity (M172), rendered above the configurable card grid
   rather than inside it — deliberately: an admin reordering their record layout should not be
   able to hide the one control that unblocks a locked deal.

   Shows nothing at all when there is no pending request and no history, so a workspace with no
   approval processes never sees it. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { fmtDateTime } from "@/lib/format-date";
import { approveRequest, rejectRequest, recallRequest } from "@/app/d/actions";

export type ApprovalView = {
  id: string;
  status: string;
  note: string | null;
  decisionNote: string | null;
  submittedAt: Date | string;
  decidedAt: Date | string | null;
  submittedBy: string | null;
  submittedByName: string | null;
  decidedByName: string | null;
  targetStageLabel: string | null;
  processName: string | null;
};

const STATUS_TONE: Record<string, string> = {
  pending: "var(--org)",
  approved: "var(--green)",
  rejected: "var(--reddeep)",
  recalled: "var(--t55)",
};

export default function ApprovalBanner({
  pending,
  history,
  canDecide,
  currentUserId,
}: {
  pending: ApprovalView | null;
  history: ApprovalView[];
  /** Manager or Admin — the configured approver policy (lib/db/approvals.ts). */
  canDecide: boolean;
  currentUserId: string | null;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const settled = history.filter((h) => h.status !== "pending");
  if (!pending && settled.length === 0) return null;

  function run(fn: () => Promise<{ ok: boolean; error?: string }>) {
    setErr(null);
    start(async () => {
      const r = await fn();
      if (r.ok) {
        setNote("");
        router.refresh();
      } else setErr(r.error ?? "Failed.");
    });
  }

  const isSubmitter = pending != null && currentUserId != null && pending.submittedBy === currentUserId;

  return (
    <>
      {pending && (
        <div
          className="card"
          style={{ padding: "14px 22px", borderLeft: "3px solid var(--org)", marginBottom: 12 }}
        >
          <div className="r" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <Icon name="bell" />
            <div style={{ flex: 1, minWidth: 220 }}>
              <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                Awaiting approval{pending.targetStageLabel ? ` to move to ${pending.targetStageLabel}` : ""}
              </div>
              <div style={{ fontSize: 11.5, color: "var(--t55)", marginTop: 2 }}>
                Requested by {pending.submittedByName ?? "someone"} · {fmtDateTime(pending.submittedAt)}
                {pending.processName ? ` · ${pending.processName}` : ""}
              </div>
              {pending.note && (
                <div style={{ fontSize: 12, marginTop: 6, fontStyle: "italic", color: "var(--t55)" }}>
                  &ldquo;{pending.note}&rdquo;
                </div>
              )}
            </div>
          </div>

          <div style={{ fontSize: 11.5, color: "var(--t55)", marginTop: 10 }}>
            The deal is locked to this stage until someone decides.
          </div>

          {(canDecide || isSubmitter) && (
            <div className="r" style={{ gap: 8, marginTop: 12, flexWrap: "wrap", alignItems: "center" }}>
              {canDecide && (
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Reason (required to reject)"
                  disabled={busy}
                  style={{ flex: 1, minWidth: 200 }}
                />
              )}
              {canDecide && (
                <>
                  <button className="pillbtn dark" disabled={busy} onClick={() => run(() => approveRequest(pending.id, note))}>
                    {busy ? "Working…" : "Approve"}
                  </button>
                  <button
                    className="tab"
                    disabled={busy || note.trim().length === 0}
                    title={note.trim().length === 0 ? "Give a reason first" : undefined}
                    onClick={() => run(() => rejectRequest(pending.id, note))}
                  >
                    Reject
                  </button>
                </>
              )}
              {isSubmitter && (
                <button className="tab" disabled={busy} onClick={() => run(() => recallRequest(pending.id))}>
                  Recall my request
                </button>
              )}
            </div>
          )}

          {err && (
            <div role="status" aria-live="polite" style={{ marginTop: 10, fontSize: 12, color: "var(--reddeep)" }}>
              {err}
            </div>
          )}
        </div>
      )}

      {settled.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          <button className="tab" onClick={() => setShowHistory((v) => !v)}>
            {showHistory ? "Hide" : "Show"} approval history ({settled.length})
          </button>
          {showHistory && (
            <div className="card" style={{ marginTop: 8 }}>
              <div className="tablewrap">
                <table>
                  <thead>
                    <tr>
                      <th>Outcome</th>
                      <th>Requested</th>
                      <th>Decided</th>
                      <th>Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {settled.map((h) => (
                      <tr key={h.id}>
                        <td style={{ fontWeight: 600, color: STATUS_TONE[h.status] ?? undefined, textTransform: "capitalize" }}>
                          {h.status}
                          {h.targetStageLabel && (
                            <span style={{ fontWeight: 400, color: "var(--t55)" }}> · {h.targetStageLabel}</span>
                          )}
                        </td>
                        <td style={{ color: "var(--t55)", fontSize: 12 }}>
                          {h.submittedByName ?? "—"}
                          <br />
                          {fmtDateTime(h.submittedAt)}
                        </td>
                        <td style={{ color: "var(--t55)", fontSize: 12 }}>
                          {h.decidedByName ?? "—"}
                          <br />
                          {h.decidedAt ? fmtDateTime(h.decidedAt) : "—"}
                        </td>
                        <td style={{ color: "var(--t55)", fontSize: 12 }}>{h.decisionNote ?? h.note ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}

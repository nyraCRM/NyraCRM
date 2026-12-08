"use client";
/* Admin → Pipeline: configure opportunity stages and protect the closed outcomes. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { Badge } from "@/components/crm/primitives";
import {
  createOpportunityStageAction,
  updateOpportunityStageAction,
  deleteOpportunityStageAction,
  reorderOpportunityStagesAction,
} from "@/app/admin/actions";

export type AdminOpportunityStage = {
  id: string;
  label: string;
  color: string;
  position: number;
  systemRole: string | null;
  probability: number | null;
};

const ROLE_BADGE_LABEL: Record<string, string> = {
  demo_done: "System · Demo Done",
  qualified: "System · Qualified",
  technical_validation: "System · Technical Validation",
  proposal: "System · Proposal",
  negotiation: "System · Negotiation",
  pending_payment: "System · Pending Payment",
  closed_won: "System · Closed Won",
  closed_lost: "System · Closed Lost",
};

type ActionResult = { ok: boolean; message?: string; error?: string };

export default function OpportunityStagesAdmin({ stages }: { stages: AdminOpportunityStage[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const msgTone = msg?.ok ? "var(--mint)" : "var(--red)";

  function run(fn: () => Promise<ActionResult>) {
    start(async () => {
      const r = await fn();
      setMsg({ ok: r.ok, text: r.ok ? (r.message ?? "Done.") : (r.error ?? "Failed.") });
      if (r.ok) router.refresh();
    });
  }

  function move(id: string, dir: -1 | 1) {
    const idx = stages.findIndex((s) => s.id === id);
    const swapIdx = idx + dir;
    if (idx < 0 || swapIdx < 0 || swapIdx >= stages.length) return;
    const ids = stages.map((s) => s.id);
    [ids[idx], ids[swapIdx]] = [ids[swapIdx], ids[idx]];
    run(() => reorderOpportunityStagesAction(ids));
  }

  return (
    <div className="card">
      <div className="card-h">
        <h3>Stages</h3>
        <div className="r">
          <span className="chip">{stages.length} stages</span>
          <button className="pillbtn dark" onClick={() => setAddOpen((v) => !v)}>
            <Icon name="plus" />
            Add stage
          </button>
        </div>
      </div>

      {addOpen && (
        <AddForm
          pending={pending}
          onSubmit={(fd) =>
            run(async () => {
              const r = await createOpportunityStageAction(fd);
              if (r.ok) setAddOpen(false);
              return r;
            })
          }
        />
      )}

      {msg && (
        <div
          style={{
            margin: "0 18px",
            marginTop: 12,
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

      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginTop: 8 }}>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--t55)", fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.05em" }}>
              <th style={{ padding: "10px 18px", width: 56 }} />
              <th style={{ padding: "10px 12px" }}>Stage</th>
              <th style={{ padding: "10px 12px" }}>Weight</th>
              <th style={{ padding: "10px 12px" }} />
              <th style={{ padding: "10px 18px" }} />
            </tr>
          </thead>
          <tbody>
            {stages.map((s, i) => (
              <StageRow
                key={s.id}
                stage={s}
                pending={pending}
                editing={editingId === s.id}
                onStartEdit={() => setEditingId(s.id)}
                onCancelEdit={() => setEditingId(null)}
                onSave={(fd) =>
                  run(async () => {
                    const r = await updateOpportunityStageAction(s.id, fd);
                    if (r.ok) setEditingId(null);
                    return r;
                  })
                }
                onDelete={() => {
                  if (!window.confirm(`Delete "${s.label}"? This can't be undone.`)) return;
                  run(() => deleteOpportunityStageAction(s.id));
                }}
                onMoveUp={i > 0 ? () => move(s.id, -1) : undefined}
                onMoveDown={i < stages.length - 1 ? () => move(s.id, 1) : undefined}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function StageRow({
  stage,
  pending,
  editing,
  onStartEdit,
  onCancelEdit,
  onSave,
  onDelete,
  onMoveUp,
  onMoveDown,
}: {
  stage: AdminOpportunityStage;
  pending: boolean;
  editing: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSave: (fd: FormData) => void;
  onDelete: () => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
}) {
  const roleBadge = stage.systemRole ? ROLE_BADGE_LABEL[stage.systemRole] ?? `System · ${stage.systemRole}` : null;
  const protectedStage = stage.systemRole === "closed_won" || stage.systemRole === "closed_lost";

  return (
    <tr style={{ borderTop: "1px solid var(--hair)" }}>
      <td style={{ padding: "9px 18px" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <button
            className="tab"
            style={{ padding: "6px 10px", lineHeight: 1, transform: "rotate(-90deg)" }}
            disabled={pending || !onMoveUp}
            onClick={onMoveUp}
            aria-label="Move up"
            title="Move up"
          >
            <Icon name="chev" />
          </button>
          <button
            className="tab"
            style={{ padding: "6px 10px", lineHeight: 1, transform: "rotate(90deg)" }}
            disabled={pending || !onMoveDown}
            onClick={onMoveDown}
            aria-label="Move down"
            title="Move down"
          >
            <Icon name="chev" />
          </button>
        </div>
      </td>
      {editing ? (
        <td colSpan={4} style={{ padding: "9px 12px" }}>
          <form
            action={onSave}
            style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}
          >
            <input type="color" name="color" defaultValue={stage.color} aria-label="Stage color" style={{ width: 36, height: 36, padding: 2, border: "1px solid var(--hair)", borderRadius: "var(--r-sm)", background: "none" }} />
            <input name="label" defaultValue={stage.label} required autoFocus aria-label="Stage label" style={{ maxWidth: 220 }} />
            <input name="probability" type="number" min={0} max={100} placeholder="Weight %" defaultValue={stage.probability ?? undefined} aria-label="Win probability" style={{ maxWidth: 100 }} />
            <div style={{ display: "flex", gap: 6, marginLeft: "auto" }}>
              <button type="button" className="tab" disabled={pending} onClick={onCancelEdit}>
                Cancel
              </button>
              <button type="submit" className="pillbtn dark" disabled={pending}>
                {pending ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        </td>
      ) : (
        <>
          <td style={{ padding: "9px 12px" }}>
            <button
              onClick={onStartEdit}
              disabled={pending || protectedStage}
              style={{ background: "none", border: "none", padding: 0, cursor: protectedStage ? "default" : "pointer", display: "inline-flex" }}
              aria-label={protectedStage ? `${stage.label}, protected system stage` : `Edit ${stage.label}`}
              title={protectedStage ? "Protected system stage" : "Click to rename, recolor, or reweight"}
            >
              <Badge txt={stage.label} c={stage.color || "#969696"} />
            </button>
          </td>
          <td style={{ padding: "9px 12px", color: "var(--t55)", fontFamily: "var(--mono)", fontSize: 12 }}>
            {stage.probability != null ? `${stage.probability}%` : "—"}
          </td>
          <td style={{ padding: "9px 12px" }}>
            {roleBadge && (
              <span style={{ fontFamily: "var(--mono, monospace)", fontSize: 10, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--t40)" }}>
                {roleBadge}
              </span>
            )}
          </td>
          <td style={{ padding: "9px 18px", textAlign: "right", whiteSpace: "nowrap" }}>
            <button
              className="tab"
              disabled={pending || Boolean(stage.systemRole)}
              onClick={onDelete}
              aria-label="Delete"
              title={stage.systemRole ? "Can't delete — this stage drives the pipeline's automation" : "Delete"}
            >
              <Icon name="trash" />
            </button>
          </td>
        </>
      )}
    </tr>
  );
}

function AddForm({ pending, onSubmit }: { pending: boolean; onSubmit: (fd: FormData) => void }) {
  return (
    <form
      action={onSubmit}
      style={{ display: "flex", alignItems: "center", gap: 10, padding: 18, borderBottom: "1px solid var(--hair)", flexWrap: "wrap" }}
    >
      <input type="color" name="color" defaultValue="#969696" aria-label="Stage color" style={{ width: 36, height: 36, padding: 2, border: "1px solid var(--hair)", borderRadius: "var(--r-sm)", background: "none" }} />
      <div className="field" style={{ flex: 1, minWidth: 180 }}>
        <label htmlFor="new-stage-label">Label</label>
        <input id="new-stage-label" name="label" placeholder="e.g. Legal Review" required />
      </div>
      <div className="field" style={{ maxWidth: 120 }}>
        <label htmlFor="new-stage-probability">Weight %</label>
        <input id="new-stage-probability" name="probability" type="number" min={0} max={100} placeholder="50" />
      </div>
      <button type="submit" className="pillbtn dark" disabled={pending} style={{ marginTop: 18 }}>
        {pending ? "Adding…" : "Add"}
      </button>
    </form>
  );
}

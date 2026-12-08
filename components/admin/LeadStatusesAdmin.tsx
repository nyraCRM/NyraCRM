"use client";
/* Admin → Pipeline — the CRUD UI for lead_statuses (M136-M140). Renaming/recoloring/reordering is
   unrestricted, including for the 5 statuses the pipeline automation depends on (Open/Working/
   Demo Booked/Pending Qualification/Disqualified) — that's the entire point of the systemRole
   column (lib/db/lead-statuses.ts): automation looks a status up by role, not by this label, so a
   rename here can never desync it. Deletion is the one thing blocked for those 5 (and for any
   status a lead currently sits on) — see deleteLeadStatus's own doc comment for why. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { Badge } from "@/components/crm/primitives";
import { createLeadStatusAction, updateLeadStatusAction, deleteLeadStatusAction, reorderLeadStatusesAction } from "@/app/admin/actions";

export type AdminLeadStatus = {
  id: string;
  label: string;
  color: string;
  position: number;
  systemRole: string | null;
};

const ROLE_BADGE_LABEL: Record<string, string> = {
  open: "System · Open",
  working: "System · Working",
  demo_booked: "System · Demo Booked",
  pending_qualification: "System · Pending Qualification",
  disqualified: "System · Disqualified",
};

type ActionResult = { ok: boolean; message?: string; error?: string };

export default function LeadStatusesAdmin({ statuses }: { statuses: AdminLeadStatus[] }) {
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
    const idx = statuses.findIndex((s) => s.id === id);
    const swapIdx = idx + dir;
    if (idx < 0 || swapIdx < 0 || swapIdx >= statuses.length) return;
    const ids = statuses.map((s) => s.id);
    [ids[idx], ids[swapIdx]] = [ids[swapIdx], ids[idx]];
    run(() => reorderLeadStatusesAction(ids));
  }

  return (
    <div className="card">
      <div className="card-h">
        <h3>Statuses</h3>
        <div className="r">
          <span className="chip">{statuses.length} statuses</span>
          <button className="pillbtn dark" onClick={() => setAddOpen((v) => !v)}>
            <Icon name="plus" />
            Add status
          </button>
        </div>
      </div>

      {addOpen && (
        <AddForm
          pending={pending}
          onSubmit={(fd) =>
            run(async () => {
              const r = await createLeadStatusAction(fd);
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
              <th style={{ padding: "10px 12px" }}>Status</th>
              <th style={{ padding: "10px 12px" }} />
              <th style={{ padding: "10px 18px" }} />
            </tr>
          </thead>
          <tbody>
            {statuses.map((s, i) => (
              <StatusRow
                key={s.id}
                status={s}
                pending={pending}
                editing={editingId === s.id}
                onStartEdit={() => setEditingId(s.id)}
                onCancelEdit={() => setEditingId(null)}
                onSave={(fd) =>
                  run(async () => {
                    const r = await updateLeadStatusAction(s.id, fd);
                    if (r.ok) setEditingId(null);
                    return r;
                  })
                }
                onDelete={() => {
                  if (!window.confirm(`Delete "${s.label}"? This can't be undone.`)) return;
                  run(() => deleteLeadStatusAction(s.id));
                }}
                onMoveUp={i > 0 ? () => move(s.id, -1) : undefined}
                onMoveDown={i < statuses.length - 1 ? () => move(s.id, 1) : undefined}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function StatusRow({
  status,
  pending,
  editing,
  onStartEdit,
  onCancelEdit,
  onSave,
  onDelete,
  onMoveUp,
  onMoveDown,
}: {
  status: AdminLeadStatus;
  pending: boolean;
  editing: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSave: (fd: FormData) => void;
  onDelete: () => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
}) {
  const roleBadge = status.systemRole ? ROLE_BADGE_LABEL[status.systemRole] ?? `System · ${status.systemRole}` : null;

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
        <td colSpan={3} style={{ padding: "9px 12px" }}>
          <form
            action={onSave}
            style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}
          >
            <input type="color" name="color" defaultValue={status.color} aria-label="Status color" style={{ width: 36, height: 36, padding: 2, border: "1px solid var(--hair)", borderRadius: "var(--r-sm)", background: "none" }} />
            <input name="label" defaultValue={status.label} required autoFocus aria-label="Status label" style={{ maxWidth: 220 }} />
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
              disabled={pending}
              style={{ background: "none", border: "none", padding: 0, cursor: "pointer", display: "inline-flex" }}
              aria-label="Rename"
              title="Click to rename or recolor"
            >
              <Badge txt={status.label} c={status.color || "#969696"} />
            </button>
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
              disabled={pending || Boolean(status.systemRole)}
              onClick={onDelete}
              aria-label="Delete"
              title={status.systemRole ? "Can't delete — this status drives the pipeline's automation" : "Delete"}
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
      <input type="color" name="color" defaultValue="#969696" aria-label="Status color" style={{ width: 36, height: 36, padding: 2, border: "1px solid var(--hair)", borderRadius: "var(--r-sm)", background: "none" }} />
      <div className="field" style={{ flex: 1, minWidth: 180 }}>
        <label htmlFor="new-status-label">Label</label>
        <input id="new-status-label" name="label" placeholder="e.g. Nurturing" required />
      </div>
      <button type="submit" className="pillbtn dark" disabled={pending} style={{ marginTop: 18 }}>
        {pending ? "Adding…" : "Add"}
      </button>
    </form>
  );
}

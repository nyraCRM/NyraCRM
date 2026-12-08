"use client";
/* Admin → Sources — the CRUD UI for lead_sources (M147). Same rename/reorder-unrestricted,
   delete-guarded shape as LeadStatusesAdmin.tsx, minus the color/systemRole concepts neither this
   table nor anything downstream of it needs (see lib/db/lead-sources.ts's own header for why no
   systemKey is necessary here). Shared by both Lead and Opportunity — one list, both objects. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { createLeadSourceAction, updateLeadSourceAction, deleteLeadSourceAction, reorderLeadSourcesAction } from "@/app/admin/actions";

export type AdminLeadSource = { id: string; label: string; position: number };

type ActionResult = { ok: boolean; message?: string; error?: string };

export default function SourcesAdmin({ sources }: { sources: AdminLeadSource[] }) {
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
    const idx = sources.findIndex((s) => s.id === id);
    const swapIdx = idx + dir;
    if (idx < 0 || swapIdx < 0 || swapIdx >= sources.length) return;
    const ids = sources.map((s) => s.id);
    [ids[idx], ids[swapIdx]] = [ids[swapIdx], ids[idx]];
    run(() => reorderLeadSourcesAction(ids));
  }

  return (
    <div className="card">
      <div className="card-h">
        <h3>Sources</h3>
        <div className="r">
          <span className="chip">{sources.length} source{sources.length === 1 ? "" : "s"}</span>
          <button className="pillbtn dark" onClick={() => setAddOpen((v) => !v)}>
            <Icon name="plus" />
            Add source
          </button>
        </div>
      </div>

      <div style={{ padding: "0 18px 4px", fontSize: 12, color: "var(--t55)" }}>
        Where a Lead or Opportunity came from — shown on both objects' detail pages and the New Lead / New Opportunity forms.
      </div>

      {addOpen && (
        <AddForm
          pending={pending}
          onSubmit={(fd) =>
            run(async () => {
              const r = await createLeadSourceAction(fd);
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
              <th style={{ padding: "10px 12px" }}>Source</th>
              <th style={{ padding: "10px 18px" }} />
            </tr>
          </thead>
          <tbody>
            {sources.length === 0 && (
              <tr><td colSpan={3} style={{ padding: "14px 18px", color: "var(--t40)", fontSize: 12 }}>No sources yet.</td></tr>
            )}
            {sources.map((s, i) => (
              <SourceRow
                key={s.id}
                source={s}
                pending={pending}
                editing={editingId === s.id}
                onStartEdit={() => setEditingId(s.id)}
                onCancelEdit={() => setEditingId(null)}
                onSave={(fd) =>
                  run(async () => {
                    const r = await updateLeadSourceAction(s.id, fd);
                    if (r.ok) setEditingId(null);
                    return r;
                  })
                }
                onDelete={() => {
                  if (!window.confirm(`Delete "${s.label}"? This can't be undone.`)) return;
                  run(() => deleteLeadSourceAction(s.id));
                }}
                onMoveUp={i > 0 ? () => move(s.id, -1) : undefined}
                onMoveDown={i < sources.length - 1 ? () => move(s.id, 1) : undefined}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SourceRow({
  source,
  pending,
  editing,
  onStartEdit,
  onCancelEdit,
  onSave,
  onDelete,
  onMoveUp,
  onMoveDown,
}: {
  source: AdminLeadSource;
  pending: boolean;
  editing: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSave: (fd: FormData) => void;
  onDelete: () => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
}) {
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
        <td colSpan={2} style={{ padding: "9px 12px" }}>
          <form action={onSave} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <input name="label" defaultValue={source.label} required autoFocus aria-label="Source name" style={{ maxWidth: 260 }} />
            <div style={{ display: "flex", gap: 6, marginLeft: "auto" }}>
              <button type="button" className="tab" disabled={pending} onClick={onCancelEdit}>Cancel</button>
              <button type="submit" className="pillbtn dark" disabled={pending}>{pending ? "Saving…" : "Save"}</button>
            </div>
          </form>
        </td>
      ) : (
        <>
          <td style={{ padding: "9px 12px" }}>
            <button
              onClick={onStartEdit}
              disabled={pending}
              style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontWeight: 600 }}
              title="Click to rename"
            >
              {source.label}
            </button>
          </td>
          <td style={{ padding: "9px 18px", textAlign: "right", whiteSpace: "nowrap" }}>
            <button className="tab" disabled={pending} onClick={onDelete} title="Delete">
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
      style={{ display: "flex", alignItems: "flex-end", gap: 10, padding: 18, borderBottom: "1px solid var(--hair)", flexWrap: "wrap" }}
    >
      <div className="field" style={{ flex: 1, minWidth: 200 }}>
        <label htmlFor="new-source-label">Label</label>
        <input id="new-source-label" name="label" placeholder="e.g. Referral" required />
      </div>
      <button type="submit" className="pillbtn dark" disabled={pending}>
        {pending ? "Adding…" : "Add"}
      </button>
    </form>
  );
}

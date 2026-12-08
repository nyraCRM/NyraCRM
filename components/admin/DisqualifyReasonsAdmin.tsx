"use client";
/* Admin → Pipeline, second card — the CRUD UI for disqualify_reasons (M146). Same
   rename-is-unrestricted-but-delete-is-guarded shape as LeadStatusesAdmin.tsx just above it:
   two rows (marked System below) drive real code — DemoOutcomeControl's "which competitor?"
   prompt and the archived-campaign auto-disqualify path (lib/lemlist/ingest.ts) — looked up by a
   stable systemKey (lib/db/disqualify-reasons.ts), so renaming their category/reason text never
   breaks either. Reasons are grouped by category for display; each row stores its own category
   text (no separate categories table), so renaming a category's header batch-renames every reason
   under it in one call (renameDisqualifyCategoryAction). */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import {
  createDisqualifyReasonAction,
  updateDisqualifyReasonAction,
  deleteDisqualifyReasonAction,
  renameDisqualifyCategoryAction,
} from "@/app/admin/actions";

export type AdminDisqualifyReason = {
  id: string;
  category: string;
  reason: string;
  systemKey: string | null;
};

const SYSTEM_KEY_LABEL: Record<string, string> = {
  competitor: "System · Competitor prompt",
  archived_cadence: "System · Archived cadence",
};

type ActionResult = { ok: boolean; message?: string; error?: string };

export default function DisqualifyReasonsAdmin({ reasons }: { reasons: AdminDisqualifyReason[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingCategory, setEditingCategory] = useState<string | null>(null);
  const msgTone = msg?.ok ? "var(--mint)" : "var(--red)";

  function run(fn: () => Promise<ActionResult>) {
    start(async () => {
      const r = await fn();
      setMsg({ ok: r.ok, text: r.ok ? (r.message ?? "Done.") : (r.error ?? "Failed.") });
      if (r.ok) router.refresh();
    });
  }

  const categories = [...new Set(reasons.map((r) => r.category))];
  const groups = categories.map((category) => ({ category, rows: reasons.filter((r) => r.category === category) }));

  return (
    <div className="card">
      <div className="card-h">
        <h3>Disqualify reasons</h3>
        <div className="r">
          <span className="chip">{reasons.length} reason{reasons.length === 1 ? "" : "s"}</span>
          <button className="pillbtn dark" onClick={() => setAddOpen((v) => !v)}>
            <Icon name="plus" />
            Add reason
          </button>
        </div>
      </div>

      <div style={{ padding: "0 18px 4px", fontSize: 12, color: "var(--t55)" }}>
        The category/reason pairs a Disqualified lead can be tagged with — shown in the Lead Progression card&rsquo;s Disqualify picker and in Workflows&rsquo; Disqualify action.
      </div>

      {addOpen && (
        <AddForm
          categories={categories}
          pending={pending}
          onSubmit={(fd) =>
            run(async () => {
              const r = await createDisqualifyReasonAction(fd);
              if (r.ok) setAddOpen(false);
              return r;
            })
          }
        />
      )}

      {msg && (
        <div
          style={{
            margin: "12px 18px 0",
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

      <div style={{ padding: "8px 18px 18px", display: "flex", flexDirection: "column", gap: 16 }}>
        {groups.length === 0 && <div style={{ padding: "10px 0", color: "var(--t40)", fontSize: 12 }}>No disqualify reasons yet.</div>}
        {groups.map((g) => (
          <div key={g.category}>
            {editingCategory === g.category ? (
              <form
                style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}
                action={(fd) =>
                  run(async () => {
                    const r = await renameDisqualifyCategoryAction(g.category, fd);
                    if (r.ok) setEditingCategory(null);
                    return r;
                  })
                }
              >
                <input name="category" defaultValue={g.category} required autoFocus aria-label="Category" style={{ maxWidth: 260 }} />
                <button type="submit" className="pillbtn dark" disabled={pending}>{pending ? "Saving…" : "Save"}</button>
                <button type="button" className="tab" disabled={pending} onClick={() => setEditingCategory(null)}>Cancel</button>
              </form>
            ) : (
              <button
                onClick={() => setEditingCategory(g.category)}
                disabled={pending}
                style={{ background: "none", border: "none", padding: 0, cursor: "pointer", marginBottom: 6, display: "block" }}
                aria-label="Rename category"
                title="Click to rename this category — renames every reason under it"
              >
                <div style={{ fontWeight: 700, fontSize: 12.5 }}>{g.category}</div>
              </button>
            )}
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <tbody>
                {g.rows.map((row) => (
                  <ReasonRow
                    key={row.id}
                    row={row}
                    pending={pending}
                    editing={editingId === row.id}
                    onStartEdit={() => setEditingId(row.id)}
                    onCancelEdit={() => setEditingId(null)}
                    onSave={(fd) =>
                      run(async () => {
                        const r = await updateDisqualifyReasonAction(row.id, fd);
                        if (r.ok) setEditingId(null);
                        return r;
                      })
                    }
                    onDelete={() => {
                      if (!window.confirm(`Delete "${row.reason}"? This can't be undone.`)) return;
                      run(() => deleteDisqualifyReasonAction(row.id));
                    }}
                  />
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  );
}

function ReasonRow({
  row,
  pending,
  editing,
  onStartEdit,
  onCancelEdit,
  onSave,
  onDelete,
}: {
  row: AdminDisqualifyReason;
  pending: boolean;
  editing: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSave: (fd: FormData) => void;
  onDelete: () => void;
}) {
  const systemBadge = row.systemKey ? SYSTEM_KEY_LABEL[row.systemKey] ?? `System · ${row.systemKey}` : null;

  if (editing) {
    return (
      <tr style={{ borderTop: "1px solid var(--hair)" }}>
        <td colSpan={3} style={{ padding: "7px 0" }}>
          <form action={onSave} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <input name="reason" defaultValue={row.reason} required autoFocus aria-label="Reason" style={{ maxWidth: 260 }} />
            <div style={{ display: "flex", gap: 6, marginLeft: "auto" }}>
              <button type="button" className="tab" disabled={pending} onClick={onCancelEdit}>Cancel</button>
              <button type="submit" className="pillbtn dark" disabled={pending}>{pending ? "Saving…" : "Save"}</button>
            </div>
          </form>
        </td>
      </tr>
    );
  }

  return (
    <tr style={{ borderTop: "1px solid var(--hair)" }}>
      <td style={{ padding: "7px 0" }}>
        <button
          onClick={onStartEdit}
          disabled={pending}
          style={{ background: "none", border: "none", padding: 0, cursor: "pointer", textAlign: "left" }}
          aria-label="Rename reason"
          title="Click to rename"
        >
          {row.reason}
        </button>
      </td>
      <td style={{ padding: "7px 12px", textAlign: "right" }}>
        {systemBadge && (
          <span style={{ fontFamily: "var(--mono, monospace)", fontSize: 10, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--t40)" }}>
            {systemBadge}
          </span>
        )}
      </td>
      <td style={{ padding: "7px 0 7px 12px", textAlign: "right", whiteSpace: "nowrap" }}>
        <button
          className="tab"
          disabled={pending || Boolean(row.systemKey)}
          onClick={onDelete}
          aria-label="Delete"
          title={row.systemKey ? "Can't delete — this reason drives real behavior. Rename it instead." : "Delete"}
        >
          <Icon name="trash" />
        </button>
      </td>
    </tr>
  );
}

function AddForm({ categories, pending, onSubmit }: { categories: string[]; pending: boolean; onSubmit: (fd: FormData) => void }) {
  return (
    <form
      action={onSubmit}
      style={{ display: "flex", alignItems: "flex-end", gap: 10, padding: 18, borderBottom: "1px solid var(--hair)", flexWrap: "wrap" }}
    >
      <div className="field" style={{ flex: 1, minWidth: 200 }}>
        <label htmlFor="new-reason-category">Category</label>
        <input id="new-reason-category" name="category" list="dq-categories" placeholder="Pick an existing one or type a new one" required />
        <datalist id="dq-categories">
          {categories.map((c) => <option key={c} value={c} />)}
        </datalist>
      </div>
      <div className="field" style={{ flex: 1, minWidth: 200 }}>
        <label htmlFor="new-reason-reason">Reason</label>
        <input id="new-reason-reason" name="reason" placeholder="e.g. Budget cut post-approval" required />
      </div>
      <button type="submit" className="pillbtn dark" disabled={pending}>
        {pending ? "Adding…" : "Add"}
      </button>
    </form>
  );
}

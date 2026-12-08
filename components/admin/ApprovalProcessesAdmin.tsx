"use client";
/* Admin console → Approvals (M172). Same add/edit-form-above-a-table shape as
   ValidationRulesAdmin.tsx and WorkflowRulesAdmin.tsx, and the same ConditionTreeEditor — a
   process is "when a deal enters [stage] (and/or [conditions] hold), a Manager has to sign off".

   Opportunity-only, so there's no object picker: commercial documents were deferred (see
   lib/db/schema.ts's approvalProcesses comment). Approver is any Manager or Admin, not
   configurable per rule — see lib/db/approvals.ts's header for why that stayed out of the
   reporting hierarchy. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { Select } from "@/components/crm/Select";
import ConditionTreeEditor, { type ConditionCandidate } from "@/components/admin/ConditionTreeEditor";
import { type ConditionGroup } from "@/lib/logic/condition-tree";
import {
  createApprovalProcessAction,
  updateApprovalProcessAction,
  toggleApprovalProcessAction,
  deleteApprovalProcessAction,
} from "@/app/admin/actions";

export type AdminApprovalProcess = {
  id: string;
  name: string;
  toStageRole: string | null;
  conditions: ConditionGroup | null;
  enabled: boolean;
};

export type StageRoleOption = { value: string; label: string };

function ProcessForm({
  initial,
  stageOptions,
  conditionCandidates,
  pending,
  onCancel,
  onSubmit,
}: {
  initial?: AdminApprovalProcess;
  stageOptions: StageRoleOption[];
  conditionCandidates: ConditionCandidate[];
  pending: boolean;
  onCancel: () => void;
  onSubmit: (fd: FormData) => void;
}) {
  const [toStageRole, setToStageRole] = useState(initial?.toStageRole ?? "");
  const [conditions, setConditions] = useState<ConditionGroup | null>(initial?.conditions ?? null);

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    onSubmit(new FormData(e.currentTarget));
  }

  return (
    <form onSubmit={submit} style={{ padding: 18, borderBottom: "1px solid var(--hair)", display: "grid", gap: 12 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
        <div className="field">
          <label htmlFor="ap-name">Process name</label>
          <input id="ap-name" name="name" placeholder="Closing needs sign-off" defaultValue={initial?.name} required />
        </div>
        <div className="field">
          <label htmlFor="ap-stage">Triggering stage</label>
          <Select
            id="ap-stage"
            name="toStageRole"
            value={toStageRole}
            onChange={setToStageRole}
            options={[{ value: "", label: "Any stage change" }, ...stageOptions]}
          />
          <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 6, display: "block" }}>
            Tracks the stage itself, not its name — renaming it in Pipeline won&rsquo;t break this.
          </span>
        </div>
      </div>

      <div className="field">
        <label>…and these conditions hold</label>
        <ConditionTreeEditor candidates={conditionCandidates} value={conditions} onChange={setConditions} />
        <input type="hidden" name="conditions" value={conditions ? JSON.stringify(conditions) : ""} />
        <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 6, display: "block" }}>
          Leave empty to require approval for every move into that stage. Pick &ldquo;Any stage change&rdquo; above and
          add a condition here to gate on the deal itself instead — &ldquo;value is at least 50,000&rdquo;, say.
        </span>
      </div>

      <div className="r" style={{ justifyContent: "flex-end", gap: 8 }}>
        <button type="button" className="tab" disabled={pending} onClick={onCancel}>Cancel</button>
        <button type="submit" className="pillbtn dark" disabled={pending}>
          {pending ? "Saving…" : initial ? "Save changes" : "Add process"}
        </button>
      </div>
    </form>
  );
}

export default function ApprovalProcessesAdmin({
  processes,
  stageOptions,
  conditionCandidates,
}: {
  processes: AdminApprovalProcess[];
  stageOptions: StageRoleOption[];
  conditionCandidates: ConditionCandidate[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const msgTone = msg?.ok ? "var(--mint)" : "var(--red)";
  const editing = editingId ? processes.find((p) => p.id === editingId) : undefined;
  const stageLabel = (role: string | null) => stageOptions.find((s) => s.value === role)?.label ?? null;

  function run(fn: () => Promise<{ ok: boolean; message?: string; error?: string }>, onOk?: () => void) {
    start(async () => {
      const r = await fn();
      setMsg({ ok: r.ok, text: r.ok ? r.message ?? "Done." : r.error ?? "Failed." });
      if (r.ok) {
        onOk?.();
        router.refresh();
      }
    });
  }

  return (
    <div className="card">
      <div className="card-h">
        <h3>Approvals</h3>
        <div className="r">
          <span className="chip">{processes.length} process{processes.length === 1 ? "" : "es"}</span>
          <button className="pillbtn dark" onClick={() => { setEditingId(null); setAdding((v) => !v); }}>
            <Icon name="plus" />
            Add process
          </button>
        </div>
      </div>

      <div style={{ padding: "12px 18px 4px", fontSize: 12, color: "var(--t55)" }}>
        A rep moving a deal into a gated stage submits a request instead of being refused. The deal locks until any
        Manager or Admin approves or rejects it, and every decision stays on the record. With no processes here,
        stage changes behave exactly as they did before.
      </div>

      {adding && (
        <ProcessForm
          stageOptions={stageOptions}
          conditionCandidates={conditionCandidates}
          pending={pending}
          onCancel={() => setAdding(false)}
          onSubmit={(fd) => run(() => createApprovalProcessAction(fd), () => setAdding(false))}
        />
      )}
      {editing && (
        <ProcessForm
          initial={editing}
          stageOptions={stageOptions}
          conditionCandidates={conditionCandidates}
          pending={pending}
          onCancel={() => setEditingId(null)}
          onSubmit={(fd) => run(() => updateApprovalProcessAction(editing.id, fd), () => setEditingId(null))}
        />
      )}

      {msg && (
        <div role="status" aria-live="polite" style={{ margin: "12px 18px 0", fontSize: 12, color: msgTone, background: `color-mix(in srgb, ${msgTone} 10%, transparent)`, border: `1px solid color-mix(in srgb, ${msgTone} 30%, transparent)`, borderRadius: "var(--r-md)", padding: "8px 11px" }}>
          {msg.text}
        </div>
      )}

      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginTop: 8 }}>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--t55)", fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.05em" }}>
              <th style={{ padding: "10px 18px" }}>Process</th>
              <th style={{ padding: "10px 12px" }}>Triggers on</th>
              <th style={{ padding: "10px 12px" }}>Conditions</th>
              <th style={{ padding: "10px 18px" }} />
            </tr>
          </thead>
          <tbody>
            {processes.length === 0 && (
              <tr><td colSpan={4} style={{ padding: "14px 18px", color: "var(--t40)", fontSize: 12 }}>No approval processes yet.</td></tr>
            )}
            {processes.map((p) => {
              const conditionCount = p.conditions?.rules.length ?? 0;
              return (
                <tr key={p.id} style={{ borderTop: "1px solid var(--hair)", background: editingId === p.id ? "var(--hair)" : undefined, opacity: p.enabled ? 1 : 0.55 }}>
                  <td style={{ padding: "10px 18px", fontWeight: 600 }}>
                    {p.name}
                    {!p.enabled && <span style={{ marginLeft: 8, fontSize: 10.5, fontWeight: 500, color: "var(--t40)" }}>disabled</span>}
                  </td>
                  <td style={{ padding: "10px 12px", color: "var(--t55)" }}>
                    {stageLabel(p.toStageRole) ?? "Any stage change"}
                  </td>
                  <td style={{ padding: "10px 12px", color: "var(--t55)" }}>
                    {conditionCount === 0 ? "—" : `${conditionCount} condition${conditionCount === 1 ? "" : "s"}`}
                  </td>
                  <td style={{ padding: "10px 18px", textAlign: "right", whiteSpace: "nowrap" }}>
                    <button className="tab" disabled={pending} onClick={() => { setAdding(false); setEditingId(editingId === p.id ? null : p.id); }}>
                      {editingId === p.id ? "Close" : "Edit"}
                    </button>
                    <button className="tab" disabled={pending} onClick={() => run(() => toggleApprovalProcessAction(p.id, !p.enabled))}>
                      {p.enabled ? "Disable" : "Enable"}
                    </button>
                    <button className="tab" disabled={pending} onClick={() => run(() => deleteApprovalProcessAction(p.id))}>
                      Delete
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

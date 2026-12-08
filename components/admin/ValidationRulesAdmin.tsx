"use client";
/* Admin console → Validation (M144). Smaller sibling of WorkflowRulesAdmin.tsx — same add/edit-
   form-above-a-table shape and the same ConditionTreeEditor, but no trigger/action pickers: a
   validation rule is just "on [object], [conditions] must hold, or block the save with [message]".
   See lib/db/validation-rules.ts's own header for why the tree reads as the validity condition
   itself (must hold to be valid), not Salesforce's inverted "formula returns TRUE = error". */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { Select } from "@/components/crm/Select";
import ConditionTreeEditor, { type ConditionCandidate } from "@/components/admin/ConditionTreeEditor";
import { type ConditionGroup } from "@/lib/logic/condition-tree";
import { createValidationRuleAction, updateValidationRuleAction, toggleValidationRuleAction, deleteValidationRuleAction } from "@/app/admin/actions";

export type AdminValidationRule = {
  id: string;
  name: string;
  entityType: string;
  conditions: ConditionGroup | null;
  message: string;
  enabled: boolean;
  createdAt: Date | string;
};

const ENTITY_OPTIONS = [
  { value: "lead", label: "Lead" },
  { value: "opportunity", label: "Opportunity" },
  { value: "account", label: "Account" },
  { value: "contact", label: "Contact" },
];

function RuleForm({
  initial,
  conditionCandidatesByEntity,
  pending,
  onCancel,
  onSubmit,
}: {
  initial?: AdminValidationRule;
  conditionCandidatesByEntity: Record<string, ConditionCandidate[]>;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (fd: FormData) => void;
}) {
  const [entityType, setEntityType] = useState(initial?.entityType ?? "lead");
  const [conditions, setConditions] = useState<ConditionGroup | null>(initial?.conditions ?? null);
  const conditionCandidates = conditionCandidatesByEntity[entityType] ?? [];

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    onSubmit(new FormData(e.currentTarget));
  }

  return (
    <form onSubmit={submit} style={{ padding: 18, borderBottom: "1px solid var(--hair)", display: "grid", gap: 12 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
        <div className="field">
          <label htmlFor="vr-name">Rule name</label>
          <input id="vr-name" name="name" placeholder="Close Date after Open Date" defaultValue={initial?.name} required />
        </div>
        <div className="field">
          <label htmlFor="vr-entity">Object</label>
          <Select
            id="vr-entity"
            name="entityType"
            value={entityType}
            onChange={(v) => {
              setEntityType(v);
              setConditions(null);
            }}
            options={ENTITY_OPTIONS}
          />
        </div>
      </div>

      <div className="field">
        <label>Must hold to be valid</label>
        <ConditionTreeEditor candidates={conditionCandidates} value={conditions} onChange={setConditions} />
        <input type="hidden" name="conditions" value={conditions ? JSON.stringify(conditions) : ""} />
        <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 6, display: "block" }}>
          Checked on every save. If this doesn&rsquo;t hold, the save is blocked with the message below — the
          opposite of Salesforce&rsquo;s convention, so write the condition as what SHOULD be true, not the error case.
        </span>
      </div>

      <div className="field">
        <label htmlFor="vr-message">Error message</label>
        <input id="vr-message" name="message" placeholder="Close Date must be after Open Date." defaultValue={initial?.message} required />
        <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 3 }}>Shown to the rep, alongside any other validation errors on that save.</span>
      </div>

      <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
        <input type="checkbox" name="enabled" defaultChecked={initial?.enabled ?? true} />
        Enabled
      </label>

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button type="button" className="pillbtn" onClick={onCancel} disabled={pending}>
          Cancel
        </button>
        <button type="submit" className="pillbtn dark" disabled={pending}>
          {pending ? "Saving…" : initial ? "Save changes" : "Add rule"}
        </button>
      </div>
    </form>
  );
}

export default function ValidationRulesAdmin({
  rules,
  conditionCandidatesByEntity,
}: {
  rules: AdminValidationRule[];
  conditionCandidatesByEntity: Record<string, ConditionCandidate[]>;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const msgTone = msg?.ok ? "var(--mint)" : "var(--red)";

  const editingRule = editingId ? rules.find((r) => r.id === editingId) : undefined;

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
        <h3>Validation</h3>
        <div className="r">
          <span className="chip">{rules.length} rule{rules.length === 1 ? "" : "s"}</span>
          <button
            className="pillbtn dark"
            onClick={() => {
              setEditingId(null);
              setAdding((v) => !v);
            }}
          >
            <Icon name="plus" />
            Add rule
          </button>
        </div>
      </div>

      <div style={{ padding: "12px 18px 4px", fontSize: 12, color: "var(--t55)" }}>
        Blocks a save with a custom error message when a condition doesn&rsquo;t hold — e.g. &ldquo;Close Date must be after Open Date&rdquo; or &ldquo;Economic Buyer must be set before Proposal&rdquo;. Same condition-tree builder as Workflows and Dynamic Logic.
      </div>

      {adding && (
        <RuleForm
          conditionCandidatesByEntity={conditionCandidatesByEntity}
          pending={pending}
          onCancel={() => setAdding(false)}
          onSubmit={(fd) => run(() => createValidationRuleAction(fd), () => setAdding(false))}
        />
      )}
      {editingRule && (
        <RuleForm
          initial={editingRule}
          conditionCandidatesByEntity={conditionCandidatesByEntity}
          pending={pending}
          onCancel={() => setEditingId(null)}
          onSubmit={(fd) => run(() => updateValidationRuleAction(editingRule.id, fd), () => setEditingId(null))}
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
              <th style={{ padding: "10px 18px" }}>Rule</th>
              <th style={{ padding: "10px 12px" }}>Object</th>
              <th style={{ padding: "10px 12px" }}>Conditions</th>
              <th style={{ padding: "10px 18px" }} />
            </tr>
          </thead>
          <tbody>
            {rules.length === 0 && (
              <tr><td colSpan={4} style={{ padding: "14px 18px", color: "var(--t40)", fontSize: 12 }}>No validation rules yet.</td></tr>
            )}
            {rules.map((r) => {
              const conditionCount = r.conditions?.rules.length ?? 0;
              return (
              <tr key={r.id} style={{ borderTop: "1px solid var(--hair)", background: editingId === r.id ? "var(--hair)" : undefined, opacity: r.enabled ? 1 : 0.55 }}>
                <td style={{ padding: "11px 18px" }}>
                  <div style={{ fontWeight: 600 }}>{r.name}</div>
                  <div style={{ color: "var(--t55)", fontSize: 11.5 }}>{r.message}</div>
                </td>
                <td style={{ padding: "11px 12px", color: "var(--t55)" }}>{ENTITY_OPTIONS.find((o) => o.value === r.entityType)?.label ?? r.entityType}</td>
                <td style={{ padding: "11px 12px", color: "var(--t55)" }}>{conditionCount} condition{conditionCount === 1 ? "" : "s"}</td>
                <td style={{ padding: "11px 18px", textAlign: "right", whiteSpace: "nowrap" }}>
                  <button className="tab" disabled={pending} onClick={() => run(() => toggleValidationRuleAction(r.id, !r.enabled))}>
                    {r.enabled ? "Disable" : "Enable"}
                  </button>
                  <button
                    className="tab"
                    disabled={pending}
                    onClick={() => {
                      setAdding(false);
                      setEditingId((cur) => (cur === r.id ? null : r.id));
                    }}
                  >
                    {editingId === r.id ? "Close" : "Edit"}
                  </button>
                  <button
                    className="tab"
                    disabled={pending}
                    onClick={() => {
                      if (window.confirm(`Delete rule "${r.name}"?`)) run(() => deleteValidationRuleAction(r.id));
                    }}
                  >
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

"use client";
/* Admin console → Workflows. Mirrors FieldsAdmin.tsx's add/edit-form-above-a-table shape, scaled
   down to this feature's deliberately narrow scope (see lib/db/workflow-rules.ts's own header):
   one trigger (entity reaches a status), one action (notify the owner). */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { Select } from "@/components/crm/Select";
import ConditionTreeEditor, { type ConditionCandidate, inputTypeForField } from "@/components/admin/ConditionTreeEditor";
import { type ConditionGroup } from "@/lib/logic/condition-tree";
import { type DisqualifyReasonOption } from "@/lib/db/disqualify-reasons";
import { createWorkflowRuleAction, updateWorkflowRuleAction, toggleWorkflowRuleAction, deleteWorkflowRuleAction } from "@/app/admin/actions";

export type AdminWorkflowRule = {
  id: string;
  name: string;
  entityType: string;
  toStatus: string | null;
  message: string;
  enabled: boolean;
  createdAt: Date | string;
  actionType: string;
  actionConfig: unknown;
  conditions: ConditionGroup | null;
  triggerType: string;
  triggerConfig: unknown;
};

export type WorkflowFieldCandidate = { key: string; label: string; fieldType: string; options: string[] | null };

const ENTITY_OPTIONS = [
  { value: "lead", label: "Lead" },
  { value: "opportunity", label: "Opportunity" },
  { value: "account", label: "Account" },
  { value: "contact", label: "Contact" },
];

// M135 — Contact has no status-like column at all (lib/logic/record-facts.ts's own comment), so
// "Reaches a status" is meaningless for it; only offer the trigger types a given object actually
// supports rather than showing an option that can never do anything. M141 — "Field values match"
// has no such restriction (it only ever reads customFields + whatever typed candidates an object
// has, which can be an empty list for Contact — see conditionCandidatesByEntity), so it's offered
// for every object.
const ALL_TRIGGER_OPTIONS = [
  { value: "status_reached", label: "Reaches a status" },
  { value: "no_activity", label: "Has no activity for N days" },
  { value: "field_condition", label: "Field values match" },
];
function triggerOptionsFor(entityType: string) {
  return entityType === "contact" ? ALL_TRIGGER_OPTIONS.filter((o) => o.value !== "status_reached") : ALL_TRIGGER_OPTIONS;
}

// M135 — tasks have no accountId column and Account's own page has nowhere to show one yet (see
// lib/db/workflow-rules.ts's sanitizeActionConfig, the real server-side enforcement of this same
// restriction); "Create a task" is left off Account's own action list rather than offered and
// silently rejected. M141 — "Set status" is Lead-only for the same reason (same file's own
// ACTION_TYPES doc comment): Opportunity stage changes must go through updateOpportunityStage's
// transition validation, Account/Contact have no admin-editable status pipeline to target. M142 —
// "Disqualify" is Lead-only for the same reason as "Set status" (it's a specialization of it).
const ALL_ACTION_OPTIONS = [
  { value: "notify_owner", label: "Notify the owner" },
  { value: "create_task", label: "Create a task" },
  { value: "update_field", label: "Update a field" },
  { value: "set_status", label: "Set status" },
  { value: "disqualify", label: "Disqualify (with reason)" },
];
function actionOptionsFor(entityType: string) {
  return ALL_ACTION_OPTIONS.filter((o) => {
    if (o.value === "create_task" && entityType === "account") return false;
    if ((o.value === "set_status" || o.value === "disqualify") && entityType !== "lead") return false;
    return true;
  });
}

const MESSAGE_LABEL: Record<string, string> = {
  notify_owner: "Notify the record's owner with",
  create_task: "Task title",
  update_field: "Description (internal note — not shown to anyone)",
  disqualify: "Description (internal note — not shown to anyone)",
  set_status: "Description (internal note — not shown to anyone)",
};

function actionFieldConfig(actionConfig: unknown): { key?: string; value?: unknown } {
  return (actionConfig ?? {}) as { key?: string; value?: unknown };
}

function RuleForm({
  initial,
  statusesByEntity,
  fieldDefsByEntity,
  conditionCandidatesByEntity,
  disqualifyReasons,
  pending,
  onCancel,
  onSubmit,
}: {
  initial?: AdminWorkflowRule;
  statusesByEntity: Record<string, string[]>;
  fieldDefsByEntity: Record<string, WorkflowFieldCandidate[]>;
  conditionCandidatesByEntity: Record<string, ConditionCandidate[]>;
  disqualifyReasons: DisqualifyReasonOption[];
  pending: boolean;
  onCancel: () => void;
  onSubmit: (fd: FormData) => void;
}) {
  const [entityType, setEntityType] = useState(initial?.entityType ?? "lead");
  const statusOptions = statusesByEntity[entityType] ?? [];
  const [triggerType, setTriggerType] = useState(initial?.triggerType ?? "status_reached");
  const [days, setDays] = useState(String((initial?.triggerConfig as { days?: number } | null)?.days ?? 7));
  const [actionType, setActionType] = useState(initial?.actionType ?? "notify_owner");
  const initialFieldCfg = actionFieldConfig(initial?.actionConfig);
  const [fieldKey, setFieldKey] = useState(initialFieldCfg.key ?? "");
  const [fieldValue, setFieldValue] = useState(initialFieldCfg.value != null ? String(initialFieldCfg.value) : "");
  const [actionStatus, setActionStatus] = useState((initial?.actionConfig as { status?: string } | null)?.status ?? "");
  const initialDqCfg = (initial?.actionConfig as { category?: string; reason?: string } | null) ?? {};
  const [dqCategory, setDqCategory] = useState(initialDqCfg.category ?? "");
  const [dqReason, setDqReason] = useState(initialDqCfg.reason ?? "");
  const dqCategories = [...new Set(disqualifyReasons.map((r) => r.category))];
  const dqReasons = disqualifyReasons.filter((r) => r.category === dqCategory).map((r) => r.reason);
  const fieldCandidates = fieldDefsByEntity[entityType] ?? [];
  const chosenField = fieldCandidates.find((f) => f.key === fieldKey);
  const [conditions, setConditions] = useState<ConditionGroup | null>(initial?.conditions ?? null);
  const conditionCandidates = conditionCandidatesByEntity[entityType] ?? [];

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    onSubmit(new FormData(e.currentTarget));
  }

  return (
    <form onSubmit={submit} style={{ padding: 18, borderBottom: "1px solid var(--hair)", display: "grid", gap: 12 }}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <div className="field">
          <label htmlFor="wr-name">Rule name</label>
          <input id="wr-name" name="name" placeholder="Notify on disqualification" defaultValue={initial?.name} required />
        </div>
        <div className="field">
          <label htmlFor="wr-entity">Object</label>
          <Select
            id="wr-entity"
            name="entityType"
            value={entityType}
            onChange={(v) => {
              setEntityType(v);
              setFieldKey("");
              setFieldValue("");
              setActionStatus("");
              setDqCategory("");
              setDqReason("");
              setConditions(null);
              // Neither replacement is a user-visible surprise mid-edit — they only kick in when
              // switching TO an object that can't support the currently-picked trigger/action, and
              // both replacements are themselves always valid for every object.
              if (v === "contact" && triggerType === "status_reached") setTriggerType("no_activity");
              if (v === "account" && actionType === "create_task") setActionType("notify_owner");
              if (v !== "lead" && (actionType === "set_status" || actionType === "disqualify")) setActionType("notify_owner");
            }}
            options={ENTITY_OPTIONS}
          />
        </div>
      </div>

      <div className="field">
        <label htmlFor="wr-trigger">When</label>
        <Select id="wr-trigger" name="triggerType" value={triggerType} onChange={setTriggerType} options={triggerOptionsFor(entityType)} />
      </div>

      {triggerType === "status_reached" ? (
        <div className="field">
          <label htmlFor="wr-status">Status/stage becomes</label>
          <Select
            id="wr-status"
            name="toStatus"
            defaultValue={initial?.toStatus ?? ""}
            placeholder="Pick a status…"
            options={statusOptions.map((s) => ({ value: s, label: s }))}
          />
          <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 3 }}>
            Fires once per real transition into this status — a re-save of the same status doesn&rsquo;t re-fire it.
          </span>
        </div>
      ) : triggerType === "no_activity" ? (
        <div className="field" style={{ maxWidth: 200 }}>
          <label htmlFor="wr-days">Days of no activity</label>
          <input id="wr-days" name="triggerDays" type="number" min={1} value={days} onChange={(e) => setDays(e.target.value)} />
          <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 3 }}>
            Checked once a day. Fires once when a record first crosses this threshold, then again only if it goes quiet for another {days || "N"} days after new activity — never every day it stays idle.
          </span>
        </div>
      ) : (
        <div style={{ fontSize: 10.5, color: "var(--t40)" }}>
          Fires whenever the record is saved, purely off the conditions below — set at least one.
        </div>
      )}

      <div className="field">
        <label>{triggerType === "field_condition" ? "When" : "Only when (optional)"}</label>
        <ConditionTreeEditor candidates={conditionCandidates} value={conditions} onChange={setConditions} />
        <input type="hidden" name="conditions" value={conditions ? JSON.stringify(conditions) : ""} />
        <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 6, display: "block" }}>
          {triggerType === "field_condition"
            ? "This is the trigger itself — checked every time the record's fields are saved, and fires whenever it matches."
            : "No conditions = fires on every transition into that status, same as before. Checked against the record at the moment it reaches the status above."}
        </span>
      </div>

      <div className="field">
        <label htmlFor="wr-action">Then</label>
        <Select
          id="wr-action"
          name="actionType"
          value={actionType}
          onChange={(v) => {
            setActionType(v);
            setFieldKey("");
            setFieldValue("");
            setDqCategory("");
            setDqReason("");
          }}
          options={actionOptionsFor(entityType)}
        />
      </div>

      <div className="field">
        <label htmlFor="wr-message">{MESSAGE_LABEL[actionType] ?? MESSAGE_LABEL.notify_owner}</label>
        <input id="wr-message" name="message" placeholder={actionType === "create_task" ? "Follow up on disqualification" : "Lead disqualified — review the reason"} defaultValue={initial?.message} required />
        {actionType === "notify_owner" && (
          <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 3 }}>
            Shows in the owner&rsquo;s notification bell, followed by the record&rsquo;s own name. Nothing sends if the record has no owner, or the owner is whoever changed the status.
          </span>
        )}
      </div>

      {actionType === "create_task" && (
        <div className="field" style={{ maxWidth: 200 }}>
          <label htmlFor="wr-due">Due in (days)</label>
          <input id="wr-due" name="actionDueInDays" type="number" min={0} placeholder="0" defaultValue={(actionFieldConfig(initial?.actionConfig) as { dueInDays?: number }).dueInDays ?? 0} />
          <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 3 }}>0 = due the day the rule fires. Assigned to the record&rsquo;s owner.</span>
        </div>
      )}

      {actionType === "update_field" && (
        <div className="field">
          <label>Set field</label>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Select
              value={fieldKey}
              onChange={(v) => {
                setFieldKey(v);
                setFieldValue("");
              }}
              placeholder="a field…"
              disabled={fieldCandidates.length === 0}
              style={{ minWidth: 160 }}
              options={fieldCandidates.map((f) => ({ value: f.key, label: f.label }))}
            />
            <span style={{ fontSize: 12, color: "var(--t55)" }}>to</span>
            {chosenField?.fieldType === "select" || chosenField?.fieldType === "multiselect" ? (
              <Select
                value={fieldValue}
                onChange={setFieldValue}
                disabled={!fieldKey}
                placeholder="a value…"
                style={{ minWidth: 140 }}
                options={(chosenField.options ?? []).map((o) => ({ value: o, label: o }))}
              />
            ) : chosenField?.fieldType === "checkbox" ? (
              <Select
                value={fieldValue}
                onChange={setFieldValue}
                disabled={!fieldKey}
                placeholder="…"
                style={{ minWidth: 110 }}
                options={[{ value: "true", label: "Checked" }, { value: "false", label: "Unchecked" }]}
              />
            ) : (
              <input
                value={fieldValue}
                onChange={(e) => setFieldValue(e.target.value)}
                disabled={!fieldKey}
                type={inputTypeForField(chosenField?.fieldType ?? "text")}
                placeholder="value"
                style={{ width: 160 }}
              />
            )}
          </div>
          <input type="hidden" name="actionFieldKey" value={fieldKey} />
          <input type="hidden" name="actionFieldValue" value={fieldValue} />
          <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 3 }}>
            {fieldCandidates.length === 0
              ? "This object has no custom fields yet to update."
              : "Writes to this field's stored value only — never a status/stage column, so this can't cause the rule to re-fire itself."}
          </span>
        </div>
      )}

      {actionType === "set_status" && (
        <div className="field" style={{ maxWidth: 220 }}>
          <label htmlFor="wr-action-status">Set status to</label>
          <Select
            id="wr-action-status"
            value={actionStatus}
            onChange={setActionStatus}
            placeholder="Pick a status…"
            options={statusOptions.map((s) => ({ value: s, label: s }))}
          />
          <input type="hidden" name="actionStatus" value={actionStatus} />
          <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 3 }}>
            Works with any trigger above — safe from re-firing itself, since this never re-runs rule matching.
          </span>
        </div>
      )}

      {actionType === "disqualify" && (
        <div className="field">
          <label>Disqualify with</label>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Select
              value={dqCategory}
              onChange={(v) => {
                setDqCategory(v);
                setDqReason("");
              }}
              placeholder="a category…"
              style={{ minWidth: 200 }}
              options={dqCategories.map((c) => ({ value: c, label: c }))}
            />
            <Select
              value={dqReason}
              onChange={setDqReason}
              disabled={!dqCategory}
              placeholder="a reason…"
              style={{ minWidth: 220 }}
              options={dqReasons.map((r) => ({ value: r, label: r }))}
            />
          </div>
          <input type="hidden" name="actionDisqualifyCategory" value={dqCategory} />
          <input type="hidden" name="actionDisqualifyReason" value={dqReason} />
          <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 3 }}>
            Same category/reason taxonomy as the Lead Progression card&rsquo;s manual Disqualify control — sets the status, demo outcome, and reason together, so it reads correctly everywhere else in the app.
          </span>
        </div>
      )}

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

export default function WorkflowRulesAdmin({
  rules,
  statusesByEntity,
  fieldDefsByEntity,
  conditionCandidatesByEntity,
  disqualifyReasons,
}: {
  rules: AdminWorkflowRule[];
  statusesByEntity: Record<string, string[]>;
  fieldDefsByEntity: Record<string, WorkflowFieldCandidate[]>;
  conditionCandidatesByEntity: Record<string, ConditionCandidate[]>;
  disqualifyReasons: DisqualifyReasonOption[];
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
        <h3>Workflows</h3>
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
        No-code &ldquo;when [a status is reached / no activity for N days / field values match], then [notify the owner / create a task / update a field / set a Lead&rsquo;s status / disqualify a Lead with a reason]&rdquo; rules — the same shape as the ad hoc auto-promotion logic already built into this app, just admin-configurable instead of code.
      </div>

      {adding && (
        <RuleForm
          statusesByEntity={statusesByEntity}
          fieldDefsByEntity={fieldDefsByEntity}
          conditionCandidatesByEntity={conditionCandidatesByEntity}
          disqualifyReasons={disqualifyReasons}
          pending={pending}
          onCancel={() => setAdding(false)}
          onSubmit={(fd) => run(() => createWorkflowRuleAction(fd), () => setAdding(false))}
        />
      )}
      {editingRule && (
        <RuleForm
          initial={editingRule}
          statusesByEntity={statusesByEntity}
          fieldDefsByEntity={fieldDefsByEntity}
          conditionCandidatesByEntity={conditionCandidatesByEntity}
          disqualifyReasons={disqualifyReasons}
          pending={pending}
          onCancel={() => setEditingId(null)}
          onSubmit={(fd) => run(() => updateWorkflowRuleAction(editingRule.id, fd), () => setEditingId(null))}
        />
      )}

      {msg && (
        <div style={{ margin: "12px 18px 0", fontSize: 12, color: msgTone, background: `color-mix(in srgb, ${msgTone} 10%, transparent)`, border: `1px solid color-mix(in srgb, ${msgTone} 30%, transparent)`, borderRadius: "var(--r-md)", padding: "8px 11px" }}>
          {msg.text}
        </div>
      )}

      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginTop: 8 }}>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--t55)", fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.05em" }}>
              <th style={{ padding: "10px 18px" }}>Rule</th>
              <th style={{ padding: "10px 12px" }}>Object</th>
              <th style={{ padding: "10px 12px" }}>Trigger</th>
              <th style={{ padding: "10px 12px" }}>On</th>
              <th style={{ padding: "10px 12px" }}>Then</th>
              <th style={{ padding: "10px 18px" }} />
            </tr>
          </thead>
          <tbody>
            {rules.length === 0 && (
              <tr><td colSpan={6} style={{ padding: "14px 18px", color: "var(--t40)", fontSize: 12 }}>No workflow rules yet.</td></tr>
            )}
            {rules.map((r) => {
              const actionLabel = ALL_ACTION_OPTIONS.find((a) => a.value === r.actionType)?.label ?? "Notify the owner";
              const fieldCfg = actionFieldConfig(r.actionConfig);
              const fieldLabel = r.actionType === "update_field" ? fieldDefsByEntity[r.entityType]?.find((f) => f.key === fieldCfg.key)?.label ?? fieldCfg.key : null;
              const statusLabel = r.actionType === "set_status" ? ((r.actionConfig as { status?: string } | null)?.status ?? null) : null;
              const dqCfg = r.actionType === "disqualify" ? ((r.actionConfig as { category?: string; reason?: string } | null) ?? null) : null;
              const conditionCount = r.conditions?.rules.length ?? 0;
              return (
              <tr key={r.id} style={{ borderTop: "1px solid var(--hair)", background: editingId === r.id ? "var(--hair)" : undefined, opacity: r.enabled ? 1 : 0.55 }}>
                <td style={{ padding: "11px 18px" }}>
                  <div style={{ fontWeight: 600 }}>{r.name}</div>
                  <div style={{ color: "var(--t55)", fontSize: 11.5 }}>{r.message}</div>
                </td>
                <td style={{ padding: "11px 12px", color: "var(--t55)" }}>{ENTITY_OPTIONS.find((o) => o.value === r.entityType)?.label ?? r.entityType}</td>
                <td style={{ padding: "11px 12px", color: "var(--t55)" }}>
                  {r.triggerType === "no_activity" ? "idle" : r.triggerType === "field_condition" ? "matches" : "reaches"}
                </td>
                <td style={{ padding: "11px 12px", color: "var(--t55)" }}>
                  {r.triggerType === "no_activity"
                    ? `${(r.triggerConfig as { days?: number } | null)?.days ?? "?"} days`
                    : r.triggerType === "field_condition"
                      ? `${conditionCount} condition${conditionCount === 1 ? "" : "s"}`
                      : r.toStatus}
                  {r.triggerType !== "field_condition" && conditionCount > 0 && (
                    <span style={{ color: "var(--t40)", fontSize: 11 }}> · if {conditionCount} condition{conditionCount === 1 ? "" : "s"}</span>
                  )}
                </td>
                <td style={{ padding: "11px 12px", color: "var(--t55)", fontSize: 11.5 }}>
                  {actionLabel}
                  {fieldLabel && <span style={{ color: "var(--t40)" }}> · {fieldLabel}</span>}
                  {statusLabel && <span style={{ color: "var(--t40)" }}> · {statusLabel}</span>}
                  {dqCfg?.reason && <span style={{ color: "var(--t40)" }}> · {dqCfg.reason}</span>}
                </td>
                <td style={{ padding: "11px 18px", textAlign: "right", whiteSpace: "nowrap" }}>
                  <button className="tab" disabled={pending} onClick={() => run(() => toggleWorkflowRuleAction(r.id, !r.enabled))}>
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
                      if (window.confirm(`Delete rule "${r.name}"?`)) run(() => deleteWorkflowRuleAction(r.id));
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

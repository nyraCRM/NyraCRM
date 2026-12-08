"use client";
/* Lemlist card on a lead page: CRM-linked campaigns this person is enrolled in with pause/resume/launch, interest, field and variable edits, per-step
   personalisation, skip-a-step and removal; plus their lemlist tasks. Loads after the page renders
   so a slow lemlist never holds up the lead page. Actions: app/o/leads/lemlist-lead-actions.ts. */
import { useEffect, useState } from "react";
import { Icon, LemlistMark } from "../icons";
import { Badge } from "../primitives";
import { Select } from "../Select";
import { Modal, Err, useAction, ConfirmButton, Card, Muted } from "./ui";
import { statusMeta, STEP_LABEL } from "@/lib/lemlist/constants";
import {
  loadLemlistLead,
  loadCampaignSteps,
  pauseEnrolment,
  resumeEnrolment,
  launchEnrolment,
  setEnrolmentInterest,
  removeEnrolment,
  saveEnrolmentFields,
  saveLeadVariables,
  eraseLeadVariable,
  personalizeForLead,
  resetForLead,
  skipStepForLead,
  createLemlistTask,
  updateLemlistTask,
  ignoreLemlistTask,
  type LemlistLeadView,
} from "@/app/o/leads/lemlist-lead-actions";
import type { Membership, LemlistTask, NewTask } from "@/lib/lemlist/leads";
import type { Step } from "@/lib/lemlist/sequences";
import type { Roles } from "./ui";
import { ContactDncSwitch } from "./Compliance";
import { CopyLeadToLemlistButton } from "./CrmViews";
import { EnrichPerson } from "./Prospecting";

const STANDARD = ["firstName", "lastName", "companyName", "jobTitle"] as const;
const MESSAGE_STEPS = new Set(["email", "linkedinInvite", "linkedinSend", "linkedinInMail", "whatsappMessage", "sms"]);

/* ---------------------------------------------------------------- tasks (shared with /o/tasks/lemlist) */

const priorityLabel = (p: number | null) => (p === 2 ? "High" : p === 1 ? "Medium" : p === 0 ? "Low" : null);
const taskColor: Record<string, string> = { due: "#E24AF2", upcoming: "#1A8AF6", paused: "#E6B800", done: "#3DD680", ignored: "#969696" };

export function TaskList({ tasks, canEdit, showLead }: { tasks: LemlistTask[]; canEdit: boolean; showLead?: boolean }) {
  const { pending, error, go } = useAction();
  const [when, setWhen] = useState<Record<string, string>>({});
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const visible = tasks.filter((t) => !hidden.has(t.id));
  if (!visible.length) return <Muted>No lemlist tasks.</Muted>;
  const hide = (id: string) => setHidden((h) => new Set(h).add(id));
  return (
    <>
      <Err msg={error} />
      {visible.map((t) => (
        <div key={t.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 0", borderBottom: "1px solid var(--hair)", flexWrap: "wrap" }}>
          <Badge txt={t.status} c={taskColor[t.status] ?? "#969696"} />
          <div style={{ flex: 1, minWidth: 180 }}>
            <div style={{ fontWeight: 600, fontSize: 13 }}>
              {t.title ?? STEP_LABEL[t.type] ?? t.type}
              {priorityLabel(t.priority) && <span className="chip" style={{ marginLeft: 6 }}>{priorityLabel(t.priority)}</span>}
            </div>
            <div style={{ fontSize: 11.5, color: "var(--t55)" }}>
              {showLead && (t.leadName || t.company) ? `${[t.leadName, t.company].filter(Boolean).join(" · ")} · ` : ""}
              {t.dueDate ? `due ${new Date(t.dueDate).toLocaleString()}` : "no due date"}
              {t.ownerName ? ` · ${t.ownerName}` : ""}
            </div>
          </div>
          {canEdit && t.status !== "done" && t.status !== "ignored" && (
            <>
              <input
                type="datetime-local"
                aria-label="New due date"
                value={when[t.id] ?? ""}
                onChange={(e) => setWhen((w) => ({ ...w, [t.id]: e.target.value }))}
                style={{ fontSize: 12, padding: "4px 6px", border: "1px solid var(--border)", borderRadius: "var(--r-sm)", background: "var(--card)", color: "var(--text)" }}
              />
              {when[t.id] && (
                <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => updateLemlistTask(t.id, { dueDate: when[t.id] }))}>Reschedule</button>
              )}
              <button type="button" className="pillbtn dark" disabled={pending} onClick={() => go(() => updateLemlistTask(t.id, { done: true }), () => hide(t.id))}>
                <Icon name="check" />Done
              </button>
              <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => ignoreLemlistTask(t.id), () => hide(t.id))}>Ignore</button>
            </>
          )}
        </div>
      ))}
    </>
  );
}

export function NewTaskButton({ recordOptions, team, onDone }: { recordOptions: { value: string; label: string }[]; team: { userId: string; name: string }[]; onDone?: () => void }) {
  const [open, setOpen] = useState(false);
  const blank = (): NewTask => ({ type: "manual", recordId: recordOptions[0]?.value ?? "", assignedTo: team[0]?.userId ?? "", dueDate: "", title: "" });
  const [t, setT] = useState<NewTask>(blank);
  const { pending, error, go } = useAction();
  const set = <K extends keyof NewTask>(k: K, v: NewTask[K]) => setT((x) => ({ ...x, [k]: v }));
  if (!recordOptions.length) return null;
  return (
    <>
      <button type="button" className="pillbtn" onClick={() => (setT(blank()), setOpen(true))}><Icon name="plus" />Task</button>
      {open && (
        <Modal title="New lemlist task" sub="Shows up in Lemlist's task list" icon="check" onClose={() => !pending && setOpen(false)} wide>
          <Err msg={error} />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              go(() => createLemlistTask(t), () => (setOpen(false), onDone?.()));
            }}
          >
            <div className="fgrid" style={{ marginBottom: 14 }}>
              <div className="field">
                <label htmlFor="nt-type">Type</label>
                <Select id="nt-type" value={t.type} onChange={(v) => set("type", v as NewTask["type"])} options={[["manual", "Manual task"], ["phone", "Call"], ["email", "Email"], ["linkedin", "LinkedIn message"], ["whatsapp", "WhatsApp message"]].map(([value, label]) => ({ value, label }))} />
              </div>
              {recordOptions.length > 1 && (
                <div className="field">
                  <label htmlFor="nt-rec">For</label>
                  <Select id="nt-rec" value={t.recordId} onChange={(v) => set("recordId", v)} options={recordOptions} />
                </div>
              )}
              <div className="field">
                <label htmlFor="nt-who">Assigned to</label>
                <Select id="nt-who" value={t.assignedTo} onChange={(v) => set("assignedTo", v)} options={team.map((m) => ({ value: m.userId, label: m.name }))} />
              </div>
              <div className="field">
                <label htmlFor="nt-due">Due</label>
                <input id="nt-due" type="datetime-local" required value={t.dueDate} onChange={(e) => set("dueDate", e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="nt-pri">Priority</label>
                <Select id="nt-pri" value={t.priority ?? ""} onChange={(v) => set("priority", v as NewTask["priority"])} options={[["", "None"], ["0", "Low"], ["1", "Medium"], ["2", "High"]].map(([value, label]) => ({ value, label }))} />
              </div>
              <div className="field full">
                <label htmlFor="nt-title">Title</label>
                <input id="nt-title" maxLength={400} value={t.title ?? ""} onChange={(e) => set("title", e.target.value)} />
              </div>
              <div className="field full">
                <label htmlFor="nt-msg">Instructions</label>
                <textarea id="nt-msg" rows={3} value={t.message ?? ""} onChange={(e) => set("message", e.target.value)} />
              </div>
              {t.type === "email" && (
                <div className="field full">
                  <label htmlFor="nt-subj">Draft subject</label>
                  <input id="nt-subj" maxLength={400} value={t.subject ?? ""} onChange={(e) => set("subject", e.target.value)} />
                </div>
              )}
              {(t.type === "email" || t.type === "linkedin" || t.type === "whatsapp") && (
                <div className="field full">
                  <label htmlFor="nt-draft">Draft message</label>
                  <textarea id="nt-draft" rows={4} value={t.content ?? ""} onChange={(e) => set("content", e.target.value)} />
                </div>
              )}
            </div>
            <button type="submit" className="pillbtn dark" disabled={pending || !t.dueDate}>{pending ? "Creating…" : "Create task"}</button>
          </form>
        </Modal>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- one enrolment */

function EnrolmentRow({ m, roles, onChange }: { m: Membership; roles: Roles; onChange: () => void }) {
  const [mode, setMode] = useState<"fields" | "vars" | "step" | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [vars, setVars] = useState<{ k: string; v: string }[]>([]);
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [stepId, setStepId] = useState("");
  const [p, setP] = useState<{ subject: string; message: string; altMessage: string }>({ subject: "", message: "", altMessage: "" });
  const [note, setNote] = useState<string | null>(null);
  const { pending, error, setError, go } = useAction();
  const campaignId = m.campaignId ?? "";
  const meta = statusMeta(m.campaignStatus ?? "");
  const step = steps?.find((s) => s.id === stepId);
  const custom = Object.keys(m.variables).filter((k) => !(STANDARD as readonly string[]).includes(k) && k !== "email");

  const open = (which: "fields" | "vars" | "step") => {
    setError(null);
    setNote(null);
    if (which === "fields") setFields(Object.fromEntries(STANDARD.map((k) => [k, m.variables[k] ?? ""])));
    if (which === "vars") setVars([...custom.map((k) => ({ k, v: m.variables[k] })), { k: "", v: "" }]);
    if (which === "step" && !steps) go(() => loadCampaignSteps(campaignId), (s) => setSteps(s.filter((x) => x.type !== "conditional")));
    setMode(which);
  };

  return (
    <div style={{ padding: "10px 0", borderBottom: "1px solid var(--hair)" }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <b>{m.campaignName ?? campaignId}</b>
        {m.campaignStatus && <Badge txt={meta.label} c={meta.c} />}
        {m.state && <span className="chip">{m.state}</span>}
        {m.isPaused && <Badge txt="lead paused" c="#E6B800" />}
        {m.emailStatus && <span className="chip">email {m.emailStatus}</span>}
      </div>
      <Err msg={error} />
      {note && <Muted>{note}</Muted>}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
        {m.isPaused ? (
          roles.canManage && (
            <ConfirmButton label="Resume" icon="play" title="Resume this lead?" body={<>Lemlist carries on sending this campaign&apos;s next steps to this person.</>} confirmLabel="Resume sending" run={() => resumeEnrolment(m.leadId)} after={onChange} />
          )
        ) : (
          roles.canEdit && <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => pauseEnrolment(m.leadId, campaignId), onChange)}><Icon name="pause" />Pause</button>
        )}
        {roles.canManage && (
          <ConfirmButton label="Launch" title="Launch this lead now?" body={<>Skips manual review and starts the sequence for this person. Lemlist still checks the campaign has no step errors and a sender is free.</>} confirmLabel="Launch" run={() => launchEnrolment(m.leadId)} after={onChange} />
        )}
        {roles.canEdit && (
          <>
            <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => setEnrolmentInterest(campaignId, m.leadId, true), () => setNote("Marked interested in lemlist."))}>Interested</button>
            <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => setEnrolmentInterest(campaignId, m.leadId, false), () => setNote("Marked not interested in lemlist."))}>Not interested</button>
            <button type="button" className="pillbtn" onClick={() => open("fields")}>Edit details</button>
            <button type="button" className="pillbtn" onClick={() => open("vars")}>Variables</button>
            <button type="button" className="pillbtn" onClick={() => open("step")}>Personalise a step</button>
          </>
        )}
        {roles.canManage && (
          <ConfirmButton label="Remove from campaign" title="Unsubscribe from this campaign?" body={<>Lemlist stops this campaign for this person. Their other campaigns are untouched.</>} confirmLabel="Remove" run={() => removeEnrolment(campaignId, m.leadId, false)} after={onChange} />
        )}
        {roles.isAdmin && (
          <ConfirmButton label="Delete in lemlist" title="Delete this lemlist lead?" body={<>The lead is deleted from the campaign in lemlist, with its history there.</>} confirmLabel="Delete lead" danger run={() => removeEnrolment(campaignId, m.leadId, true)} after={onChange} />
        )}
      </div>

      {mode === "fields" && (
        <Modal title="Lead details in lemlist" sub="Also updates the lemlist contact and company" icon="edit" onClose={() => !pending && setMode(null)}>
          <Err msg={error} />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const changed = Object.fromEntries(Object.entries(fields).filter(([k, v]) => v !== (m.variables[k] ?? "")));
              if (!Object.keys(changed).length) return setMode(null);
              go(() => saveEnrolmentFields(campaignId, m.leadId, changed), () => (setMode(null), onChange()));
            }}
          >
            <div className="fgrid" style={{ marginBottom: 14 }}>
              {STANDARD.map((k) => (
                <div className="field" key={k}>
                  <label htmlFor={`lf-${k}`}>{{ firstName: "First name", lastName: "Last name", companyName: "Company", jobTitle: "Job title" }[k]}</label>
                  <input id={`lf-${k}`} value={fields[k] ?? ""} onChange={(e) => setFields((f) => ({ ...f, [k]: e.target.value }))} />
                </div>
              ))}
            </div>
            <button type="submit" className="pillbtn dark" disabled={pending}>{pending ? "Saving…" : "Save"}</button>
          </form>
        </Modal>
      )}

      {mode === "vars" && (
        <Modal title="Custom variables" sub="Used as {{variable}} in this lead's messages" icon="hash" onClose={() => !pending && setMode(null)} wide>
          <Err msg={error} />
          {vars.map((row, i) => (
            <div key={i} style={{ display: "flex", gap: 6, marginBottom: 6 }}>
              <input aria-label="Variable name" placeholder="name" value={row.k} disabled={custom.includes(row.k) && i < custom.length} onChange={(e) => setVars((v) => v.map((x, j) => (j === i ? { ...x, k: e.target.value } : x)))} style={{ flex: 1, padding: "7px 9px", border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--card)", color: "var(--text)" }} />
              <input aria-label="Value" placeholder="value" value={row.v} onChange={(e) => setVars((v) => v.map((x, j) => (j === i ? { ...x, v: e.target.value } : x)))} style={{ flex: 2, padding: "7px 9px", border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--card)", color: "var(--text)" }} />
              {custom.includes(row.k) && i < custom.length && (
                <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => eraseLeadVariable(m.leadId, row.k), () => (setVars((v) => v.filter((_, j) => j !== i)), onChange()))}>Erase</button>
              )}
            </div>
          ))}
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button type="button" className="pillbtn" onClick={() => setVars((v) => [...v, { k: "", v: "" }])}><Icon name="plus" />Row</button>
            <button
              type="button"
              className="pillbtn dark"
              disabled={pending}
              onClick={() => {
                const out = Object.fromEntries(vars.filter((x) => x.k.trim() && x.v !== (m.variables[x.k] ?? undefined)).map((x) => [x.k.trim(), x.v]));
                if (!Object.keys(out).length) return setMode(null);
                go(() => saveLeadVariables(m.leadId, custom, out), (d) => (d.warnings.length ? setNote(d.warnings.join(" · ")) : null, setMode(null), onChange()));
              }}
            >
              {pending ? "Saving…" : "Save variables"}
            </button>
          </div>
        </Modal>
      )}

      {mode === "step" && (
        <Modal title="Personalise a step" sub="This person gets your version instead of the step's shared one" icon="edit" onClose={() => !pending && setMode(null)} wide>
          <Err msg={error} />
          {!steps ? (
            <Muted>Loading steps…</Muted>
          ) : (
            <>
              <div className="field" style={{ marginBottom: 12 }}>
                <label htmlFor="ps-step">Step</label>
                <Select
                  id="ps-step"
                  value={stepId}
                  onChange={(v) => {
                    setStepId(v);
                    const s = steps.find((x) => x.id === v);
                    setP({ subject: s?.subject ?? "", message: s?.message ?? "", altMessage: "" });
                  }}
                  options={[{ value: "", label: "Choose a step…" }, ...steps.map((s) => ({ value: s.id, label: `${s.index}. ${STEP_LABEL[s.type] ?? s.type}${s.subject ? ` — ${s.subject}` : ""}` }))]}
                />
              </div>
              {step && MESSAGE_STEPS.has(step.type) && (
                <div className="fgrid" style={{ marginBottom: 12 }}>
                  {(step.type === "email" || step.type === "linkedinInMail") && (
                    <div className="field full">
                      <label htmlFor="ps-subj">Subject</label>
                      <input id="ps-subj" value={p.subject} onChange={(e) => setP({ ...p, subject: e.target.value })} />
                    </div>
                  )}
                  <div className="field full">
                    <label htmlFor="ps-msg">Message</label>
                    <textarea id="ps-msg" rows={7} value={p.message} onChange={(e) => setP({ ...p, message: e.target.value })} />
                  </div>
                  {(step.type === "linkedinInvite" || step.type === "linkedinSend") && (
                    <div className="field full">
                      <label htmlFor="ps-alt">LinkedIn note (max 300 characters)</label>
                      <textarea id="ps-alt" rows={2} maxLength={300} value={p.altMessage} onChange={(e) => setP({ ...p, altMessage: e.target.value })} />
                    </div>
                  )}
                </div>
              )}
              {step && !MESSAGE_STEPS.has(step.type) && <Muted>This kind of step has no message to personalise — you can still skip it for this lead.</Muted>}
              {step && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {MESSAGE_STEPS.has(step.type) && (
                    <>
                      <button
                        type="button"
                        className="pillbtn dark"
                        disabled={pending}
                        onClick={() =>
                          go(
                            () =>
                              personalizeForLead(campaignId, m.leadId, step.id, {
                                message: p.message,
                                ...(step.type === "email" || step.type === "linkedinInMail" ? { subject: p.subject } : {}),
                                ...(p.altMessage ? { altMessage: p.altMessage } : {}),
                              }),
                            () => setNote("Saved — this person gets your version of the step.")
                          )
                        }
                      >
                        Save for this lead
                      </button>
                      <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => resetForLead(campaignId, m.leadId, step.id), () => setNote("Back to the step's shared version."))}>Reset to shared</button>
                    </>
                  )}
                  {roles.canManage && (
                    <ConfirmButton
                      label="Skip for this lead"
                      title="Skip this step for this person?"
                      body={<>They move on to the next step after its delay. <b>This can&apos;t be undone.</b></>}
                      confirmLabel="Skip step"
                      run={() => skipStepForLead(campaignId, m.leadId, step.id)}
                      after={() => setNote("Step skipped for this lead.")}
                    />
                  )}
                </div>
              )}
            </>
          )}
        </Modal>
      )}
    </div>
  );
}

export function LemlistLeadCard({ email, leadId, roles }: { email: string | null; leadId?: string; roles: Roles }) {
  const [view, setView] = useState<LemlistLeadView | null>(null);
  const [tick, setTick] = useState(0);
  const { pending, error, go } = useAction();
  useEffect(() => {
    if (email) go(() => loadLemlistLead(email), setView);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [email, tick]);
  const reload = () => setTick((t) => t + 1);
  const contactId = view?.memberships.find((membership) => membership.contactId)?.contactId;
  if (!email) {
    return (
      <Card title="Lemlist">
        <Muted>This lead has no email, so lemlist can&apos;t be looked up.</Muted>
      </Card>
    );
  }
  return (
    <Card
      title="Lemlist"
      right={
        <>
          {view && <span className="chip">{view.memberships.length} campaign{view.memberships.length === 1 ? "" : "s"}</span>}
          <LemlistMark size={14} />
        </>
      }
    >
      <Err msg={error} />
      {!view && pending && <Muted>Looking this person up in lemlist…</Muted>}
      {view && view.memberships.length === 0 && <Muted>No CRM-linked Lemlist enrollment.</Muted>}
      {view && leadId && roles.canEdit && (
        <div style={{ marginTop: 8 }}>
          <CopyLeadToLemlistButton leadId={leadId} />
        </div>
      )}
      {view && leadId && roles.canManage && (
        <details style={{ marginTop: 12 }}>
          <summary style={{ cursor: "pointer", fontSize: 12.5, fontWeight: 600 }}>Find email or phone with lemlist</summary>
          <div style={{ marginTop: 8 }}>
            <EnrichPerson roles={roles} leadId={leadId} defaults={{ email: email ?? undefined }} />
          </div>
        </details>
      )}
      {view?.memberships.map((m) => <EnrolmentRow key={m.leadId} m={m} roles={roles} onChange={reload} />)}
      {contactId && <ContactDncSwitch contactId={contactId} roles={roles} />}
      {view && view.memberships.length > 0 && (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 14 }}>
            <b style={{ fontSize: 12.5 }}>Lemlist tasks</b>
            {roles.canEdit && (
              <span style={{ marginLeft: "auto" }}>
                <NewTaskButton recordOptions={view.memberships.map((m) => ({ value: m.leadId, label: m.campaignName ?? m.leadId }))} team={view.team} onDone={reload} />
              </span>
            )}
          </div>
          <TaskList tasks={view.tasks} canEdit={roles.canEdit} />
        </>
      )}
    </Card>
  );
}

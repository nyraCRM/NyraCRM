"use client";
/* One engine sequence (docs/outreach-engine.md): settings, steps, mailboxes, enrolments. Steps
   are edited locally and saved as a whole list. */
import { useState } from "react";
import Link from "next/link";
import { Icon } from "../icons";
import { Badge } from "../primitives";
import { Card, ConfirmButton, Err, Muted, useAction } from "../lemlist/ui";
import { saveSteps, updateSequence, setSequenceMailboxes, setSequenceStatus, setEnrollmentStatus, type StepInput, type SequenceSettings } from "@/app/o/outreach/actions";

export type Roles = { member: boolean; manager: boolean; admin: boolean };
type Step = StepInput & { key: string };
type StepStat = { sent: number; opened: number; clicked: number; replied: number; failed: number };
type Enrol = { id: string; leadId: string; firstName: string; email: string | null; status: string; variant: string; nextPosition: number; nextRunAt: string | null; stopReason: string | null; mailbox: string | null };
type Box = { id: string; email: string; status: string; owner: string | null };

const TYPE_LABEL: Record<StepInput["type"], string> = { email: "Email", sms: "SMS", whatsapp: "WhatsApp", call: "Call (task)", task: "Manual task", linkedin: "LinkedIn (task)" };
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const STATUS_COLOUR: Record<string, string> = { draft: "#969696", active: "#3DD680", paused: "#E6B800", archived: "#969696", completed: "#1A8AF6", replied: "#8B78F5", bounced: "#EF4444", unsubscribed: "#F28B68", stopped: "#969696", failed: "#EF4444", connected: "#3DD680", error: "#EF4444", disconnected: "#969696" };

const newKey = () => Math.random().toString(36).slice(2);
const row = { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" } as const;

export function SequenceHeaderActions({ id, status, roles }: { id: string; status: string; roles: Roles }) {
  const { pending, error, go } = useAction();
  return (
    <>
      {error && <span style={{ fontSize: 12, color: "#EF4444" }}>{error}</span>}
      {status !== "active" && status !== "archived" && roles.member && (
        <ConfirmButton dark icon="play" label="Start sending" title="Start this sequence?" body={<>Enrolled leads start receiving its steps in the next sending window, from the chosen mailboxes.</>} confirmLabel="Start" run={() => setSequenceStatus(id, "active")} />
      )}
      {status === "active" && roles.member && (
        <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => setSequenceStatus(id, "paused"))}>
          <Icon name="pause" />
          Pause
        </button>
      )}
      {status !== "archived" && roles.member && (
        <ConfirmButton icon="x" label="Archive" title="Archive this sequence?" body={<>Every lead still in it is stopped. Its history stays.</>} confirmLabel="Archive" danger run={() => setSequenceStatus(id, "archived")} />
      )}
    </>
  );
}

export function SettingsCard({ id, initial, roles }: { id: string; initial: SequenceSettings; roles: Roles }) {
  const [s, setS] = useState(initial);
  const [saved, setSaved] = useState(false);
  const { pending, error, go } = useAction();
  const set = <K extends keyof SequenceSettings>(k: K, v: SequenceSettings[K]) => (setSaved(false), setS((p) => ({ ...p, [k]: v })));
  const ro = !roles.member;
  return (
    <Card title="Settings">
      <Err msg={error} />
      <div className="fgrid" style={{ marginBottom: 12 }}>
        <div className="field">
          <label htmlFor="sq-name">Name</label>
          <input id="sq-name" value={s.name} disabled={ro} onChange={(e) => set("name", e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="sq-tz">Time zone</label>
          <input id="sq-tz" value={s.timezone} disabled={ro} onChange={(e) => set("timezone", e.target.value)} placeholder="Europe/London" />
        </div>
        <div className="field">
          <label htmlFor="sq-ws">Send from</label>
          <input id="sq-ws" type="time" value={s.windowStart} disabled={ro} onChange={(e) => set("windowStart", e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="sq-we">Until</label>
          <input id="sq-we" type="time" value={s.windowEnd} disabled={ro} onChange={(e) => set("windowEnd", e.target.value)} />
        </div>
      </div>
      <div style={{ ...row, marginBottom: 12, fontSize: 12.5 }}>
        {DAYS.map((d, i) => (
          <label key={d} style={row}>
            <input type="checkbox" disabled={ro} checked={s.sendDays.includes(i + 1)} onChange={(e) => set("sendDays", e.target.checked ? [...s.sendDays, i + 1] : s.sendDays.filter((x) => x !== i + 1))} />
            {d}
          </label>
        ))}
      </div>
      <div style={{ ...row, gap: 16, marginBottom: 12, fontSize: 12.5 }}>
        <label style={row}><input type="checkbox" disabled={ro} checked={s.stopOnReply} onChange={(e) => set("stopOnReply", e.target.checked)} /> Stop when they reply</label>
        <label style={row}><input type="checkbox" disabled={ro} checked={s.trackOpens} onChange={(e) => set("trackOpens", e.target.checked)} /> Track opens</label>
        <label style={row}><input type="checkbox" disabled={ro} checked={s.trackClicks} onChange={(e) => set("trackClicks", e.target.checked)} /> Track clicks</label>
      </div>
      <div className="fgrid" style={{ marginBottom: 12 }}>
        <div className="field">
          <label htmlFor="sq-max">Send ceiling</label>
          <input id="sq-max" type="number" min={1} value={s.maxSends ?? ""} disabled={ro} onChange={(e) => set("maxSends", e.target.value ? Number(e.target.value) : null)} placeholder="No limit" />
        </div>
        <div className="field">
          <label htmlFor="sq-new">New leads per day</label>
          <input id="sq-new" type="number" min={1} value={s.maxNewPerDay ?? ""} disabled={ro} onChange={(e) => set("maxNewPerDay", e.target.value ? Number(e.target.value) : null)} placeholder="No limit" />
        </div>
      </div>
      <Muted>The sequence pauses itself at the send ceiling, or when more than 5% of its emails hard-bounce (after 20 sends).</Muted>
      {s.trackOpens && <Muted>Open tracking adds a pixel, which can hurt deliverability, and Apple Mail fakes opens — treat open rates as a rough signal.</Muted>}
      {!ro && (
        <div style={row}>
          <button type="button" className="pillbtn dark" disabled={pending} onClick={() => go(() => updateSequence(id, s), () => setSaved(true))}>
            {pending ? "Saving…" : "Save settings"}
          </button>
          {saved && <span style={{ fontSize: 12, color: "var(--t55)" }}>Saved.</span>}
        </div>
      )}
    </Card>
  );
}

export function StepsCard({ id, initial, stats, roles }: { id: string; initial: StepInput[]; stats: Record<string, StepStat>; roles: Roles }) {
  const [steps, setSteps] = useState<Step[]>(initial.map((s) => ({ ...s, key: s.id ?? newKey() })));
  const [dirty, setDirty] = useState(false);
  const { pending, error, go } = useAction();
  const ro = !roles.member;
  const edit = (i: number, patch: Partial<Step>) => (setDirty(true), setSteps((p) => p.map((s, j) => (j === i ? { ...s, ...patch } : s))));
  const move = (i: number, d: -1 | 1) => (setDirty(true), setSteps((p) => { const n = [...p]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n; }));
  const add = (type: Step["type"]) => (setDirty(true), setSteps((p) => [...p, { key: newKey(), type, delayDays: p.length ? 2 : 0, replyInThread: true, subject: "", body: "" }]));
  return (
    <Card title="Steps" right={<span className="chip">{steps.length}</span>}>
      <Err msg={error} />
      <Muted>
        Use {"{{firstName}}"}, {"{{lastName}}"}, {"{{company}}"}, {"{{title}}"} or any custom field key; add a fallback with {"{{company|your team}}"}. Every email gets an unsubscribe link.
      </Muted>
      {steps.map((s, i) => {
        const st = s.id ? stats[s.id] : undefined;
        return (
          <div key={s.key} className="card" style={{ padding: 14, margin: "10px 0" }}>
            <div style={{ ...row, marginBottom: 10 }}>
              <strong style={{ fontSize: 13 }}>Step {i + 1}</strong>
              <select value={s.type} disabled={ro} onChange={(e) => edit(i, { type: e.target.value as Step["type"] })} aria-label="Step type">
                {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <label style={{ ...row, fontSize: 12.5 }}>
                wait
                <input type="number" min={0} max={365} value={s.delayDays} disabled={ro} style={{ width: 64 }} onChange={(e) => edit(i, { delayDays: Number(e.target.value) })} aria-label="Days to wait" />
                {i === 0 ? "days after enrolment" : "days after the previous step"}
              </label>
              {st && <span className="chip" style={{ marginLeft: "auto" }}>{st.sent} sent · {st.opened} opened · {st.clicked} clicked · {st.replied} replied{st.failed ? ` · ${st.failed} failed` : ""}</span>}
            </div>
            {s.type === "email" && (
              <>
                {i > 0 && (
                  <label style={{ ...row, fontSize: 12.5, marginBottom: 8 }}>
                    <input type="checkbox" disabled={ro} checked={s.replyInThread ?? true} onChange={(e) => edit(i, { replyInThread: e.target.checked })} /> Send as a reply in the same thread
                  </label>
                )}
                {!(i > 0 && s.replyInThread) && (
                  <div className="field full" style={{ marginBottom: 8 }}>
                    <input placeholder="Subject" value={s.subject ?? ""} disabled={ro} onChange={(e) => edit(i, { subject: e.target.value })} aria-label="Subject" />
                  </div>
                )}
                <div className="field full" style={{ marginBottom: 8 }}>
                  <textarea rows={6} placeholder="Hi {{firstName}}, …" value={s.body ?? ""} disabled={ro} onChange={(e) => edit(i, { body: e.target.value })} aria-label="Body" />
                </div>
                <details open={Boolean(s.bodyB)}>
                  <summary style={{ fontSize: 12.5, cursor: "pointer" }}>A/B variant (half of the leads get this)</summary>
                  {!(i > 0 && s.replyInThread) && (
                    <div className="field full" style={{ margin: "8px 0" }}>
                      <input placeholder="Subject B (blank = same as A)" value={s.subjectB ?? ""} disabled={ro} onChange={(e) => edit(i, { subjectB: e.target.value })} aria-label="Subject B" />
                    </div>
                  )}
                  <div className="field full" style={{ marginTop: 8 }}>
                    <textarea rows={5} placeholder="Body B (blank = no variant)" value={s.bodyB ?? ""} disabled={ro} onChange={(e) => edit(i, { bodyB: e.target.value })} aria-label="Body B" />
                  </div>
                </details>
              </>
            )}
            {(s.type === "sms" || s.type === "whatsapp") && (
              <div className="field full">
                <textarea rows={3} placeholder="Hi {{firstName}}, …" value={s.body ?? ""} disabled={ro} onChange={(e) => edit(i, { body: e.target.value })} aria-label="Message" />
                {s.type === "whatsapp" && <Muted>Outside 24 hours from their last message, WhatsApp only delivers pre-approved templates.</Muted>}
              </div>
            )}
            {(s.type === "call" || s.type === "task" || s.type === "linkedin") && (
              <div className="field full">
                <input placeholder={s.type === "linkedin" ? "LinkedIn: message {{firstName}}" : s.type === "call" ? "Call {{firstName}}" : "Follow up with {{firstName}}"} value={s.taskTitle ?? ""} disabled={ro} onChange={(e) => edit(i, { taskTitle: e.target.value })} aria-label="Task title" />
                <Muted>Creates a task for the lead&apos;s owner{s.type === "linkedin" ? " — LinkedIn can't be automated from here" : ""}.</Muted>
              </div>
            )}
            {!ro && (
              <div style={{ ...row, marginTop: 8 }}>
                <button type="button" className="pillbtn" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><Icon name="arrowleft" />Up</button>
                <button type="button" className="pillbtn" disabled={i === steps.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><Icon name="arrowright" />Down</button>
                <button type="button" className="pillbtn" onClick={() => (setDirty(true), setSteps((p) => p.filter((_, j) => j !== i)))}><Icon name="trash" />Remove</button>
              </div>
            )}
          </div>
        );
      })}
      {!ro && (
        <div style={{ ...row, marginTop: 10 }}>
          {(Object.keys(TYPE_LABEL) as Step["type"][]).map((t) => (
            <button key={t} type="button" className="pillbtn" onClick={() => add(t)}><Icon name="plus" />{TYPE_LABEL[t]}</button>
          ))}
          <div style={{ flex: 1 }} />
          <button type="button" className="pillbtn dark" disabled={pending || !dirty} onClick={() => go(() => saveSteps(id, steps.map((s) => ({ ...s, key: undefined }))), () => setDirty(false))}>
            {pending ? "Saving…" : dirty ? "Save steps" : "Saved"}
          </button>
        </div>
      )}
    </Card>
  );
}

export function MailboxPicker({ id, all, chosen, roles }: { id: string; all: Box[]; chosen: string[]; roles: Roles }) {
  const [sel, setSel] = useState(new Set(chosen));
  const { pending, error, go } = useAction();
  return (
    <Card title="Send from" right={<Link className="pillbtn" href="/o/outreach/mailboxes"><Icon name="mail" />Sending accounts</Link>}>
      <Err msg={error} />
      {all.length === 0 && <Muted>Connect a sending account to send sequence emails.</Muted>}
      {all.map((b) => (
        <label key={b.id} style={{ ...row, fontSize: 13, margin: "6px 0" }}>
          <input type="checkbox" disabled={!roles.member} checked={sel.has(b.id)} onChange={(e) => setSel((p) => { const n = new Set(p); if (e.target.checked) n.add(b.id); else n.delete(b.id); return n; })} />
          {b.email}
          <Badge txt={b.status} c={STATUS_COLOUR[b.status] ?? "#969696"} />
          {b.owner && <span style={{ color: "var(--t55)", fontSize: 12 }}>{b.owner}</span>}
        </label>
      ))}
      {roles.member && all.length > 0 && (
        <button type="button" className="pillbtn dark" style={{ marginTop: 8 }} disabled={pending} onClick={() => go(() => setSequenceMailboxes(id, [...sel]))}>
          {pending ? "Saving…" : "Save mailboxes"}
        </button>
      )}
      <Muted>New enrolments are shared round-robin across these. Leads already enrolled keep their mailbox, so replies stay in one thread.</Muted>
    </Card>
  );
}

export function EnrolmentsCard({ rows, roles }: { rows: Enrol[]; roles: Roles }) {
  const { pending, error, go } = useAction();
  return (
    <Card title="Leads in this sequence" right={<span className="chip">{rows.length}</span>} pad={false}>
      <div style={{ padding: "0 18px" }}><Err msg={error} /></div>
      {rows.length === 0 ? (
        <div style={{ padding: "10px 18px 14px" }}><Muted>Nobody yet. Enrol leads from the Leads list or a lead&apos;s page (&ldquo;Add to GTM sequence&rdquo;).</Muted></div>
      ) : (
        <div className="tablewrap">
          <table style={{ fontSize: 12.5 }}>
            <thead><tr><th>Lead</th><th>Status</th><th>Next step</th><th>Due</th><th>Mailbox</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><a href={`/o/leads/${r.leadId}`}>{r.firstName}</a> <span style={{ color: "var(--t55)" }}>{r.email}</span></td>
                  <td><Badge txt={r.status} c={STATUS_COLOUR[r.status] ?? "#969696"} />{r.stopReason && <span style={{ color: "var(--t55)", marginLeft: 6 }}>{r.stopReason}</span>}</td>
                  <td>{["active", "paused"].includes(r.status) ? `${r.nextPosition} (${r.variant})` : "—"}</td>
                  <td>{r.nextRunAt && ["active", "paused"].includes(r.status) ? new Date(r.nextRunAt).toLocaleString() : "—"}</td>
                  <td>{r.mailbox ?? "—"}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    {r.status === "active" && roles.member && <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => setEnrollmentStatus(r.id, "paused"))}><Icon name="pause" />Pause</button>}
                    {r.status === "paused" && roles.member && <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => setEnrollmentStatus(r.id, "active"))}><Icon name="play" />Resume</button>}
                    {["active", "paused"].includes(r.status) && roles.member && <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => setEnrollmentStatus(r.id, "stopped"))}><Icon name="x" />Stop</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

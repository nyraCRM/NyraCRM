"use client";
/* Compliance + deliverability controls (Phase 6 of docs/lemlist-parity.md): the unsubscribe list,
   a contact's do-not-contact switch, lemwarm per mailbox, deliverability alerts and sender
   pictures. Server actions: app/admin/integrations/lemlist/compliance-actions.ts. */
import { useEffect, useState } from "react";
import { Badge } from "../primitives";
import { Select } from "../Select";
import { Modal, Err, useAction, ConfirmButton, Card, Muted } from "./ui";
import {
  lookupValue,
  unsubscribeValues,
  resubscribeValue,
  loadContactDnc,
  setContactDnc,
  setLemwarm,
  saveLemwarm,
  addAlert,
  saveAlert,
  removeAlert,
  syncPictures,
} from "@/app/admin/integrations/lemlist/compliance-actions";
import type { UnsubVariable, LemwarmSettings, LemwarmPatch, Alert, NewAlert, PictureStatus } from "@/lib/lemlist/compliance";
import type { Roles } from "./ui";

const SOURCE_LABEL: Record<string, string> = { lead: "they unsubscribed", abuse: "abuse report", bounced: "bounced", user: "added by a teammate", api: "added via API" };
const PROTECTED = new Set(["lead", "abuse"]);

/* ---------------------------------------------------------------- unsubscribe list */

export function UnsubscribeTools({ rows, roles }: { rows: UnsubVariable[]; roles: Roles }) {
  const [text, setText] = useState("");
  const [lookup, setLookup] = useState("");
  const [found, setFound] = useState<UnsubVariable | null | undefined>(undefined);
  const [note, setNote] = useState<string | null>(null);
  const { pending, error, go } = useAction();
  const count = text.split(/[\n,;]+/).map((v) => v.trim()).filter(Boolean).length;
  return (
    <>
      <Card title="Check a value">
        <Err msg={error} />
        <form onSubmit={(e) => (e.preventDefault(), lookup.trim() && go(() => lookupValue(lookup), setFound))} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input aria-label="Email, domain, LinkedIn URL or phone" placeholder="name@company.com, company.com, +44…" value={lookup} onChange={(e) => (setLookup(e.target.value), setFound(undefined))} style={{ flex: 1, minWidth: 220, padding: "8px 10px", border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--card)", color: "var(--text)" }} />
          <button type="submit" className="pillbtn" disabled={pending || !lookup.trim()}>Check</button>
        </form>
        {found === null && <Muted><b>{lookup}</b> isn&apos;t on lemlist&apos;s unsubscribe list.</Muted>}
        {found && <Muted><b>{found.value}</b> is unsubscribed{found.variable ? ` (${found.variable})` : ""} — {SOURCE_LABEL[String(found.source)] ?? found.source}.</Muted>}
      </Card>
      <div style={{ height: 16 }} />
      {roles.canManage && (
        <>
          <Card title="Unsubscribe">
            {note && <Muted>{note}</Muted>}
            <div className="field">
              <label htmlFor="un-values">Emails, domains, LinkedIn URLs or phone numbers — one per line (up to 10,000)</label>
              <textarea id="un-values" rows={4} value={text} onChange={(e) => setText(e.target.value)} />
            </div>
            <div style={{ marginTop: 8 }}>
              <ConfirmButton
                label={count > 1 ? `Unsubscribe ${count}` : "Unsubscribe"}
                dark
                disabled={!count}
                title={`Unsubscribe ${count} value${count === 1 ? "" : "s"}?`}
                body={<>Lemlist stops every campaign from contacting them, team-wide. A domain covers everyone at it.</>}
                confirmLabel="Unsubscribe"
                run={() => unsubscribeValues(text)}
                after={() => (setNote(`Unsubscribed ${count}.`), setText(""))}
              />
            </div>
          </Card>
          <div style={{ height: 16 }} />
        </>
      )}
      <Card title="Unsubscribed" right={<span className="chip">{rows.length} shown</span>} pad={false}>
        <div className="tablewrap">
          <table style={{ fontSize: 12.5 }}>
            <thead><tr><th>Value</th><th>Why</th><th>Since</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td style={{ wordBreak: "break-all" }}>{r.value}</td>
                  <td>{SOURCE_LABEL[String(r.source)] ?? r.source}</td>
                  <td>{r.createdAt ? new Date(r.createdAt).toLocaleDateString() : "—"}</td>
                  <td style={{ textAlign: "right" }}>
                    {roles.isAdmin && !PROTECTED.has(String(r.source)) && (
                      <ConfirmButton
                        label="Re-subscribe"
                        title={`Re-subscribe ${r.value}?`}
                        body={<>Lemlist campaigns can contact them again. Only do this if you&apos;re sure they didn&apos;t ask to be removed.</>}
                        confirmLabel="Re-subscribe"
                        danger
                        run={() => resubscribeValue(r.value)}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

/** Lemlist do-not-contact for one person (contact level), shown on the lead's Lemlist card. */
export function ContactDncSwitch({ contactId, roles }: { contactId: string; roles: Roles }) {
  const [dnc, setDnc] = useState<boolean | null>(null);
  const { error, go } = useAction();
  useEffect(() => {
    go(() => loadContactDnc(contactId), setDnc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactId]);
  if (dnc === null) return error ? <Err msg={error} /> : null;
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 8 }}>
      <Badge txt={dnc ? "Do not contact in lemlist" : "Contactable in lemlist"} c={dnc ? "#EF4444" : "#3DD680"} />
      {!dnc && roles.canManage && (
        <ConfirmButton label="Mark do not contact" title="Mark do not contact in lemlist?" body={<>No lemlist campaign will contact this person again.</>} confirmLabel="Mark do not contact" run={() => setContactDnc(contactId, true)} after={() => setDnc(true)} />
      )}
      {dnc && roles.isAdmin && (
        <ConfirmButton label="Clear" title="Clear do-not-contact?" body={<>Lemlist campaigns can contact this person again. Only do this if they didn&apos;t ask to be removed.</>} confirmLabel="Clear do-not-contact" danger run={() => setContactDnc(contactId, false)} after={() => setDnc(false)} />
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- lemwarm */

export function LemwarmRow({ mailboxId, email, settings, error, roles }: { mailboxId: string; email: string; settings: LemwarmSettings | null; error?: string; roles: Roles }) {
  const [open, setOpen] = useState(false);
  const [p, setP] = useState<Record<string, string>>({});
  const [flags, setFlags] = useState<{ plain?: boolean; variance?: boolean }>({});
  const { pending, error: err, go } = useAction();
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", padding: "10px 0", borderBottom: "1px solid var(--hair)", flexWrap: "wrap" }}>
      <span style={{ fontWeight: 600, fontSize: 13, flex: 1, minWidth: 180 }}>{email}</span>
      {settings ? (
        <>
          <Badge txt={settings.active ? "warming" : "paused"} c={settings.active ? "#3DD680" : "#E6B800"} />
          {settings.score != null && <span className="chip">score {settings.score}</span>}
          {settings.dailyLimit != null && <span className="chip">{settings.dailyLimit}/day</span>}
          {roles.canManage && (
            <>
              {settings.active ? (
                <ConfirmButton label="Pause" title={`Pause lemwarm on ${email}?`} body={<>Warmup stops; the mailbox&apos;s reputation can slip if it keeps sending campaigns.</>} confirmLabel="Pause lemwarm" run={() => setLemwarm(mailboxId, false)} />
              ) : (
                <ConfirmButton label="Start" title={`Start lemwarm on ${email}?`} body={<>Lemwarm starts sending and answering warmup emails from this mailbox.</>} confirmLabel="Start lemwarm" run={() => setLemwarm(mailboxId, true)} />
              )}
              <button type="button" className="pillbtn" onClick={() => (setP({}), setFlags({}), setOpen(true))}>Settings</button>
            </>
          )}
        </>
      ) : (
        <span style={{ fontSize: 12, color: "var(--t55)" }}>{error ?? "No lemwarm data"}</span>
      )}
      {open && (
        <Modal title="Lemwarm settings" sub={email} icon="gear" onClose={() => !pending && setOpen(false)}>
          <Err msg={err} />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const patch: LemwarmPatch = {};
              for (const k of ["warmEmailMax", "warmEmailRampup", "internalCommunicationPercent", "answerPercentage"] as const) if (p[k]?.trim()) patch[k] = Number(p[k]);
              if (flags.plain !== undefined) patch.warmUsePlaintext = flags.plain;
              if (flags.variance !== undefined) patch.warmDailyVarianceEnabled = flags.variance;
              go(() => saveLemwarm(mailboxId, patch), () => setOpen(false));
            }}
          >
            <Muted>Only the fields you fill in change.</Muted>
            <div className="fgrid" style={{ margin: "10px 0 14px" }}>
              {[
                ["warmEmailMax", "Warmup emails per day (1–40)", 1, 40],
                ["warmEmailRampup", "Daily ramp-up (1–40)", 1, 40],
                ["internalCommunicationPercent", "Internal emails %", 0, 100],
                ["answerPercentage", "Answered %", 0, 100],
              ].map(([k, label, min, max]) => (
                <div className="field" key={k as string}>
                  <label htmlFor={`lw-${k}`}>{label}</label>
                  <input id={`lw-${k}`} type="number" min={min as number} max={max as number} value={p[k as string] ?? ""} onChange={(e) => setP((x) => ({ ...x, [k as string]: e.target.value }))} />
                </div>
              ))}
              <label className="field" style={{ flexDirection: "row", gap: 8, alignItems: "center", fontSize: 12.5 }}>
                <input type="checkbox" checked={flags.plain ?? false} onChange={(e) => setFlags((f) => ({ ...f, plain: e.target.checked }))} /> Plain-text warmup emails
              </label>
              <label className="field" style={{ flexDirection: "row", gap: 8, alignItems: "center", fontSize: 12.5 }}>
                <input type="checkbox" checked={flags.variance ?? settings?.varianceEnabled ?? false} onChange={(e) => setFlags((f) => ({ ...f, variance: e.target.checked }))} /> Vary daily volume
              </label>
            </div>
            <button type="submit" className="pillbtn dark" disabled={pending}>{pending ? "Saving…" : "Save"}</button>
          </form>
        </Modal>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- alerts */

const METRIC_LABEL: Record<string, string> = { inboxRate: "Inbox rate", spamRate: "Spam rate", score: "Warmup score", deliveryRate: "Delivery rate", bounceRate: "Bounce rate" };

export function AlertsCard({ alerts, roles }: { alerts: Alert[]; roles: Roles }) {
  const [open, setOpen] = useState(false);
  const blank: NewAlert = { widget: "outreach", metric: "bounceRate", severity: "warning", scope: "mailbox", threshold: 3, comparisonOperator: "above", periodDays: 3, periodMode: "rolling", emails: [] };
  const [n, setN] = useState<NewAlert>(blank);
  const [emails, setEmails] = useState("");
  const { pending, error, go } = useAction();
  const set = <K extends keyof NewAlert>(k: K, v: NewAlert[K]) => setN((x) => ({ ...x, [k]: v }));
  return (
    <Card title="Deliverability alerts" right={roles.canManage ? <button type="button" className="pillbtn" onClick={() => (setN(blank), setEmails(""), setOpen(true))}>New alert</button> : undefined}>
      <Err msg={error} />
      {alerts.length === 0 && <Muted>No alerts yet.</Muted>}
      {alerts.map((al) => (
        <div key={al.id} style={{ display: "flex", gap: 8, alignItems: "center", padding: "8px 0", borderBottom: "1px solid var(--hair)", flexWrap: "wrap" }}>
          <Badge txt={al.severity} c={al.severity === "critical" ? "#EF4444" : "#E6B800"} />
          <span style={{ flex: 1, minWidth: 200, fontSize: 12.5 }}>
            {METRIC_LABEL[al.metric] ?? al.metric} {al.comparisonOperator} {al.threshold} over {al.periodDays} day{al.periodDays === 1 ? "" : "s"} ({al.periodMode}) · {al.scope}
            {al.emails.length ? ` · emails ${al.emails.join(", ")}` : ""}
            {al.lastTriggeredAt ? ` · last fired ${new Date(al.lastTriggeredAt).toLocaleDateString()}` : ""}
          </span>
          {roles.canManage && (
            <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => saveAlert(al.id, { enabled: !al.enabled }))}>{al.enabled ? "Turn off" : "Turn on"}</button>
          )}
          {roles.isAdmin && <ConfirmButton label="Delete" title="Delete this alert?" body={<>Lemlist stops checking this condition.</>} confirmLabel="Delete alert" danger run={() => removeAlert(al.id)} />}
        </div>
      ))}
      {open && (
        <Modal title="New deliverability alert" icon="alert" onClose={() => !pending && setOpen(false)} wide>
          <Err msg={error} />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              go(() => addAlert({ ...n, emails: emails.split(/[\s,;]+/).filter(Boolean) }), () => setOpen(false));
            }}
          >
            <div className="fgrid" style={{ marginBottom: 14 }}>
              <div className="field">
                <label htmlFor="al-w">Watch</label>
                <Select id="al-w" value={n.widget} onChange={(v) => setN((x) => ({ ...x, widget: v as NewAlert["widget"], metric: v === "warmup" ? "inboxRate" : "bounceRate", scope: v === "outreach" && x.scope === "global" ? "mailbox" : x.scope }))} options={[{ value: "outreach", label: "Campaign sending" }, { value: "warmup", label: "Warmup" }]} />
              </div>
              <div className="field">
                <label htmlFor="al-m">Metric</label>
                <Select id="al-m" value={n.metric} onChange={(v) => set("metric", v)} options={(n.widget === "warmup" ? ["inboxRate", "spamRate", "score"] : ["deliveryRate", "bounceRate"]).map((m) => ({ value: m, label: METRIC_LABEL[m] }))} />
              </div>
              <div className="field">
                <label htmlFor="al-op">When it is</label>
                <Select id="al-op" value={n.comparisonOperator} onChange={(v) => set("comparisonOperator", v as NewAlert["comparisonOperator"])} options={[{ value: "above", label: "above" }, { value: "below", label: "below" }, { value: "equal", label: "equal to" }]} />
              </div>
              <div className="field">
                <label htmlFor="al-t">Threshold</label>
                <input id="al-t" type="number" step="any" value={n.threshold} onChange={(e) => set("threshold", Number(e.target.value))} />
              </div>
              <div className="field">
                <label htmlFor="al-d">Over (days)</label>
                <input id="al-d" type="number" min={1} value={n.periodDays} onChange={(e) => set("periodDays", Math.max(1, Math.round(Number(e.target.value) || 1)))} />
              </div>
              <div className="field">
                <label htmlFor="al-pm">Counting</label>
                <Select id="al-pm" value={n.periodMode} onChange={(v) => set("periodMode", v as NewAlert["periodMode"])} options={[{ value: "rolling", label: "average over the period" }, { value: "consecutive", label: "every day of the period" }]} />
              </div>
              <div className="field">
                <label htmlFor="al-sc">Per</label>
                <Select id="al-sc" value={n.scope} onChange={(v) => set("scope", v as NewAlert["scope"])} options={[{ value: "mailbox", label: "mailbox" }, { value: "domain", label: "sending domain" }, ...(n.widget === "warmup" ? [{ value: "global", label: "whole team" }] : [])]} />
              </div>
              <div className="field">
                <label htmlFor="al-sev">Severity</label>
                <Select id="al-sev" value={n.severity} onChange={(v) => set("severity", v as NewAlert["severity"])} options={[{ value: "warning", label: "Warning" }, { value: "critical", label: "Critical" }]} />
              </div>
              <div className="field full">
                <label htmlFor="al-em">Also email (optional)</label>
                <input id="al-em" value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="ops@company.com, you@company.com" />
              </div>
            </div>
            <button type="submit" className="pillbtn dark" disabled={pending}>{pending ? "Creating…" : "Create alert"}</button>
          </form>
        </Modal>
      )}
    </Card>
  );
}

/* ---------------------------------------------------------------- sender pictures */

export function PicturesRow({ email, status, roles }: { email: string; status: PictureStatus; roles: Roles }) {
  const { pending, error, go } = useAction();
  const [note, setNote] = useState<string | null>(null);
  const c = status.counts;
  return (
    <div style={{ padding: "10px 0", borderBottom: "1px solid var(--hair)" }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ fontWeight: 600, fontSize: 13, flex: 1, minWidth: 180 }}>{email}</span>
        {!status.hasPicture && <Badge txt="no picture in lemlist" c="#E6B800" />}
        <span className="chip">{c.synced ?? 0}/{c.total ?? status.mailboxes.length} synced</span>
        {(c.failed ?? 0) > 0 && <Badge txt={`${c.failed} failed`} c="#EF4444" />}
        {roles.canEdit && status.hasPicture && (
          <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => syncPictures({ userId: status.userId }), (d) => setNote(d.enqueued ? `Pushing to ${d.enqueued} mailbox(es).` : "Already up to date."))}>
            Sync
          </button>
        )}
      </div>
      <Err msg={error} />
      {note && <Muted>{note}</Muted>}
      {status.mailboxes.some((m) => m.lastError) && <Muted>{status.mailboxes.filter((m) => m.lastError).map((m) => `${m.email}: ${m.lastError}`).join(" · ")}</Muted>}
    </div>
  );
}

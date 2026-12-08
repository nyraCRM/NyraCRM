"use client";
/* Small engine controls used outside the sequence page: new sequence, run now, mailbox admin,
   suppressions, and "Add to GTM sequence" from leads. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "../icons";
import { Badge } from "../primitives";
import { Card, ConfirmButton, Err, Modal, Muted, useAction } from "../lemlist/ui";
import { STATUS_COLOUR, type Roles } from "./SequenceEditor";
import { createSequence, runNow, updateMailbox, resumeMailbox, disconnectMailbox, addSuppression, removeSuppression, fetchSequencePicker, enrollInSequence } from "@/app/o/outreach/actions";
import type { EnrollOutcome } from "@/lib/outreach/engine";

export function NewSequenceButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const { pending, error, go } = useAction();
  return (
    <>
      <button type="button" className="pillbtn dark" onClick={() => setOpen(true)}><Icon name="plus" />New sequence</button>
      {open && (
        <Modal title="New sequence" icon="send" onClose={() => !pending && setOpen(false)}>
          <Err msg={error} />
          <div className="field full" style={{ marginBottom: 12 }}>
            <label htmlFor="ns-name">Name</label>
            <input id="ns-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Q4 founders — UK" />
          </div>
          <button type="button" className="pillbtn dark" disabled={pending || !name.trim()} onClick={() => go(() => createSequence(name), (id) => router.push(`/o/outreach/${id}`))}>
            {pending ? "Creating…" : "Create"}
          </button>
        </Modal>
      )}
    </>
  );
}

export function RunNowButton() {
  const [note, setNote] = useState<string | null>(null);
  return (
    <>
      {note && <span style={{ fontSize: 12, color: "var(--t55)" }}>{note}</span>}
      <ConfirmButton
        icon="bolt"
        label="Run now"
        title="Run the engine now?"
        body={<>Reads new replies, then sends every step that&apos;s due — the same as the scheduler does every few minutes.</>}
        confirmLabel="Run"
        run={async () => {
          const r = await runNow();
          if (r.ok) setNote(`${r.data.sent} sent · ${r.data.tasks} tasks · ${r.data.deferred} waiting · ${r.data.replies} new replies${r.data.failed ? ` · ${r.data.failed} failed` : ""}`);
          return r;
        }}
      />
    </>
  );
}

type Box = { id: string; userId: string; owner: string | null; provider: string; email: string; status: string; lastError: string | null; pausedReason: string | null; ramp: boolean; dailyLimit: number; minGapSeconds: number; signatureHtml: string | null; lastSyncAt: string | null; sent24h: number };

function MailboxRow({ b, canEdit }: { b: Box; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const [cap, setCap] = useState(b.dailyLimit);
  const [gap, setGap] = useState(b.minGapSeconds);
  const [sig, setSig] = useState(b.signatureHtml ?? "");
  const [ramp, setRamp] = useState(b.ramp);
  const { pending, error, go } = useAction();
  return (
    <tr>
      <td>
        {b.email}
        <div style={{ color: "var(--t55)" }}>{b.provider === "google" ? "Gmail" : "Microsoft 365"} · {b.owner ?? "—"}</div>
      </td>
      <td>
        <Badge txt={b.status} c={STATUS_COLOUR[b.status] ?? "#969696"} />
        {b.lastError && b.status !== "connected" && <div style={{ color: "var(--t55)", maxWidth: 260 }}>{b.lastError}</div>}
        {b.pausedReason && <div style={{ color: "#EF4444", maxWidth: 260 }}>Sending paused: {b.pausedReason}</div>}
      </td>
      <td>{b.sent24h} / {b.dailyLimit}{b.ramp && <div style={{ color: "var(--t55)" }}>ramping up</div>}</td>
      <td>{b.lastSyncAt ? new Date(b.lastSyncAt).toLocaleString() : "—"}</td>
      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
        {b.status !== "connected" && canEdit && <a className="pillbtn dark" href={`/api/mailboxes/${b.provider}`}>Reconnect</a>}
        {b.pausedReason && canEdit && <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => resumeMailbox(b.id))}>Resume sending</button>}
        {canEdit && <button type="button" className="pillbtn" onClick={() => setOpen(true)}><Icon name="edit" />Limits</button>}
        {canEdit && b.status !== "disconnected" && (
          <ConfirmButton label="Disconnect" title={`Disconnect ${b.email}?`} body={<>The stored token is deleted. Leads assigned to this mailbox wait until it&apos;s reconnected.</>} confirmLabel="Disconnect" danger run={() => disconnectMailbox(b.id)} />
        )}
        {open && (
          <Modal title={b.email} sub="Sending limits" icon="mail" onClose={() => !pending && setOpen(false)}>
            <Err msg={error} />
            <div className="fgrid" style={{ marginBottom: 12 }}>
              <div className="field">
                <label htmlFor={`cap-${b.id}`}>Emails per 24 hours</label>
                <input id={`cap-${b.id}`} type="number" min={1} max={2000} value={cap} onChange={(e) => setCap(Number(e.target.value))} />
              </div>
              <div className="field">
                <label htmlFor={`gap-${b.id}`}>Seconds between sends</label>
                <input id={`gap-${b.id}`} type="number" min={0} max={3600} value={gap} onChange={(e) => setGap(Number(e.target.value))} />
              </div>
            </div>
            <div className="field full" style={{ marginBottom: 12 }}>
              <label htmlFor={`sig-${b.id}`}>Signature (HTML, added under every email)</label>
              <textarea id={`sig-${b.id}`} rows={4} value={sig} onChange={(e) => setSig(e.target.value)} />
            </div>
            <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12.5, marginBottom: 12 }}>
              <input type="checkbox" checked={ramp} onChange={(e) => setRamp(e.target.checked)} />
              New cold inbox: ramp 5 → 10 → 20 a day over its first nine days, then this cap
            </label>
            <Muted>New mailboxes: start around 20–30 a day and raise it slowly over a few weeks.</Muted>
            <button type="button" className="pillbtn dark" disabled={pending} onClick={() => go(() => updateMailbox(b.id, { dailyLimit: cap, minGapSeconds: gap, signatureHtml: sig, ramp }), () => setOpen(false))}>
              {pending ? "Saving…" : "Save"}
            </button>
          </Modal>
        )}
      </td>
    </tr>
  );
}

export function MailboxesCard({ rows, me, roles, providers, notice }: { rows: Box[]; me: string; roles: Roles; providers: { google: boolean; microsoft: boolean }; notice: { error?: string; connected?: string } }) {
  return (
    <Card
      title="Connected accounts"
      right={
        roles.member && (
          <>
            {/* Full-page navigations: these routes redirect to Google/Microsoft consent. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a className={"pillbtn" + (providers.google ? " dark" : "")} href="/api/mailboxes/google" aria-disabled={!providers.google}><Icon name="mail" />Connect Gmail</a>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a className="pillbtn" href="/api/mailboxes/microsoft" aria-disabled={!providers.microsoft}><Icon name="mail" />Connect Microsoft 365</a>
          </>
        )
      }
      pad={false}
    >
      <div style={{ padding: "8px 18px 0" }}>
        <Err msg={notice.error ?? null} />
        {notice.connected && <Muted>Connected {notice.connected}.</Muted>}
        {(!providers.google || !providers.microsoft) && (
          <Muted>{[!providers.google && "Google", !providers.microsoft && "Microsoft"].filter(Boolean).join(" and ")} sign-in for mailboxes isn&apos;t set up yet — see docs/outreach-engine.md.</Muted>
        )}
      </div>
      {rows.length === 0 ? (
        <div style={{ padding: "4px 18px 14px" }}><Muted>No sending accounts connected.</Muted></div>
      ) : (
        <div className="tablewrap">
          <table style={{ fontSize: 12.5 }}>
            <thead><tr><th>Mailbox</th><th>Status</th><th>Sent (24h)</th><th>Last checked</th><th /></tr></thead>
            <tbody>{rows.map((b) => <MailboxRow key={b.id} b={b} canEdit={b.userId === me || roles.admin} />)}</tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

type Supp = { id: string; value: string; kind: string; reason: string; createdAt: string };
export function SuppressionsCard({ rows, roles }: { rows: Supp[]; roles: Roles }) {
  const [v, setV] = useState("");
  const { pending, error, go } = useAction();
  return (
    <Card title="Never contact" right={<span className="chip">{rows.length} shown</span>} pad={false}>
      <div style={{ padding: "8px 18px 10px" }}>
        <Err msg={error} />
        <Muted>Unsubscribes and bounces land here automatically. The engine never emails these addresses or domains.</Muted>
        {roles.member && (
          <div style={{ display: "flex", gap: 8 }}>
            <input value={v} onChange={(e) => setV(e.target.value)} placeholder="name@company.com or company.com" aria-label="Email or domain" style={{ flex: 1 }} />
            <button type="button" className="pillbtn dark" disabled={pending || !v.trim()} onClick={() => go(() => addSuppression(v), () => setV(""))}>Add</button>
          </div>
        )}
      </div>
      {rows.length > 0 && (
        <div className="tablewrap">
          <table style={{ fontSize: 12.5 }}>
            <thead><tr><th>Value</th><th>Why</th><th>Since</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td style={{ wordBreak: "break-all" }}>{r.value}</td>
                  <td>{r.reason}</td>
                  <td>{new Date(r.createdAt).toLocaleDateString()}</td>
                  <td style={{ textAlign: "right" }}>
                    {roles.admin && r.reason === "manual" && (
                      <ConfirmButton label="Remove" title={`Allow ${r.value} again?`} body={<>The engine can email them again.</>} confirmLabel="Remove" danger run={() => removeSuppression(r.id)} />
                    )}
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

/** "Add to GTM sequence" — the engine's counterpart of EnrollInSequenceModal (lemlist). */
export function EnrollInEngineModal({ leadIds, label = "Add to GTM sequence", className = "pillbtn", disabled }: { leadIds: string[]; label?: string; className?: string; disabled?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [list, setList] = useState<{ id: string; name: string; status: string }[]>([]);
  const [allowExternalCampaign, setAllowExternalCampaign] = useState(false);
  const [result, setResult] = useState<EnrollOutcome | null>(null);

  const openModal = () => {
    setError(null);
    setResult(null);
    setOpen(true);
    start(async () => {
      const r = await fetchSequencePicker();
      if (r.ok) setList(r.data);
      else setError(r.error);
    });
  };
  const pick = (id: string) =>
    start(async () => {
      setError(null);
      const r = await enrollInSequence(id, leadIds, allowExternalCampaign);
      if (!r.ok) return setError(r.error);
      setResult(r.data);
      router.refresh();
    });

  return (
    <>
      <button type="button" className={className} onClick={openModal} disabled={disabled || !leadIds.length}>
        <Icon name="send" />
        {label}
      </button>
      {open && (
        <Modal title="Add to GTM sequence" sub={`${leadIds.length} lead${leadIds.length === 1 ? "" : "s"} · sent by GTM Engine`} icon="send" onClose={() => !pending && setOpen(false)}>
          <Err msg={error} />
          {result ? (
            <>
              <p style={{ margin: "0 0 10px", fontSize: 13 }}>{result.enrolled} enrolled{result.skipped.length ? ` · ${result.skipped.length} skipped` : ""}</p>
              {result.skipped.length > 0 && (
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: "var(--t55)" }}>
                  {Object.entries(result.skipped.reduce<Record<string, number>>((a, s) => ((a[s.reason] = (a[s.reason] ?? 0) + 1), a), {})).map(([reason, n]) => (
                    <li key={reason}>{n} × {reason}</li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <>
              <label style={{ display: "flex", gap: 8, fontSize: 12.5, marginBottom: 10 }}>
                <input type="checkbox" checked={allowExternalCampaign} onChange={(e) => setAllowExternalCampaign(e.target.checked)} /> Include leads already in an external campaign
              </label>
              {pending && !list.length && <Muted>Loading sequences…</Muted>}
              <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 320, overflowY: "auto" }}>
                {list.map((s) => (
                  <button key={s.id} type="button" className="card link" style={{ padding: "10px 14px", textAlign: "left", display: "flex", alignItems: "center", gap: 10 }} disabled={pending} onClick={() => pick(s.id)}>
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{s.name}</span>
                    <span style={{ marginLeft: "auto" }}><Badge txt={s.status} c={STATUS_COLOUR[s.status] ?? "#969696"} /></span>
                  </button>
                ))}
                {!pending && !list.length && !error && <Muted>No sequences yet — create one under Sequences.</Muted>}
              </div>
            </>
          )}
        </Modal>
      )}
    </>
  );
}

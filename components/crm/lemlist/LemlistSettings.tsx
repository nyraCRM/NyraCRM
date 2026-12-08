"use client";
/* Admin → Integrations → Lemlist interactive parts (Phase 1 of docs/lemlist-parity.md): LinkedIn limits editor
   and the webhook manager. Server actions in app/admin/integrations/lemlist/actions.ts. */
import { useState } from "react";
import { Badge } from "../primitives";
import { Modal, Err, useAction, ConfirmButton, Card, Muted } from "./ui";
import { saveLinkedinLimits, subscribeAllEvents, removeWebhook } from "@/app/admin/integrations/lemlist/actions";
import type { LinkedinLimits, Hook } from "@/lib/lemlist/team";
import { LINKEDIN_LIMIT_KEYS, WEBHOOK_CAP } from "@/lib/lemlist/constants";

const LIMIT_LABEL: Record<string, string> = {
  inviteLimit: "Invites / day",
  sendLimit: "Messages / day",
  visitLimit: "Profile visits / day",
  followLimit: "Follows / day",
  inMailLimit: "InMails / day",
  networkCheckLimit: "Network checks / day",
  withdrawInvitationLimit: "Invite withdrawals / day",
  likeLastPostLimit: "Post likes / day",
  endorseLimit: "Endorsements / day",
  commentLastPostRetrieveLimit: "Post reads for comments / day",
  commentLastPostSendLimit: "Comments / day",
  inviteRampUp: "Invite ramp-up",
};

export function LinkedinLimitsButton({ userId, email, limits, canEdit }: { userId: string; email: string; limits: LinkedinLimits; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [warning, setWarning] = useState<string | null>(null);
  const { pending, error, go } = useAction();
  const begin = () => {
    setDraft(Object.fromEntries(LINKEDIN_LIMIT_KEYS.map((k) => [k, limits[k] !== undefined ? String(limits[k]) : ""])));
    setWarning(null);
    setOpen(true);
  };
  return (
    <>
      <button type="button" className="pillbtn" onClick={begin} disabled={!canEdit} title={canEdit ? undefined : "Needs the Manager role"}>
        LinkedIn limits
      </button>
      {open && (
        <Modal title="LinkedIn limits" sub={email} icon="linkedin" onClose={() => !pending && setOpen(false)} wide>
          <Err msg={error} />
          {warning && <Muted>Lemlist: {warning}</Muted>}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              // Only send what changed — lemlist treats this as a partial update.
              const changed: LinkedinLimits = {};
              for (const k of LINKEDIN_LIMIT_KEYS) {
                const v = draft[k]?.trim();
                if (v && Number(v) !== limits[k]) changed[k] = Number(v);
              }
              if (!Object.keys(changed).length) return setOpen(false);
              go(() => saveLinkedinLimits(userId, changed), (d) => (d.warning ? setWarning(d.warning) : setOpen(false)));
            }}
          >
            <div className="fgrid" style={{ marginBottom: 14 }}>
              {LINKEDIN_LIMIT_KEYS.map((k) => (
                <div className="field" key={k}>
                  <label htmlFor={`li-${k}`}>{LIMIT_LABEL[k]}</label>
                  <input id={`li-${k}`} type="number" min={1} step={1} value={draft[k] ?? ""} onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))} />
                </div>
              ))}
            </div>
            <button type="submit" className="pillbtn dark" disabled={pending}>{pending ? "Saving…" : "Save limits"}</button>
          </form>
        </Modal>
      )}
    </>
  );
}

export function WebhooksCard({ hooks, isAdmin, secretSet }: { hooks: Hook[]; isAdmin: boolean; secretSet: boolean }) {
  const { pending, error, go } = useAction();
  const [note, setNote] = useState<string | null>(null);
  const ours = hooks.find((h) => h.ours);
  return (
    <Card
      title="Webhooks"
      right={<span className="chip">{hooks.length} / {WEBHOOK_CAP} used</span>}
    >
      <Err msg={error} />
      {note && <Muted>{note}</Muted>}
      {ours ? (
        <Muted>
          This CRM receives every lemlist event at <code>{ours.url}</code>
          {ours.type ? <> — but only <b>{ours.type}</b> events. Delete it in lemlist and subscribe again here to get all of them.</> : "."}
          {ours.disabled && <> <b>Lemlist disabled it</b> after a delivery error ({ours.lastErrorStatus ?? ours.disabledReason}); events aren&apos;t arriving.</>}
        </Muted>
      ) : (
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", margin: "6px 0 10px" }}>
          <Muted>Lemlist isn&apos;t sending events to this CRM — replies, unsubscribes and activity only arrive through the daily sync.</Muted>
          <button
            type="button"
            className="pillbtn dark"
            disabled={!isAdmin || !secretSet || pending}
            title={!isAdmin ? "Needs the Admin role" : !secretSet ? "Set LEMLIST_WEBHOOK_SECRET first" : undefined}
            onClick={() => go(subscribeAllEvents, (d) => setNote(d.alreadyExisted ? "Already subscribed." : "Subscribed — lemlist now sends every event here."))}
          >
            {pending ? "Subscribing…" : "Subscribe to all events"}
          </button>
        </div>
      )}
      {hooks.length > 0 && (
        <div className="tablewrap">
          <table style={{ fontSize: 12.5 }}>
            <thead><tr><th>Target</th><th>Events</th><th>State</th><th /></tr></thead>
            <tbody>
              {hooks.map((h) => (
                <tr key={h.id}>
                  <td style={{ wordBreak: "break-all" }}>{h.url}{h.ours && <> <Badge txt="this CRM" c="#8B78F5" /></>}</td>
                  <td>{h.type ?? "all"}{h.campaignId ? ` · ${h.campaignId}` : ""}</td>
                  <td>{h.disabled ? <Badge txt={`disabled${h.lastErrorStatus ? ` (${h.lastErrorStatus})` : ""}`} c="#EF4444" /> : <Badge txt="active" c="#3DD680" />}</td>
                  <td style={{ textAlign: "right" }}>
                    {!h.ours && isAdmin && (
                      <ConfirmButton
                        label="Delete"
                        title="Delete this webhook?"
                        body={<>Lemlist stops sending events to <code>{h.url}</code>. Whatever system listens there won&apos;t get them any more.</>}
                        confirmLabel="Delete webhook"
                        danger
                        run={() => removeWebhook(h.id)}
                      />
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

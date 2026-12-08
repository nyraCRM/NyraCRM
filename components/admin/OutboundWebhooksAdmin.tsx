"use client";
/* Admin console → Webhooks → Outbound. The send-side counterpart to WebhookTokensAdmin in this
   same folder: subscriptions that POST record changes out to another system (a Notion CRM behind
   a Notion automation webhook, Make/Zapier/n8n). See lib/webhooks/outbound.ts for the payload and
   signature. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import {
  createOutboundWebhookAction,
  setOutboundWebhookActiveAction,
  deleteOutboundWebhookAction,
  testOutboundWebhookAction,
} from "@/app/admin/actions";

export type AdminOutboundWebhook = {
  id: string;
  name: string;
  targetUrl: string;
  events: string[];
  active: boolean;
  createdAt: Date | string;
  lastFiredAt: Date | string | null;
  lastStatus: number | null;
  lastError: string | null;
};

function fmt(d: Date | string | null): string {
  if (!d) return "—";
  return new Date(d).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function CreateForm({ eventNames, pending, onCancel, onSubmit }: { eventNames: string[]; pending: boolean; onCancel: () => void; onSubmit: (fd: FormData) => void }) {
  return (
    <form
      onSubmit={(e) => { e.preventDefault(); onSubmit(new FormData(e.currentTarget)); }}
      style={{ padding: 18, borderBottom: "1px solid var(--hair)", display: "grid", gap: 12 }}
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
        <div className="field">
          <label htmlFor="ow-name">Name</label>
          <input id="ow-name" name="name" placeholder="Notion CRM" required />
        </div>
        <div className="field">
          <label htmlFor="ow-url">Target URL</label>
          <input id="ow-url" name="targetUrl" type="url" placeholder="https://…" required />
          <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 3 }}>Must be https. Notion automation URL, Make/Zapier/n8n hook, or your own endpoint.</span>
        </div>
      </div>
      <fieldset style={{ border: "1px solid var(--hair)", borderRadius: "var(--r-md)", padding: "10px 12px" }}>
        <legend style={{ fontSize: 10.5, color: "var(--t55)", textTransform: "uppercase", letterSpacing: "0.05em", padding: "0 4px" }}>Events</legend>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 16px" }}>
          {eventNames.map((e) => (
            <label key={e} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
              <input type="checkbox" name="events" value={e} /> <code>{e}</code>
            </label>
          ))}
        </div>
        <div style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 6 }}>Tick none to receive every event.</div>
      </fieldset>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button type="button" className="pillbtn" onClick={onCancel} disabled={pending}>Cancel</button>
        <button type="submit" className="pillbtn dark" disabled={pending}>{pending ? "Adding…" : "Add webhook"}</button>
      </div>
    </form>
  );
}

export default function OutboundWebhooksAdmin({ hooks, eventNames }: { hooks: AdminOutboundWebhook[]; eventNames: string[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const msgTone = msg?.ok ? "var(--mint)" : "var(--red)";

  function run(fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) {
    start(async () => {
      const r = await fn();
      setMsg({ ok: r.ok, text: r.ok ? r.message ?? "Done." : r.error ?? "Failed." });
      if (r.ok) router.refresh();
    });
  }

  function create(fd: FormData) {
    start(async () => {
      const r = await createOutboundWebhookAction(fd);
      if (r.ok) {
        setSecret(r.secret);
        setAdding(false);
        setMsg(null);
        router.refresh();
      } else {
        setMsg({ ok: false, text: r.error });
      }
    });
  }

  return (
    <div className="card">
      <div className="card-h">
        <h3>Outbound</h3>
        <div className="r">
          <span className="chip">{hooks.length} endpoint{hooks.length === 1 ? "" : "s"}</span>
          <button className="pillbtn" disabled={pending || hooks.length === 0} onClick={() => run(testOutboundWebhookAction)}>Send test</button>
          <button className="pillbtn dark" onClick={() => { setSecret(null); setAdding((v) => !v); }}>
            <Icon name="plus" />
            New endpoint
          </button>
        </div>
      </div>

      <div style={{ padding: "12px 18px 4px", fontSize: 12, color: "var(--t55)" }}>
        Every lead, company, contact and opportunity change is POSTed as JSON
        (<code style={{ background: "var(--soft)", padding: "1px 5px", borderRadius: 4 }}>{"{ event, occurredAt, id, data }"}</code>) to each endpoint below,
        signed with an HMAC-SHA256 of the body in <code style={{ background: "var(--soft)", padding: "1px 5px", borderRadius: 4 }}>X-Gtm-Signature</code>.
        Deliveries aren&rsquo;t retried — a receiver that&rsquo;s down misses that change.
      </div>

      {secret && (
        <div style={{ margin: "12px 18px 0", padding: "12px 14px", background: "color-mix(in srgb, var(--mint) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--mint) 30%, transparent)", borderRadius: "var(--r-md)" }}>
          <div style={{ fontSize: 12.5, fontWeight: 650, marginBottom: 6 }}>Signing secret — use it to verify the signature header on your side.</div>
          <code style={{ display: "block", fontSize: 12, background: "var(--card)", border: "1px solid var(--border)", borderRadius: "var(--r-sm)", padding: "7px 10px", overflowX: "auto", whiteSpace: "nowrap" }}>{secret}</code>
        </div>
      )}

      {adding && <CreateForm eventNames={eventNames} pending={pending} onCancel={() => setAdding(false)} onSubmit={create} />}

      {msg && (
        <div role="status" aria-live="polite" style={{ margin: "12px 18px 0", fontSize: 12, color: msgTone, background: `color-mix(in srgb, ${msgTone} 10%, transparent)`, border: `1px solid color-mix(in srgb, ${msgTone} 30%, transparent)`, borderRadius: "var(--r-md)", padding: "8px 11px" }}>
          {msg.text}
        </div>
      )}

      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginTop: 8 }}>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--t55)", fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.05em" }}>
              <th style={{ padding: "10px 18px" }}>Name</th>
              <th style={{ padding: "10px 12px" }}>Target</th>
              <th style={{ padding: "10px 12px" }}>Events</th>
              <th style={{ padding: "10px 12px" }}>Last delivery</th>
              <th style={{ padding: "10px 12px" }}>Status</th>
              <th style={{ padding: "10px 18px" }} />
            </tr>
          </thead>
          <tbody>
            {hooks.length === 0 && (
              <tr><td colSpan={6} style={{ padding: "14px 18px", color: "var(--t40)", fontSize: 12 }}>No outbound endpoints yet.</td></tr>
            )}
            {hooks.map((h) => (
              <tr key={h.id} style={{ borderTop: "1px solid var(--hair)", opacity: h.active ? 1 : 0.55 }}>
                <td style={{ padding: "11px 18px", fontWeight: 600 }}>{h.name}</td>
                <td style={{ padding: "11px 12px", color: "var(--t55)", maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={h.targetUrl}>{h.targetUrl}</td>
                <td style={{ padding: "11px 12px", color: "var(--t55)", fontSize: 12 }}>{h.events.length ? h.events.join(", ") : "All"}</td>
                <td style={{ padding: "11px 12px", color: h.lastError ? "var(--red)" : "var(--t55)", fontSize: 12 }}>
                  {fmt(h.lastFiredAt)}{h.lastStatus ? ` · ${h.lastStatus}` : ""}{h.lastError ? ` · ${h.lastError}` : ""}
                </td>
                <td style={{ padding: "11px 12px", color: h.active ? "var(--mint)" : "var(--t40)", fontSize: 12, fontWeight: 600 }}>{h.active ? "Active" : "Paused"}</td>
                <td style={{ padding: "11px 18px", textAlign: "right", whiteSpace: "nowrap" }}>
                  <button className="tab" disabled={pending} onClick={() => run(() => setOutboundWebhookActiveAction(h.id, !h.active))}>{h.active ? "Pause" : "Resume"}</button>
                  <button
                    className="tab"
                    disabled={pending}
                    onClick={() => { if (window.confirm(`Delete "${h.name}"? It stops receiving changes immediately.`)) run(() => deleteOutboundWebhookAction(h.id)); }}
                  >
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

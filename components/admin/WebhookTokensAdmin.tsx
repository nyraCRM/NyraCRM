"use client";
/* Admin console → Webhooks. Issues/revokes tokens for the generic web-to-lead endpoint
   (app/api/webhooks/lead/route.ts) — see that file's header for the request shape any external
   tool needs to send. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { createWebhookTokenAction, revokeWebhookTokenAction, reactivateWebhookTokenAction, deleteWebhookTokenAction } from "@/app/admin/actions";

export type AdminWebhookToken = {
  id: string;
  name: string;
  sourceLabel: string;
  active: boolean;
  createdAt: Date | string;
  lastUsedAt: Date | string | null;
};

function fmt(d: Date | string | null): string {
  if (!d) return "—";
  return new Date(d).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function CreateForm({ pending, onCancel, onSubmit }: { pending: boolean; onCancel: () => void; onSubmit: (fd: FormData) => void }) {
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    onSubmit(new FormData(e.currentTarget));
  }
  return (
    <form onSubmit={submit} style={{ padding: 18, borderBottom: "1px solid var(--hair)", display: "grid", gap: 12 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
        <div className="field">
          <label htmlFor="wt-name">Name</label>
          <input id="wt-name" name="name" placeholder="Webflow contact form" required />
        </div>
        <div className="field">
          <label htmlFor="wt-source">Lead source label</label>
          <input id="wt-source" name="sourceLabel" placeholder="Website form" required />
          <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 3 }}>
            Used when the incoming payload doesn&rsquo;t specify its own source.
          </span>
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button type="button" className="pillbtn" onClick={onCancel} disabled={pending}>Cancel</button>
        <button type="submit" className="pillbtn dark" disabled={pending}>{pending ? "Creating…" : "Create token"}</button>
      </div>
    </form>
  );
}

export default function WebhookTokensAdmin({ tokens, endpoint }: { tokens: AdminWebhookToken[]; endpoint: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [justCreated, setJustCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const msgTone = msg?.ok ? "var(--mint)" : "var(--red)";

  function create(fd: FormData) {
    start(async () => {
      const r = await createWebhookTokenAction(fd);
      if (r.ok) {
        setJustCreated(r.token);
        setAdding(false);
        setMsg(null);
        router.refresh();
      } else {
        setMsg({ ok: false, text: r.error });
      }
    });
  }

  function run(fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) {
    start(async () => {
      const r = await fn();
      setMsg({ ok: r.ok, text: r.ok ? r.message ?? "Done." : r.error ?? "Failed." });
      if (r.ok) router.refresh();
    });
  }

  function copyToken() {
    if (!justCreated) return;
    navigator.clipboard?.writeText(justCreated).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => {
      setMsg({ ok: false, text: "Couldn't copy to clipboard — copy the token manually." });
    });
  }

  return (
    <div className="card">
      <div className="card-h">
        <h3>Webhooks</h3>
        <div className="r">
          <span className="chip">{tokens.length} token{tokens.length === 1 ? "" : "s"}</span>
          <button className="pillbtn dark" onClick={() => { setJustCreated(null); setAdding((v) => !v); }}>
            <Icon name="plus" />
            New token
          </button>
        </div>
      </div>

      <div style={{ padding: "12px 18px 4px", fontSize: 12, color: "var(--t55)" }}>
        Any external tool (a Webflow/Typeform form, Zapier, a bespoke script) can POST a lead to{" "}
        <code style={{ background: "var(--soft)", padding: "1px 5px", borderRadius: 4 }}>{endpoint}</code> with a token
        below in <code style={{ background: "var(--soft)", padding: "1px 5px", borderRadius: 4 }}>Authorization: Bearer …</code> —
        field names are matched the same way CSV import guesses columns, so most senders need no configuration.
      </div>

      {justCreated && (
        <div style={{ margin: "12px 18px 0", padding: "12px 14px", background: "color-mix(in srgb, var(--mint) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--mint) 30%, transparent)", borderRadius: "var(--r-md)" }}>
          <div style={{ fontSize: 12.5, fontWeight: 650, marginBottom: 6 }}>Token created — copy it now, it won&rsquo;t be shown again.</div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <code style={{ flex: 1, fontSize: 12, background: "var(--card)", border: "1px solid var(--border)", borderRadius: "var(--r-sm)", padding: "7px 10px", overflowX: "auto", whiteSpace: "nowrap" }}>
              {revealed ? justCreated : `${"•".repeat(8)}${justCreated.slice(-4)}`}
            </code>
            <button type="button" className="pillbtn" onClick={() => setRevealed((v) => !v)}>{revealed ? "Hide" : "Show"}</button>
            <button type="button" className="pillbtn" onClick={copyToken}>{copied ? "Copied!" : "Copy"}</button>
            <span
              role="status"
              aria-live="polite"
              style={{ position: "absolute", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden", clip: "rect(0,0,0,0)", whiteSpace: "nowrap", border: 0 }}
            >
              {copied ? "Copied to clipboard" : ""}
            </span>
          </div>
        </div>
      )}

      {adding && <CreateForm pending={pending} onCancel={() => setAdding(false)} onSubmit={create} />}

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
              <th style={{ padding: "10px 12px" }}>Source label</th>
              <th style={{ padding: "10px 12px" }}>Created</th>
              <th style={{ padding: "10px 12px" }}>Last used</th>
              <th style={{ padding: "10px 12px" }}>Status</th>
              <th style={{ padding: "10px 18px" }} />
            </tr>
          </thead>
          <tbody>
            {tokens.length === 0 && (
              <tr><td colSpan={6} style={{ padding: "14px 18px", color: "var(--t40)", fontSize: 12 }}>No webhook tokens yet.</td></tr>
            )}
            {tokens.map((t) => (
              <tr key={t.id} style={{ borderTop: "1px solid var(--hair)", opacity: t.active ? 1 : 0.55 }}>
                <td style={{ padding: "11px 18px", fontWeight: 600 }}>{t.name}</td>
                <td style={{ padding: "11px 12px", color: "var(--t55)" }}>{t.sourceLabel}</td>
                <td style={{ padding: "11px 12px", color: "var(--t55)" }}>{fmt(t.createdAt)}</td>
                <td style={{ padding: "11px 12px", color: "var(--t55)" }}>{fmt(t.lastUsedAt)}</td>
                <td style={{ padding: "11px 12px", color: t.active ? "var(--mint)" : "var(--t40)", fontSize: 12, fontWeight: 600 }}>
                  {t.active ? "Active" : "Revoked"}
                </td>
                <td style={{ padding: "11px 18px", textAlign: "right", whiteSpace: "nowrap" }}>
                  {t.active ? (
                    <button
                      className="tab"
                      disabled={pending}
                      onClick={() => {
                        if (window.confirm(`Revoke token "${t.name}"? Anything still sending with it will start failing immediately.`)) run(() => revokeWebhookTokenAction(t.id));
                      }}
                    >
                      Revoke
                    </button>
                  ) : (
                    <button className="tab" disabled={pending} onClick={() => run(() => reactivateWebhookTokenAction(t.id))}>Reactivate</button>
                  )}
                  <button
                    className="tab"
                    disabled={pending}
                    onClick={() => {
                      if (window.confirm(`Delete token "${t.name}"? Anything still sending with it will start failing immediately.`)) run(() => deleteWebhookTokenAction(t.id));
                    }}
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

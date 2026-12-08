"use client";
/* Admin console → Agents. Issues/revokes API keys for the remote MCP endpoint
   (app/api/mcp/route.ts) — see docs/mcp-server.md for how each agent platform connects. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { createMcpKeyAction, revokeMcpKeyAction, reactivateMcpKeyAction, deleteMcpKeyAction } from "@/app/admin/actions";

export type AdminMcpKey = {
  id: string;
  name: string;
  scope: string;
  active: boolean;
  userEmail: string | null;
  createdAt: Date | string;
  lastUsedAt: Date | string | null;
};

const code = { background: "var(--soft)", padding: "1px 5px", borderRadius: 4 } as const;

function fmt(d: Date | string | null): string {
  if (!d) return "—";
  return new Date(d).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export default function McpKeysAdmin({
  keys,
  people,
  endpoint,
}: {
  keys: AdminMcpKey[];
  people: { email: string; name: string }[];
  endpoint: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [justCreated, setJustCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState<"key" | "url" | null>(null);
  const [revealed, setRevealed] = useState(false);
  const msgTone = msg?.ok ? "var(--mint)" : "var(--red)";
  const url = typeof window === "undefined" ? endpoint : window.location.origin + endpoint;

  function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    start(async () => {
      const r = await createMcpKeyAction(fd);
      if (r.ok) {
        setJustCreated(r.token);
        setRevealed(false);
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

  function copy(text: string, what: "key" | "url") {
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
    }).catch(() => setMsg({ ok: false, text: "Couldn't copy to clipboard — copy it manually." }));
  }

  return (
    <div className="card">
      <div className="card-h">
        <h3>Agent keys</h3>
        <div className="r">
          <span className="chip">{keys.length} key{keys.length === 1 ? "" : "s"}</span>
          <button className="pillbtn dark" onClick={() => { setJustCreated(null); setAdding((v) => !v); }}>
            <Icon name="plus" />
            New key
          </button>
        </div>
      </div>

      <div style={{ padding: "12px 18px 4px", fontSize: 12, color: "var(--t55)", display: "grid", gap: 6 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          Server URL <code style={code}>{url}</code>
          <button type="button" className="pillbtn" onClick={() => copy(url, "url")}>{copied === "url" ? "Copied!" : "Copy"}</button>
        </div>
        <div>
          Send the key as <code style={code}>Authorization: Bearer gtm_…</code> (in Notion: Settings → Connections → Add Custom
          MCP, auth type Bearer) or as <code style={code}>X-API-Key</code>. A <b>read</b> key exposes only the lookup tools; a{" "}
          <b>write</b> key adds the tools that create, move, reassign and delete leads and rules. Full reference:{" "}
          <a href="/o/docs#mcp-tools">MCP &amp; API docs</a>.
        </div>
      </div>

      {justCreated && (
        <div style={{ margin: "12px 18px 0", padding: "12px 14px", background: "color-mix(in srgb, var(--mint) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--mint) 30%, transparent)", borderRadius: "var(--r-md)" }}>
          <div style={{ fontSize: 12.5, fontWeight: 650, marginBottom: 6 }}>Key created — copy it now, it won&rsquo;t be shown again.</div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <code style={{ flex: 1, fontSize: 12, background: "var(--card)", border: "1px solid var(--border)", borderRadius: "var(--r-sm)", padding: "7px 10px", overflowX: "auto", whiteSpace: "nowrap" }}>
              {revealed ? justCreated : `${"•".repeat(8)}${justCreated.slice(-4)}`}
            </code>
            <button type="button" className="pillbtn" onClick={() => setRevealed((v) => !v)}>{revealed ? "Hide" : "Show"}</button>
            <button type="button" className="pillbtn" onClick={() => copy(justCreated, "key")}>{copied === "key" ? "Copied!" : "Copy"}</button>
          </div>
        </div>
      )}

      {adding && (
        <form onSubmit={create} style={{ padding: 18, borderBottom: "1px solid var(--hair)", display: "grid", gap: 12 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
            <div className="field">
              <label htmlFor="mk-name">Name</label>
              <input id="mk-name" name="name" placeholder="Notion Agent" required />
            </div>
            <div className="field">
              <label htmlFor="mk-user">Acts as</label>
              <select id="mk-user" name="userEmail" required defaultValue="">
                <option value="" disabled>Choose a user</option>
                {people.map((p) => <option key={p.email} value={p.email}>{p.name} · {p.email}</option>)}
              </select>
              <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 3 }}>Every change the agent makes is attributed to this user.</span>
            </div>
            <div className="field">
              <label htmlFor="mk-scope">Scope</label>
              <select id="mk-scope" name="scope" defaultValue="read">
                <option value="read">Read — look things up only</option>
                <option value="write">Write — can create, move and delete</option>
              </select>
            </div>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button type="button" className="pillbtn" onClick={() => setAdding(false)} disabled={pending}>Cancel</button>
            <button type="submit" className="pillbtn dark" disabled={pending}>{pending ? "Creating…" : "Create key"}</button>
          </div>
        </form>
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
              <th style={{ padding: "10px 18px" }}>Name</th>
              <th style={{ padding: "10px 12px" }}>Acts as</th>
              <th style={{ padding: "10px 12px" }}>Scope</th>
              <th style={{ padding: "10px 12px" }}>Created</th>
              <th style={{ padding: "10px 12px" }}>Last used</th>
              <th style={{ padding: "10px 12px" }}>Status</th>
              <th style={{ padding: "10px 18px" }} />
            </tr>
          </thead>
          <tbody>
            {keys.length === 0 && (
              <tr><td colSpan={7} style={{ padding: "14px 18px", color: "var(--t40)", fontSize: 12 }}>No agent keys yet.</td></tr>
            )}
            {keys.map((k) => (
              <tr key={k.id} style={{ borderTop: "1px solid var(--hair)", opacity: k.active ? 1 : 0.55 }}>
                <td style={{ padding: "11px 18px", fontWeight: 600 }}>{k.name}</td>
                <td style={{ padding: "11px 12px", color: "var(--t55)" }}>{k.userEmail ?? "—"}</td>
                <td style={{ padding: "11px 12px", color: k.scope === "write" ? "var(--pdeep)" : "var(--t55)", fontWeight: 600 }}>{k.scope === "write" ? "Write" : "Read"}</td>
                <td style={{ padding: "11px 12px", color: "var(--t55)" }}>{fmt(k.createdAt)}</td>
                <td style={{ padding: "11px 12px", color: "var(--t55)" }}>{fmt(k.lastUsedAt)}</td>
                <td style={{ padding: "11px 12px", color: k.active ? "var(--green)" : "var(--t40)", fontSize: 12, fontWeight: 600 }}>
                  {k.active ? "Active" : "Revoked"}
                </td>
                <td style={{ padding: "11px 18px", textAlign: "right", whiteSpace: "nowrap" }}>
                  {k.active ? (
                    <button
                      className="tab"
                      disabled={pending}
                      onClick={() => {
                        if (window.confirm(`Revoke key "${k.name}"? The agent using it will stop working immediately.`)) run(() => revokeMcpKeyAction(k.id));
                      }}
                    >
                      Revoke
                    </button>
                  ) : (
                    <button className="tab" disabled={pending} onClick={() => run(() => reactivateMcpKeyAction(k.id))}>Reactivate</button>
                  )}
                  <button
                    className="tab"
                    disabled={pending}
                    onClick={() => {
                      if (window.confirm(`Delete key "${k.name}"? This can't be undone.`)) run(() => deleteMcpKeyAction(k.id));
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

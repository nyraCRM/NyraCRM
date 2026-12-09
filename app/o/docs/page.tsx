import type { ReactNode } from "react";
import { headers } from "next/headers";
import { Icon } from "@/components/crm/icons";
import { Hero, Badge, Chip, Sep } from "@/components/crm/primitives";
import { mcpToolCatalog } from "@/lib/mcp/catalog";
import { FILTER_OPS } from "@/lib/mcp/tools";
import { CRM_FIELDS } from "@/lib/leads/field-mapping";
import { EVENT_NAMES } from "@/lib/webhooks/outbound";

/* Developer docs — the MCP server and the HTTP API (inbound webhooks, outbound webhooks).
   The MCP tool reference, the web-to-lead field list and the outbound event list are all read from
   the code that serves them (lib/mcp/catalog.ts, CRM_FIELDS, EVENT_NAMES), so they can't go stale.
   The prose around them is hand-written — update it when an endpoint's auth or shape changes. */

export const metadata = { title: "Docs · MCP & API — Nyra" };
export const dynamic = "force-dynamic";

const pre = {
  margin: "10px 0 0",
  padding: "12px 14px",
  background: "var(--soft)",
  border: "1px solid var(--border)",
  borderRadius: "var(--r-md)",
  fontFamily: "var(--mono)",
  fontSize: 11.5,
  lineHeight: 1.6,
  overflowX: "auto",
  whiteSpace: "pre",
} as const;
const code = { fontFamily: "var(--mono)", fontSize: "0.92em", background: "var(--soft)", padding: "1px 5px", borderRadius: 4 } as const;
const body = { padding: "14px 18px 18px", fontSize: 13, lineHeight: 1.6 } as const;
const h4 = { margin: "18px 0 4px", fontSize: 13, fontWeight: 600 } as const;
const kindColor = { read: "#3DD680", write: "#1A8AF6", destructive: "#F28B68" } as const;

const C = ({ children }: { children: ReactNode }) => <code style={code}>{children}</code>;

function Section({ id, title, chip, children }: { id: string; title: string; chip?: string; children: ReactNode }) {
  return (
    <>
      <div style={{ height: 16 }} />
      <div className="card" id={id} style={{ scrollMarginTop: 16 }}>
        <div className="card-h">
          <h3>{title}</h3>
          {chip && <div className="r"><Chip>{chip}</Chip></div>}
        </div>
        <div style={body}>{children}</div>
      </div>
    </>
  );
}

function Endpoint({ method, path, auth, children }: { method: string; path: string; auth: ReactNode; children: ReactNode }) {
  return (
    <div style={{ borderTop: "1px solid var(--hair)", paddingTop: 14, marginTop: 14 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <Badge txt={method} c="#8B78F5" />
        <C>{path}</C>
      </div>
      <div style={{ marginTop: 6, color: "var(--t55)", fontSize: 12 }}>Auth: {auth}</div>
      <div style={{ marginTop: 6 }}>{children}</div>
    </div>
  );
}

export default async function DocsPage() {
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host") ?? "your-host"}`;
  const tools = mcpToolCatalog();
  const mcpUrl = `${origin}/api/mcp`;

  const nav = [
    ["overview", "Overview"],
    ["google-sign-in", "Google sign-in"],
    ["mcp", "MCP server"],
    ["mcp-tools", "MCP tool reference"],
    ["lead-webhook", "Web-to-lead API"],
    ["vendor-webhooks", "Vendor webhooks"],
    ["outbound", "Outbound webhooks"],
    ["errors", "Errors & retries"],
  ];

  return (
    <>
      <Hero
        eyebrow={<>Docs <Sep /> MCP &amp; API</>}
        lead="Every door in,"
        res="documented."
        stats={<>How agents and other systems read and write this CRM. Tool and field lists below are generated from the running code, so they match this deployment.</>}
      />

      <div style={{ height: 16 }} />
      <div className="card">
        <div style={{ padding: "12px 18px", display: "flex", gap: 8, flexWrap: "wrap" }}>
          {nav.map(([id, label]) => (
            <a key={id} href={`#${id}`} className="pillbtn">{label}</a>
          ))}
        </div>
      </div>

      <Section id="overview" title="Overview">
        <p style={{ margin: 0 }}>There are three ways to integrate:</p>
        <ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>
          <li><b>MCP server</b> (<C>/api/mcp</C>) — for AI agents such as Claude, Codex, Cursor or Notion Agent. Search, create, update and move leads, read call activity, and manage automation rules.</li>
          <li><b>Inbound webhooks</b> (<C>/api/webhooks/*</C>) — for other systems to push leads and activity in.</li>
          <li><b>Outbound webhooks</b> — this CRM POSTs every lead, account, contact and opportunity change to a URL you choose.</li>
        </ul>
        <div style={h4}>Credentials</div>
        <div className="tablewrap">
        <table style={{ fontSize: 12.5 }}>
          <thead><tr><th>Credential</th><th>Prefix</th><th>Issued in</th><th>Used by</th></tr></thead>
          <tbody>
            <tr><td>MCP API key</td><td><C>gtm_</C></td><td><a href="/admin/agents">Admin → Agents</a></td><td>/api/mcp</td></tr>
            <tr><td>Web-to-lead token</td><td><C>whl_</C></td><td><a href="/admin/integrations/webhooks">Admin → Integrations → Webhooks → Inbound</a></td><td>/api/webhooks/lead</td></tr>
            <tr><td>Outbound signing secret</td><td><C>whsec_</C></td><td><a href="/admin/integrations/webhooks">Admin → Integrations → Webhooks → Outbound</a></td><td>Your receiver, to verify deliveries</td></tr>
            <tr><td>Vendor secrets</td><td>—</td><td>Vercel environment variables</td><td>Lemlist, Gojiberry, Traxio, dialer webhooks</td></tr>
          </tbody>
        </table>
        </div>
        <div className="note"><Icon name="sparkles" /><span>Keys are shown once when created. Treat them like passwords: anyone holding a write key can change records as the user it belongs to.</span></div>
      </Section>

      <Section id="google-sign-in" title="Google sign-in and approval">
        <p>Google sign-in uses <C>openid email profile</C> and is limited to users already invited to this workspace. It does not create accounts automatically.</p>
        <ol style={{ paddingLeft: 18 }}>
          <li>In Google Cloud, create a project and configure the OAuth consent screen. Choose Internal for your Workspace organization or External for users outside it.</li>
          <li>Create a Web application OAuth client and register <C>{origin}/api/auth/google/callback</C> as an authorized redirect URI. Set <C>GOOGLE_CLIENT_ID</C> and <C>GOOGLE_CLIENT_SECRET</C> on the deployment; optionally set <C>GOOGLE_ALLOWED_DOMAIN</C> to restrict Workspace accounts.</li>
          <li>For testing, add test users where required and invite their email addresses in Nyra. Test the full sign-in flow. Internal apps do not require Google verification; basic identity scopes have different testing rules from Gmail scopes.</li>
          <li>For an external production app, complete the consent screen branding, verify your authorized domains, and provide your homepage, privacy policy, and support contact. Publish the app and submit branding for Google verification when you want its name or logo shown. Respond to Google&apos;s review requests.</li>
          <li>Gmail sending and reading require separate permissions and may require sensitive or restricted scope verification, a demonstration video, and a security assessment if restricted data is stored or transmitted through servers. Register <C>{origin}/api/mailboxes/google/callback</C> and enable the Gmail API for that integration.</li>
        </ol>
        <p>Review Google&apos;s <a href="https://developers.google.com/identity/protocols/oauth2/production-readiness/overview">app state and verification guide</a> and <a href="https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification">restricted scope requirements</a> before submitting.</p>
      </Section>

      <Section id="mcp" title="MCP server" chip="Streamable HTTP">
        <p style={{ margin: 0 }}>
          Server URL <C>{mcpUrl}</C>. Send the key as <C>Authorization: Bearer gtm_…</C> or <C>X-API-Key: gtm_…</C>. The server is
          stateless and returns plain JSON (no SSE stream), so it works with any client that supports remote HTTP MCP servers.
        </p>
        <p>Use <C>list_crm_objects</C>, <C>describe_crm_object</C>, and <C>list_crm_records</C> to discover and read business objects and their role-visible fields. Admins can configure access under Admin → Agents → Manage MCP access.</p>
        <div style={h4}>Scopes</div>
        <p style={{ margin: 0 }}>
          A key belongs to one user and has one scope. Every write is recorded as that user. A <b>read</b> key only gets the read tools; the write tools are
          never registered for it, so an agent can&apos;t reach them even if it is allowed to run tools without approval. A <b>write</b> key can request mutations allowed by its assigned user’s role and record permissions.
          Custom fields restricted to a role (Admin → Fields) are hidden from, and can&apos;t be filtered on by, a key whose user is below that role.
        </p>
        <div style={h4}>Claude Code</div>
        <pre style={pre}>{`claude mcp add --transport http gtm-engine ${mcpUrl} \\
  --header "Authorization: Bearer gtm_YOUR_KEY"`}</pre>
        <div style={h4}>Claude Desktop, Cursor and other JSON-configured clients</div>
        <pre style={pre}>{JSON.stringify({ mcpServers: { "gtm-engine": { type: "http", url: mcpUrl, headers: { Authorization: "Bearer gtm_YOUR_KEY" } } } }, null, 2)}</pre>
        <div style={h4}>Notion Agent</div>
        <p style={{ margin: 0 }}>Settings → Connections → Add custom MCP. Paste the server URL and choose Bearer auth with the key.</p>
        <div style={h4}>Local (stdio) for development</div>
        <pre style={pre}>{`MCP_ACTOR_EMAIL=you@company.com npm run mcp`}</pre>
        <p style={{ margin: "8px 0 0", color: "var(--t55)", fontSize: 12 }}>
          Reads <C>DATABASE_URL</C> from <C>.env.local</C>. Without <C>MCP_ACTOR_EMAIL</C>, writes aren&apos;t linked to any user, and leads created that way can&apos;t be edited inline in the app.
        </p>
        <div style={h4}>Searching leads</div>
        <p style={{ margin: 0 }}>
          <C>find_leads</C> returns every lead field: built-in fields, status, source and owner names, and all custom fields. Call <C>list_lead_fields</C> to see
          the field names, including fields an admin adds later. <C>filters</C> is a list of <C>{"{ field, op, value }"}</C> conditions, and a lead must match all of them.
          Operators: {FILTER_OPS.map((o, i) => <span key={o}>{i ? ", " : ""}<C>{o}</C></span>)}. Text matching ignores case, and <C>gt</C>/<C>lt</C> compare as numbers when the value is a number.
        </p>
        <pre style={pre}>{JSON.stringify(
          {
            source: "Traxio",
            filters: [
              { field: "icpScore", op: "gte", value: 70 },
              { field: "organisation", op: "contains", value: "bank" },
              { field: "outreachStatus", op: "is_empty" },
            ],
            limit: 100,
          },
          null,
          2
        )}</pre>
      </Section>

      <Section id="mcp-tools" title="MCP tool reference" chip={`${tools.length} tools`}>
        {tools.map((t) => (
          <div key={t.name} style={{ borderTop: "1px solid var(--hair)", paddingTop: 14, marginTop: 14 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <C>{t.name}</C>
              <Badge txt={t.kind} c={kindColor[t.kind]} />
              <Chip>{t.readKey ? "read + write keys" : "write keys only"}</Chip>
            </div>
            <div style={{ marginTop: 6 }}>{t.description}</div>
            {t.params.length > 0 && (
              <div className="tablewrap" style={{ marginTop: 8 }}>
                <table style={{ fontSize: 12 }}>
                  <thead><tr><th>Parameter</th><th>Type</th><th>Required</th><th>Description</th></tr></thead>
                  <tbody>
                    {t.params.map((p) => (
                      <tr key={p.name}>
                        <td><C>{p.name}</C></td>
                        <td style={{ fontFamily: "var(--mono)", fontSize: 11 }}>{p.type}</td>
                        <td>{p.required ? "yes" : p.default !== undefined ? <>no, default <C>{JSON.stringify(p.default)}</C></> : "no"}</td>
                        <td style={{ color: "var(--t55)" }}>{p.description ?? ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ))}
      </Section>

      <Section id="lead-webhook" title="Web-to-lead API" chip="POST one lead">
        <p style={{ margin: 0 }}>
          A general endpoint any form, Zapier zap or script can POST a lead to. No setup is needed on the sender&apos;s side: field names are matched against
          common spellings, ignoring case (the same matching CSV import uses).
        </p>
        <Endpoint method="POST" path="/api/webhooks/lead" auth={<><C>Authorization: Bearer whl_…</C> or <C>?token=whl_…</C></>}>
          <pre style={pre}>{`curl -X POST ${origin}/api/webhooks/lead \\
  -H "Authorization: Bearer whl_YOUR_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"first_name":"Ada","last_name":"Lovelace","email":"ada@example.com","company":"Analytical Engines"}'`}</pre>
          <ul style={{ margin: "10px 0 0", paddingLeft: 18 }}>
            <li>One JSON object per request. Keys that don&apos;t match a field are dropped and listed in <C>ignored</C>.</li>
            <li>Source: a <C>source</C>/<C>channel</C>/<C>campaign</C> key in the payload is used if present. Otherwise the token&apos;s configured source is used.</li>
            <li>Add <C>?dryRun=1</C> to see how the fields were matched without creating a lead.</li>
            <li>If the email matches an existing lead or contact, nothing is created and the response reports it as <C>skipped</C>. Retrying is safe.</li>
            <li>Missing required fields return <C>422</C> with <C>fields</C> and <C>ignored</C>, so you can see what was matched.</li>
          </ul>
        </Endpoint>
        <Endpoint method="GET" path="/api/webhooks/lead" auth="none">
          Health check. Also returns the accepted field names below as JSON.
        </Endpoint>
        <div style={h4}>Accepted fields</div>
        <div className="tablewrap">
          <table style={{ fontSize: 12 }}>
            <thead><tr><th>CRM field</th><th>Required</th><th>Payload keys accepted</th></tr></thead>
            <tbody>
              {CRM_FIELDS.map((f) => (
                <tr key={f.key}>
                  <td>{f.label}</td>
                  <td>{f.required ? "yes" : "no"}</td>
                  <td style={{ fontFamily: "var(--mono)", fontSize: 11, color: "var(--t55)" }}>{f.synonyms.join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="vendor-webhooks" title="Vendor webhooks" chip="inbound">
        <p style={{ margin: 0 }}>Endpoints built for specific tools. Each one has a <C>GET</C> health check that doesn&apos;t accept events.</p>
        <Endpoint method="POST" path="/api/webhooks/traxio" auth={<><C>X-Traxio-Signature: sha256=&lt;hex&gt;</C>, an HMAC-SHA256 of the raw body using <C>TRAXIO_WEBHOOK_SECRET</C></>}>
          LinkedIn outreach events. The prospect is matched by LinkedIn URL. An unknown prospect becomes a new lead with source <b>Traxio</b>. The message
          goes on the lead&apos;s timeline, and a reply moves an Open lead to Working and creates a same-day follow-up task. If Traxio sends the same event <C>id</C> again, it is ignored.
        </Endpoint>
        <Endpoint method="POST" path="/api/webhooks/lemlist" auth={<><C>?token=</C> or <C>X-Webhook-Token</C> matching <C>LEMLIST_WEBHOOK_SECRET</C></>}>
          Lemlist campaign activity: sends, replies, bounces, unsubscribes and so on. Accepts one activity or an array. The first message sent to a lead on
          any channel creates or matches the lead and adds it to the owner&apos;s call queue. Each activity is logged once, by its activity id.
        </Endpoint>
        <Endpoint method="POST" path="/api/webhooks/gojiberry?event=lead_created | lead_reply" auth={<><C>?token=</C> or <C>X-Webhook-Token</C> matching <C>GOJIBERRY_WEBHOOK_SECRET</C> (lead_created) or <C>GOJIBERRY_WEBHOOK_SECRET_REPLY</C> (lead_reply)</>}>
          Register one URL for each Gojiberry trigger. Each payload is logged once (matched by its content), so retries are ignored.
        </Endpoint>
        <Endpoint method="POST" path="/api/webhooks/dialer" auth={<><C>?token=</C> or <C>X-Webhook-Token</C> matching <C>DIALER_WEBHOOK_SECRET</C></>}>
          S9N Power Dialer. Send a single call-outcome object, matched by its Twilio CallSid so each call is logged once. Or send <C>{"{ contacts: [...] }"}</C> to create
          or match leads before they&apos;re called.
        </Endpoint>
      </Section>

      <Section id="outbound" title="Outbound webhooks" chip={`${EVENT_NAMES.length} events`}>
        <p style={{ margin: 0 }}>
          Set these up in <a href="/admin/integrations/webhooks">Admin → Integrations → Webhooks → Outbound</a>. Every create or edit, whether it comes from the app, an import,
          a webhook or an MCP tool, is POSTed to each active subscription. A subscription with no events ticked receives all of them.
        </p>
        <div style={h4}>Events</div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{EVENT_NAMES.map((e) => <C key={e}>{e}</C>)}</div>
        <div style={h4}>Request</div>
        <pre style={pre}>{`POST <your URL>
Content-Type: application/json
X-Gtm-Event: lead.updated
X-Gtm-Signature: <hex HMAC-SHA256 of the raw body, keyed with your whsec_ secret>

{ "event": "lead.updated", "occurredAt": "2026-10-24T09:00:00.000Z", "id": "<record id>",
  "data": { ...the full record; leads also include status and source names, opportunities the stage name } }`}</pre>
        <div style={h4}>Verifying the signature (Node)</div>
        <pre style={pre}>{`import { createHmac, timingSafeEqual } from "node:crypto";

const expected = createHmac("sha256", process.env.WHSEC).update(rawBody).digest("hex");
const ok = timingSafeEqual(Buffer.from(expected), Buffer.from(req.headers["x-gtm-signature"]));`}</pre>
        <div className="note">
          <Icon name="sparkles" />
          <span>Each change is delivered once, with a 5-second timeout and no retries. The latest status and error are shown on the subscription. If your receiver was down, run a backfill to catch up.</span>
        </div>
      </Section>

      <Section id="errors" title="Errors & retries">
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li><b>401</b>: the key, token or signature is missing or wrong. The response body says which.</li>
          <li><b>400</b>: the body isn&apos;t valid JSON or is the wrong shape. <b>422</b> (web-to-lead): required fields are missing.</li>
          <li><b>200 with <C>ok: false</C></b>: the request was received but couldn&apos;t be processed. Webhooks answer 200 on purpose so senders don&apos;t keep retrying. The reason is in the body and in the Vercel logs, tagged <C>[webhook:&lt;name&gt;]</C>.</li>
          <li><b>MCP tool errors</b> come back as a tool result with <C>isError: true</C> and a plain explanation, for example an unknown status that lists the valid ones. Actions that would quietly do nothing (a missing lead, a lead already in that status) are reported back too.</li>
        </ul>
      </Section>
      <div style={{ height: 24 }} />
    </>
  );
}

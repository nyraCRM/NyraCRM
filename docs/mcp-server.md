# MCP server — driving the engine from Claude and other agents

This engine exposes its lead and workflow-rule operations as **MCP tools**, so an agent can add,
move, reassign, disqualify and delete leads, and manage automation rules, instead of a human
clicking through the UI. There are two ways in, sharing one toolset (`lib/mcp/tools.ts`):

| | Local (stdio) | Remote (HTTP) |
| --- | --- | --- |
| For | Claude Code on your own machine | Notion Agent, Codex, Cursor, another Claude — anything that takes a URL |
| Entry point | `scripts/mcp-server.ts` | `app/api/mcp/route.ts` |
| Endpoint | a subprocess, no network | `https://your-app.example.com/api/mcp` |
| Auth | inherits whoever launched it | API key, `Authorization: Bearer gtm_…` |
| Config | `.mcp.json` | the agent's own MCP settings |

Every tool is a thin wrapper over the functions the app already uses
(`lib/db/leads-write.ts`, `lib/db/workflow-rules.ts`). Nothing about the data model, validation,
audit trail or business rules is reimplemented, so a lead created through an agent is
indistinguishable from one created through the New Lead form, and a rule goes through exactly the
same `sanitizeActionConfig`/`sanitizeConditions` gates as one created in Admin → Workflow Rules.

## Connecting Claude Code (local)

1. **Put a real `DATABASE_URL` in `.env.local`.** A fresh working copy holds a redacted placeholder
   (`DATABASE_URL="[SENSITIVE]"`), which the server rejects at startup with a message naming it.

2. **`.mcp.json`** (project root, committed) is the whole configuration:

   ```json
   {
     "mcpServers": {
       "gtm-engine": {
         "command": "node_modules/.bin/tsx",
         "args": ["--tsconfig", "scripts/tsconfig.scripts.json", "scripts/mcp-server.ts"],
         "env": { "MCP_ACTOR_EMAIL": "admin@example.com" }
       }
     }
   }
   ```

   `MCP_ACTOR_EMAIL` must exist in the `users` table — see
   [Actor attribution](#actor-attribution). **This file is committed, so that value ships to anyone
   who clones the repo**; set your own, or override it in your personal Claude config.

3. **Restart the Claude client** in this directory. Project-scoped servers need one-time approval.
   `npm run mcp` runs it by hand if you want to see startup errors the client would hide.

The local server always has the full write toolset — a stdio subprocess inherits the trust of
whoever launched it, so there is nothing to scope down.

## Connecting a remote agent (Notion, Codex, Cursor, …)

1. **Mint a key**, choosing the scope deliberately:

   ```bash
   npm run mcp:key -- --name "Notion Agent" --user you@example.com --scope read
   ```

   The key is printed **once** — only its sha256 hash is stored, so it cannot be recovered
   afterwards. `--scope write` grants the mutating tools; omit `--scope` and you get `read`.
   `npm run mcp:key -- --list` shows every key with its scope and last use;
   `npm run mcp:key -- --revoke <id>` kills one immediately.

2. **Point the agent at** `https://your-app.example.com/api/mcp` with the key as a bearer
   token. The route accepts either `Authorization: Bearer gtm_…` or `X-API-Key: gtm_…`, because
   agent platforms differ on which they offer.

   For Notion specifically: **Settings → Connections → Discover → Add Custom MCP**. That button
   appears only for workspace admins, only when the workspace allows custom servers, and only on
   **Business or Enterprise** plans.

3. **Check it works** by asking the agent something read-only — "list the lead statuses". A read key
   should report four available tools.

### Keys and scopes

A key resolves to a **user** (every write is attributed to them) and a **scope**:

- **`read`** exposes lookup tools for leads, tasks, opportunities, activity and other read operations. The server registers write tools only for write keys.
- **`write`** — mutations within the assigned user’s current role and record permissions. Lead deletion and workflow-rule changes require an Admin. Deactivating the user disables their keys.

The column defaults to `read`, so a key created without an explicit decision is the harmless kind.
Prefer read keys; mint write keys only for agents you have a specific reason to trust, and remember
there is no restore tool for a soft-deleted lead.

## Object and field access

In **Admin → Agents → Manage MCP access**, choose a CRM object and set the minimum role for **Read**, **Write (create)**, **Edit**, and **Delete**. Each action can also be disabled. New object types registered in Nyra appear as **Needs review**. Their MCP access stays off until an admin explicitly saves all four permissions. Admins can change the choices later. Existing objects retain previous permissions, including any minimum that applied to all writes.

The object and field minimums both apply to reads. Mutations also require read access, a write-scoped key, and the tool's existing role and record permissions. Giving an object a mutation permission does not add a mutation tool. For developers, register new object types in `CRM_OBJECTS` outside the compatibility snapshot and declare the objects and actions any specialized MCP tool uses.

- `list_crm_objects` returns the business objects available to the connected user's role.
- `describe_crm_object` lists field names and types, including custom fields configured in Admin → Fields and imported custom keys. Custom field paths use `custom.<key>`.
- `list_crm_records` returns all visible fields by default. It accepts an explicit field projection and exact-match filters. Follow relationship IDs with a filter on the related object's ID. Use `next_offset` for additional pages.
- `report_crm_counts` groups visible records by one visible field and returns counts, with `next_offset` for more than 100 groups. It accepts `object`, `group_by` and optional exact-match `filters` and `offset`.
- `create_custom_field` lets an active Admin using a write-scoped key create a field for leads, accounts, contacts, opportunities, products, or documents. For example: `{"label":"Buying priority","field_type":"select","entity_types":["lead"],"options":["High","Low"]}`. It returns the definition and generated key, and records the creation in the audit log. Use `describe_crm_object` to discover the resulting `custom.<key>` path. Field dependencies and dynamic logic can be configured in Admin → Fields.

For example, read open opportunity data for a known record using `{"object":"opportunities","fields":["id","name","nextStep"],"filters":[{"field":"id","equals":"OPPORTUNITY_ID"}]}` as the tool arguments. Hidden fields cannot be selected or filtered on.

This catalog covers stored business fields. Authentication secrets, tokens, and internal provider payloads are outside the catalog. Derived UI displays are not stored fields. Role changes apply to subsequent tool calls. Nyra blocks affected specialized tools where their bundled results cannot honor the object or field rules. The generic surface is read-only, and write operations use dedicated tools with their existing validation and workflows.

## Read-only HTTP query API

Existing active MCP keys also authenticate `POST /api/v1/query` using the same bearer or `X-API-Key` headers. The endpoint applies the key user's current MCP object and field policies; both read and write keys can read, but it does not perform writes. Revoke an existing key if it should no longer be used with either interface.

Send JSON such as `{"operation":"objects"}`, `{"operation":"describe","object":"opportunities"}`, `{"operation":"records","object":"opportunities","fields":["id","name"],"limit":20}`, or `{"operation":"count_by","object":"opportunities","group_by":"stageId"}`. Record reads and counts accept exact-match `filters` and use `next_offset` for pagination. Each grouped report returns at most 100 groups per page.

Custom object types and records are separate catalog objects requiring admin review. Their discovered `custom.<key>` fields share one policy across all custom object types. The API does not yet provide arbitrary joins, numeric aggregates, saved reports or every CRM data model.

## Tools

`lead_id` / `rule_id` are UUIDs, so **start from `find_leads` or `list_rules`** — the
write tools take ids, not names, and refuse an id they cannot resolve rather than guessing.

| Tool | Scope | Parameters (`?` = optional) |
| --- | --- | --- |
| `list_lead_research` | read | `lead_id`, `limit?` |
| `save_lead_research` | write | `lead_id`, `findings` with a source URL or lead activity ID |
| `list_my_tasks` | read | `done?`, `limit?`, `offset?` |
| `list_my_opportunities` | read | `include_closed?`, `limit?`, `offset?` |
| `get_lead_activity` | read | `lead_id`, `include_content?`, `limit?`, `offset?` |
| `create_follow_up_task` | write | `title`, `lead_id?`, `due_at?` |
| `complete_my_task` | write | `task_id` |
| `find_leads` | read | `query?`, `status?`, `limit?` |
| `list_lead_statuses` | read | — |
| `list_disqualify_reasons` | read | — |
| `list_rules` | read | — |
| `add_lead` | write | `first_name`, `email?`, `status?`, `source?`, `verified_phone?`, `custom_fields?` |
| `update_lead` | write | `lead_id`, `first_name?`, `email?`, `status?`, `source?`, `verified_phone?`, `do_not_contact?`, `custom_fields?` |
| `set_lead_status` | write | `lead_id`, `status` |
| `disqualify_lead` | write | `lead_id`, `category`, `reason` |
| `reassign_leads` | write | `lead_ids`, `new_owner_email` |
| `create_rule` | write | `name`, `entity_type`, `message`, `trigger_type?`, `to_status?`, `trigger_config?`, `conditions?`, `action_type?`, `action_config?`, `enabled?` |
| `update_rule` | write | `rule_id`, plus any field of `create_rule` |
| `delete_lead` | write, **destructive** | `lead_id` |
| `delete_rule` | write, **destructive** | `rule_id` |

Read tools carry `readOnlyHint` and the two deletes carry `destructiveHint`, so a client can
surface them differently and prompt harder.

### Notes on specific tools

- **`set_lead_status` is the one to use for moving a lead**, not `update_lead`'s `status` field. It
  writes a `status_change_logs` row (the audit trail the Lead Progression card and funnel reporting
  read from); `update_lead` only sets the column.
- **`delete_lead` is a soft delete.** It sets `deleted_at`, so the lead disappears from the app but
  the row and its dial/call history survive — `dial_queue_items.lead_id` is `NOT NULL`, so a hard
  delete would either throw or cascade away real history. **There is no restore tool**; reversing
  it needs a direct DB update.
- **`disqualify_lead`** needs a `category`/`reason` pair that exists in `disqualify_reasons` — call
  `list_disqualify_reasons` first. It no-ops on an already-disqualified or converted lead.
- **`update_lead`'s `do_not_contact: true`** also adds the lead's phone to `phone_blacklist`, and
  setting it back to `false` does **not** remove it. That one-directionality is deliberate (see
  `markLeadDoNotContact` in `lib/db/leads-write.ts`).
- **`reassign_leads`** takes explicit ids and refuses the whole batch if any one is unknown or
  deleted, rather than silently reassigning the subset it recognised. There is no "all leads"
  wildcard, so a mass reassignment can only be as large as what `find_leads` returned.
- **`update_rule` with `enabled: false` pauses a rule**, which is almost always better than
  `delete_rule`.

## How it is wired

- **`lib/mcp/tools.ts`** — `registerGtmTools(server, db, actorEmail, scope)`. All 13 definitions.
  Deliberately a pure function of its arguments rather than a module that reaches for a database
  itself: that seam is what lets one toolset serve stdio against real Postgres, HTTP against a
  per-request caller, and the test against PGlite. It mirrors how every `lib/db/*` function takes
  `db` as its first argument.
- **`lib/mcp/keys.ts`** — API keys. Mirrors `lib/webhooks/tokens.ts`, including sha256-only storage.
- **`scripts/mcp-server.ts`** — the stdio entry point.
- **`app/api/mcp/route.ts`** — the HTTP endpoint. Stateless: each request builds its own server and
  transport, because the registered tool set depends on the calling key's scope.
- **`scripts/mcp-key.ts`** — the key CLI. A CLI rather than an admin page because minting is rare;
  an Admin → Agents UI can come later.
- **`scripts/mcp-smoke.ts`** — the test.

What this layer adds on top of `lib/db/*` is only what those functions cannot know about:

1. **An actor** — there is no HTTP session behind a stdio subprocess or an API key.
2. **A scope** — see above.
3. **Rejection of input the shared functions silently no-op on.** They return quietly on a missing,
   converted or already-at-that-status record because their other callers are webhooks and the rule
   engine, where skipping is correct. To an agent a silent no-op reads as success, so the tools
   assert the record first, validate status labels, and report `moved: false` with a reason.

### Why auth lives in the route

`proxy.ts`'s matcher is `["/o", "/o/:path*", "/d", "/d/:path*", "/login"]` — **`/api/*` is not
behind the auth middleware.** Every route under `/api` authenticates itself, which is why each cron
route checks `CRON_SECRET` by hand. The MCP route does the same with `verifyMcpKey`, and fails
closed: no key is a 401 before any database access.

## Actor attribution

`createLeadRecord` stores `createdBy: null` as this app's *"system-created, locked from inline
editing"* signal. A lead created with no actor is therefore not merely missing an audit value — **it
is locked from inline editing in the UI**, exactly like a webhook-created lead.

Locally, `MCP_ACTOR_EMAIL` supplies the actor. Remotely, the API key's `user_id` does — which is why
that column is `NOT NULL` and a key cannot be minted for an email with no matching user.

## Why the commonjs tsconfig

The stdio server and the scripts **must** run with `--tsconfig scripts/tsconfig.scripts.json`, as
every `npm run mcp*` script does. This is not cosmetic.

`lib/db/leads-write.ts` normalizes phones through `normalizePhone` (`lib/leads/phone.ts`), which
uses `libphonenumber-js`. Under `tsx`'s default ESM resolution that package hits the JSON-metadata
interop bug `scripts/tsconfig.scripts.json`'s own header documents — and because `normalizePhone`
wraps its parse in a `try/catch` returning `null`, it does not surface as an error. It surfaces as
**every phone silently storing un-normalized**, which means un-dialable, since Twilio/Telnyx need
E.164. The commonjs tsconfig forces the package's `.cjs` entry and the bug disappears. The ESM-only
MCP SDK loads fine under it.

`scripts/mcp-smoke.ts` asserts `"4155552671"` stores as `"+14155552671"` so this cannot regress
quietly if someone "simplifies" a run command later. (The Next.js route is unaffected — webpack
resolves the package correctly.)

## Testing

```bash
npm run mcp:smoke
```

Drives a real MCP client against the real tool registrations over a linked in-memory transport, on
an embedded PGlite Postgres — **no database to provision and nothing written to a real one.** It
covers the lead lifecycle (add → find → move → update → reassign → disqualify → delete), rule CRUD,
key mint/verify/revoke, scope gating, and the HTTP route's fail-closed path.

It asserts the guards, not just the happy paths: unknown status labels list the valid ones,
duplicate emails are refused, missing ids error instead of reporting success, a repeat move reports
`moved: false`, a partial-id batch is refused whole, a revoked key stops verifying immediately, a
read key exposes lookup tools and cannot reach `delete_lead`, and a keyless HTTP request is
401. It also asserts the two things that degrade *silently* when wiring is wrong — that `created_by`
matches the actor, and that the phone normalized to E.164.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| `DATABASE_URL is set but unusable (Invalid URL)` | `.env.local` still has the `"[SENSITIVE]"` placeholder. |
| `DATABASE_URL is not set` | Neither `.env.local` nor `.env` found from the process's working directory. |
| `actor email "…" matches no user` | `MCP_ACTOR_EMAIL` in `.mcp.json` is not in the `users` table. |
| Local server shows as failed with no detail | Run `npm run mcp` directly — the client hides startup stderr. |
| Tools missing after editing `.mcp.json` | Restart the Claude client; project-scoped servers need one-time approval. |
| Leads created via an agent cannot be edited inline | No actor behind the write. See Actor attribution. |
| Remote agent gets 401 | Key wrong, revoked, or sent in a header the agent doesn't actually set — try the other of `Authorization`/`X-API-Key`. |
| Remote agent sees only lookup tools | It is using a `read` key. That is the default; mint with `--scope write`. |
| Remote agent gets 503 | `DATABASE_URL` is not set in the Vercel environment. |

`npm run` prints its script banner to **stdout**, which would corrupt the stdio MCP stream — which
is why `.mcp.json` invokes `node_modules/.bin/tsx` directly. Keep it that way, or add `--silent`.

### A caveat on `db:generate`

Snapshots in `drizzle/meta/` stop at `0050`, so migrations 0051–0055 were hand-written without
matching snapshots. `npm run db:generate` therefore diffs against a stale baseline and re-emits
tables that already shipped. `0055_mcp_keys.sql` was hand-trimmed for this reason. **Read whatever
`db:generate` produces before applying it** — do not assume it contains only your change.

## What this does not cover

Opportunity reads cover the connected user’s own pipeline. Account and contact editing, forecast and approval operations still use the CRM interface.

There is also no restore tool for a soft-deleted lead, and no lead-to-opportunity conversion tool:
conversion runs real validation gates (`lib/db/convert.ts`) that deserve a deliberate tool design
rather than a thin wrapper.

Scopes are `read` and `write` only — there is no per-tool or per-object permission granularity, and
no rate limiting on the HTTP endpoint.

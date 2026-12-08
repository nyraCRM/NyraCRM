# Nyra CRM

Nyra gives sales teams access to their CRM from an MCP-capable AI assistant. The Assistants home shows how to connect and gives reps prompts for follow-ups, lead preparation, and pipeline review. Use the banner to switch between Outreach, Deals, and Engine when you need the record interface.

| Workspace | Features |
| --- | --- |
| Outreach | Leads, tasks, enrichment, sequences, calendar, calls, and provider integrations. |
| Deals | Opportunities, accounts, contacts, products, quotes, MSAs, forecasting, and reporting. |
| Engine | Warm leads ranked by engagement and a content calendar. |
| Administration | Users, roles, fields, approval and workflow rules, webhooks, and scoped MCP access. |

Matched replies appear on the lead timeline. Sequences use configured sending accounts. Use **Admin → Integrations** to connect tools through MCP, the inbound lead API or outbound webhooks. The optional Lemlist connector uses the deployment’s LEMLIST_API_KEY to enable campaign actions and scheduled sync.

The workspace currency defaults to USD. Settings also offers GBP, EUR, CAD and INR. Set the server-side `XE_API_KEY` to show converted totals for mixed-currency quotes, catalog prices and agreements. The totals use the latest rate available on the Xe plan and show its timestamp.

## Install and integrate

- [Deploy on Vercel or review the AWS deployment target](docs/portability.md).
- [Run Nyra locally](#local-testing) or [start with a persistent PostgreSQL workspace](#database-and-integrations).
- [Connect Grok Build, ChatGPT, Claude, Muse Code, or Hermes Agent](sites/nyra-docs/dist/mcp.html#mcp-agents).
- [Browse the integration contract (OpenAPI 3.1)](sites/nyra-docs/dist/openapi.json), [connect an MCP client](docs/mcp-server.md), or [set up outbound webhooks](docs/outbound-webhooks.md).
- [Open the documentation site](sites/nyra-docs/dist/index.html) for the user guide, vendor setup, and full HTTP reference. To preview it locally, run `python3 -m http.server 3229 --bind 127.0.0.1 --directory sites/nyra-docs/dist` and open [localhost:3229](http://127.0.0.1:3229/).
- [Contribute to Nyra](CONTRIBUTING.md) for development and documentation checks.

## Local testing

```bash
npm ci
npm run dev -- --hostname 127.0.0.1 --port 3047
```

Open [http://127.0.0.1:3047](http://127.0.0.1:3047). With no database configured, the app uses sample records on supported routes. Actions that persist data, sequence execution, and live engagement signals require a database.

## Database and integrations

Copy `.env.example` to `.env` and set `DATABASE_URL` and `SESSION_SECRET` for your Nyra CRM database. Export `DATABASE_URL` in the shell that runs the database commands, then run:

```bash
npm run db:migrate
read -rs NYRA_ADMIN_PASSWORD
npm run auth:create-admin -- you@example.com "$NYRA_ADMIN_PASSWORD" "Your Name"
unset NYRA_ADMIN_PASSWORD
```

Enter the initial password when `read` prompts for input. For sample records, run `npm run db:seed` against a disposable database. Configure the providers you use in `.env`. The example file and integration docs describe the relevant variables.

The UI and MCP share the GTM Engine data and workflow code. The Drizzle schema and migrations live under `lib/db/` and `drizzle/`. The previous browser-storage prototype is archived under `.impeccable/archive/agentic-crm-prototype/`.

## Verification

- `npm run build` checks the production app.
- `npm run db:selftest` and `npm run auth:selftest` exercise the relational model and authentication with an isolated database.
- `npm run outreach:smoke`, `npm run warm-leads:smoke`, `npm run content:smoke`, and `npm run mcp:smoke` cover the existing Engine workflows.

## Implementation notes

- [Lead and opportunity conversion](docs/lead-deal-architecture.md)
- [Outreach sequencing](docs/outreach-engine.md)
- [MCP server](docs/mcp-server.md)
- [Provider integration and release notes](docs/release-notes.md)

## License

NyraCRM is licensed under the [Apache License 2.0](LICENSE). Third-party dependencies and assets remain subject to their own licenses.

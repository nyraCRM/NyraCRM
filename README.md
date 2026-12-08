# NyraCRM

**An open-source CRM built to work with your AI assistant.**

Nyra brings sales records, outreach, and opportunity management together with an MCP interface, so teams can work in the CRM or connect an AI assistant to the same workspace.

[Why Nyra](#what-nyra-does) · [Screenshots](#screenshots) · [Connect an assistant](#connect-an-ai-assistant) · [Quick start](#quick-start) · [Deploy](#deploy) · [Documentation](#documentation) · [Contributing](#contributing)

## What Nyra does

A salesperson should be able to ask an assistant to help prepare for a meeting, review a pipeline, or update a record without copying information between tools. Nyra exposes CRM operations through the Model Context Protocol (MCP), while keeping a visual workspace for the team to review records and manage day-to-day work.

- **Outreach:** manage leads, tasks, sequences, calls, and engagement activity.
- **Deals:** track accounts, contacts, opportunities, pipeline stages, forecasts, products, and commercial documents.
- **Research:** copy a lead-specific research prompt for a connected assistant; approved, sourced briefs can be saved to the lead timeline through MCP.
- **Admin console:** manage users, roles, custom fields, pipeline settings, integrations, and automation.
- **Integrations:** connect supported providers, use the inbound API, and send or receive webhooks. Available features depend on the connection and its configuration.

Nyra includes demo records for exploring supported screens. Persistent changes and connected workflows require a configured PostgreSQL database.

## Screenshots

Screenshots show the local demo workspace with example records.

### Outreach dashboard

![Nyra Outreach dashboard showing the lead funnel, conversion summary, tasks and active leads](docs/screenshots/outreach.png)

### Deals dashboard

![Nyra Deals dashboard showing the revenue funnel and opportunity outcomes](docs/screenshots/deals.png)

### Lead record and assistant research

![Nyra lead record showing contact details, timeline and research with an assistant](docs/screenshots/lead.png)

## Connect an AI assistant

Nyra exposes the same workspace to MCP-compatible clients through a local stdio server or a hosted HTTP endpoint at `/api/mcp`. Hosted connections use an API key; permissions are controlled through key scopes and the acting user's role and workspace policies.

1. Set up a database and an admin account using the instructions below.
2. Create a scoped MCP key for the user who will act through the assistant.
3. Connect your client to the hosted MCP endpoint or run the local server.

See the [MCP client guides](https://nyracrm.github.io/NyraCRM/mcp/#mcp-agents) for Grok Build, ChatGPT, Claude, Muse Code and Hermes Agent, and the [MCP server guide](docs/mcp-server.md) for setup and key management. Client support depends on each application's MCP capabilities and configuration.

## Stack

| Component | Technology |
| --- | --- |
| Application | Next.js, React and TypeScript |
| Database | PostgreSQL and Drizzle ORM |
| AI connectivity | Model Context Protocol (stdio and HTTP) |
| Integration interfaces | HTTP API and inbound/outbound webhooks |
| Deployment | Vercel; AWS is a documented target with work remaining |

## Quick start

You need Node.js, npm and, for persistent data, a PostgreSQL database. See [`.env.example`](.env.example) for configuration options.

### Explore the demo

```bash
npm ci
npm run dev -- --hostname 127.0.0.1 --port 3047
```

Open [http://127.0.0.1:3047](http://127.0.0.1:3047). Without a database, supported screens show sample data; persistent changes and live integrations are unavailable.

### Set up a workspace

Copy `.env.example` to `.env` and configure `DATABASE_URL` and `SESSION_SECRET`. Export `DATABASE_URL` in the shell used for database commands, then run:

```bash
npm run db:migrate
read -rs NYRA_ADMIN_PASSWORD
npm run auth:create-admin -- you@example.com "$NYRA_ADMIN_PASSWORD" "Your Name"
unset NYRA_ADMIN_PASSWORD
```

Enter the initial password when prompted. For sample data, run `npm run db:seed` against a disposable database. Configure additional providers only when needed.

## Deploy

- **Vercel:** import the repository, configure the environment and database, and run the migrations. See the [deployment guide](docs/portability.md#deploy-on-vercel).
- **AWS:** an ECS and RDS deployment is the intended target, but the Docker build, infrastructure, scheduling and S3 adapter still need implementation. See [deployment portability](docs/portability.md).

## Documentation

The documentation is published as its own site. Attach `docs.yourdomain.com` in the repository’s GitHub Pages settings to serve the same pages at `https://docs.yourdomain.com`, `https://docs.yourdomain.com/api/`, `https://docs.yourdomain.com/mcp/`, and the other paths below.

- [User guide](https://nyracrm.github.io/NyraCRM/)
- [Record relationships](https://nyracrm.github.io/NyraCRM/relationships/)
- [Self-host](https://nyracrm.github.io/NyraCRM/deploy/)
- [Integrations](https://nyracrm.github.io/NyraCRM/integrations/)
- [API reference](https://nyracrm.github.io/NyraCRM/api/)
- [OpenAPI specification](https://nyracrm.github.io/NyraCRM/openapi.json)
- [Connect an assistant](https://nyracrm.github.io/NyraCRM/mcp/#mcp-agents)
- [Webhooks](https://nyracrm.github.io/NyraCRM/hooks/)

Preview the site locally:

```bash
python3 -m http.server 3229 --bind 127.0.0.1 --directory sites/nyra-docs/dist
```

Open [http://127.0.0.1:3229](http://127.0.0.1:3229). Implementation notes for contributors stay in the repository: [MCP server](docs/mcp-server.md), [outbound webhooks](docs/outbound-webhooks.md), [lead and opportunity relationships](docs/lead-deal-architecture.md), and [outreach sequencing](docs/outreach-engine.md).

## Development and verification

```bash
npm run lint
npm run build
npm run mcp:smoke
```

Database and authentication checks are available with `npm run db:selftest` and `npm run auth:selftest`; run them against an isolated test database. See [CONTRIBUTING.md](CONTRIBUTING.md) for development and documentation checks.

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## License

NyraCRM is licensed under the [Apache License 2.0](LICENSE). Third-party dependencies and assets remain subject to their own licenses.

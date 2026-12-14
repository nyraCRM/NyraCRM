<div align="center">
  <img src="docs/images/nyra-readme-banner.svg" alt="NyraCRM — your sales workspace, connected through MCP" width="900" />
  <h1>NyraCRM</h1>
  <p><strong>An open-source CRM built for AI assistants.</strong><br />Your sales workspace, connected through MCP.</p>
  <p>
    <a href="#what-nyra-does">What Nyra does</a> ·
    <a href="#screenshots">Screenshots</a> ·
    <a href="#connect-an-ai-assistant">Connect an assistant</a> ·
    <a href="#stack">Stack</a> ·
    <a href="#quick-start">Quick start</a> ·
    <a href="#deploy">Deploy</a> ·
    <a href="https://nyracrm.github.io/docs/">Documentation</a> ·
    <a href="#contributing">Contributing</a>
  </p>
  <p>
    <a href="LICENSE"><img alt="License: Apache 2.0" src="https://img.shields.io/badge/license-Apache%202.0-FF6B5B" /></a>
    <img alt="AI interface: MCP" src="https://img.shields.io/badge/AI-MCP-14213D" />
    <img alt="Framework: Next.js" src="https://img.shields.io/badge/framework-Next.js-14213D" />
    <img alt="Database: PostgreSQL" src="https://img.shields.io/badge/database-PostgreSQL-14213D" />
  </p>
</div>

---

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

See the [MCP client guides](https://nyracrm.github.io/docs/mcp/#mcp-agents) for Grok Build, ChatGPT, Claude, Muse Code and Hermes Agent, and the [MCP server guide](docs/mcp-server.md) for setup and key management. Client support depends on each application's MCP capabilities and configuration.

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

The documentation is available at **[nyracrm.github.io/docs](https://nyracrm.github.io/docs/)**. It covers what Nyra is and why it is built that way, the user workflow, API, MCP, webhooks, integrations and deployment.

- [Product story](https://nyracrm.github.io/NyraCRM/) — why Nyra is relationship-first
- [Overview](https://nyracrm.github.io/docs/) — what Nyra is and why it exists
- [User guide](https://nyracrm.github.io/docs/guide/)
- [Record relationships](https://nyracrm.github.io/docs/relationships/)
- [Self-host](https://nyracrm.github.io/docs/deploy/)
- [Integrations](https://nyracrm.github.io/docs/integrations/)
- [API reference](https://nyracrm.github.io/docs/api/)
- [OpenAPI specification](https://nyracrm.github.io/docs/openapi.json)
- [Connect an assistant](https://nyracrm.github.io/docs/mcp/#mcp-agents)
- [Webhooks](https://nyracrm.github.io/docs/hooks/)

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

### Integration API keys

Admins can configure the Prospeo, Lusha, People Data Labs, Floqer and Xe API keys under Admin → Integrations. Apply the `0062_integration_credentials` database migration first. The deployment must also have `MAILBOX_TOKEN_KEY` set to 32 random bytes encoded as base64 or hex; the application uses it to encrypt stored credentials with AES-256-GCM. Keep this key stable and backed up: changing or losing it makes stored credentials and mailbox tokens unreadable. This encryption key, `DATABASE_URL` and `SESSION_SECRET` remain deployment-level configuration.

An admin-saved API key takes precedence over the corresponding environment variable and is never displayed again. Removing the saved key restores the environment variable if one exists; remove that variable separately if the integration should be disabled. Other integrations still use deployment settings.

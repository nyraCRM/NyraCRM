# Deployment portability

Nyra runs as a Next.js Node application with standard PostgreSQL and Drizzle migrations. Each team deploys its own workspace. The infrastructure and optional provider configuration depend on the chosen deployment target.

| Component | Vercel | AWS target |
| --- | --- | --- |
| App | Import the repository as a Next.js app | ECS Fargate running a standalone Next.js container |
| Database | Managed PostgreSQL via `DATABASE_URL` | RDS PostgreSQL via `DATABASE_URL` |
| Secrets | Project environment variables | Secrets Manager injected into the service |
| Scheduled jobs | Vercel Cron for daily jobs and a frequent outreach schedule | EventBridge Scheduler invoking authenticated job routes |
| Opportunity attachments | Vercel Blob | S3 adapter to implement |

The AWS target still needs a Dockerfile and standalone build, infrastructure configuration, scheduling and an S3 adapter. Verify those on a fresh AWS workspace before documenting AWS as a supported install path.

## Deploy on Vercel

1. Import the repository and set `DATABASE_URL` and `SESSION_SECRET` for the production environment. Give previews isolated credentials and a separate database.
2. Run migrations from a trusted machine with access to the production database and create the first admin using the [README commands](../README.md#database-and-integrations).
3. Set `APP_BASE_URL` to the deployment's HTTPS origin. Set `CRON_SECRET` for the three daily jobs in [vercel.json](../vercel.json). For native outreach, reply polling and scheduled content, separately schedule `GET /api/cron/outreach-tick` every one to five minutes with `Authorization: Bearer $CRON_SECRET`. Check the [Vercel schedule limits](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing) for your plan.
4. Configure only the providers you use. Add a Vercel Blob store and set `BLOB_READ_WRITE_TOKEN` if your team uses opportunity attachments.

## Verify a fresh deployment

1. Sign in as the first admin and create and reopen a test lead.
2. Connect a read-scoped MCP key and call `list_lead_statuses`. Revoke the test key afterwards.
3. Test an inbound lead with `dryRun=1`, then import one test record. Verify a signed outbound test event on your receiver.
4. For the enabled features, check a scheduled outreach run, a test reply and an attachment upload.
5. Verify database backups and storage object retention. Test restoration in an isolated environment before relying on backups for upgrades or recovery.

The [self-hosting guide](https://nyracrm.github.io/NyraCRM/deploy/) covers these steps in the documentation site. The [vendor guide](https://nyracrm.github.io/NyraCRM/integrations/) lists credentials and first-run checks.

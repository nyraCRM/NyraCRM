# Outbound webhooks

The send-side counterpart to the web-to-lead endpoint (`docs/admin-console.md` → Webhooks). Every
create/update of a **lead, company, contact or opportunity** is POSTed as JSON to each endpoint
registered in **Admin → Integrations → Webhooks → Outbound**, so an external system — a Notion CRM database, an
ops spreadsheet, a billing tool — stays in sync without polling the API.

## Payload

```http
POST https://your-receiver.example/hook
Content-Type: application/json
X-Gtm-Event: lead.updated
X-Gtm-Signature: <hex hmac-sha256 of the raw body>
```

```json
{
  "event": "lead.updated",
  "occurredAt": "2026-10-15T09:12:44.102Z",
  "id": "8f2c…",
  "data": { "id": "8f2c…", "firstName": "Ada", "email": "ada@example.com", "status": "Working", "source": "Website form", "...": "…" }
}
```

`data` is the stored row. Leads and opportunities also carry resolved **`status`/`stage`/`source`
labels** alongside the raw `statusId`/`stageId`/`sourceId` UUIDs — a receiver can map the label
straight onto its own select field without a second lookup. `data` is `null` if the record was
deleted between the write and the delivery.

Events: `lead.created`, `lead.updated`, `account.created`, `account.updated`, `contact.created`,
`contact.updated`, `opportunity.created`, `opportunity.updated`. A subscription with no events
ticked receives all of them.

## Verifying the signature

```js
const expected = crypto.createHmac("sha256", SECRET).update(rawBody).digest("hex");
// compare against the X-Gtm-Signature header, with crypto.timingSafeEqual
```

The secret is shown when the endpoint is created and is stored in plaintext (unlike a web-to-lead
token, which is hashed) — the server has to sign with it on every delivery. Same practice as
Stripe/GitHub webhook secrets.

## Syncing to Notion

Notion's API can't be POSTed to directly in this shape. Two routes:

1. **Notion automation webhook** (simplest). In the Notion database → **Automations → New** →
   trigger *Webhook received*, copy the generated URL, paste it as the Target URL here, press
   **Send test** in the admin console so Notion captures the payload shape, then map
   `data.firstName`, `data.email`, `data.status` … onto the database's properties.
2. **Make / Zapier / n8n**, if you need upsert-by-id semantics (Notion automations only create).
   Point the Target URL at the scenario's webhook, look up the Notion page by the `id` field, then
   update or create.

Either way, store `id` on the Notion page — it's this CRM's primary key and the only stable way to
match a later `*.updated` back to the right row.

## Limits

- **No retries and no delivery history.** A receiver that is down misses that change; the
  subscription row records only the most recent status/error, shown in the admin table. Reconcile
  with a backfill, or add a deliveries table + cron retry if anyone needs at-least-once.
- **Deletes don't fire.** Records are soft-deleted (`deletedAt`), which currently emits nothing.
- **Not every write path emits.** Emission lives in the shared write functions
  (`lib/db/leads-write.ts`, `lib/db/deals-write.ts`) plus the two direct status writes
  (`setDemoOutcome`, `updateOpportunityStage`). Bulk owner reassignment, dedupe merges and some
  backfill routes write directly and stay silent — add a `void emitWebhook(...)` next to those
  writes if a receiver needs them.

## Checking it

```bash
npm run webhooks:outbound-smoke
```

PGlite + a throwaway localhost receiver: event matching, signature, label resolution, and that an
unreachable receiver records an error instead of failing the CRM write that triggered it.

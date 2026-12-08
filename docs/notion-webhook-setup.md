# Setting up GTM Engine → Notion webhooks

**For:** whoever owns the Notion CRM database
**Time:** about 20 minutes per database
**You need:** edit access to the Notion database (on a paid Notion plan, since database automations need one) and an **Admin** login to GTM Engine

## What this does

Every time a lead, account, contact or opportunity is created or updated in GTM Engine, it sends a POST request (a webhook) to a URL. Notion gives you that URL, and a Notion automation turns each request into a row in your database.

---

## Step 1: Get the webhook URL from Notion

1. Open the target Notion database, for example **Leads**.
2. Click the **⚡ Automations** icon (top right of the database) and choose **New automation**.
3. Under **Trigger**, choose **Webhook received**.
4. Copy the URL Notion generates and keep the tab open.

## Step 2: Register the URL in GTM Engine

1. Go to <https://your-app.example.com/admin/integrations/webhooks> and open the **Outbound** section.
2. Add an endpoint:
   - **Target URL:** paste the Notion URL.
   - **Events:** tick only the ones this database needs. For a Leads database that's `lead.created` and `lead.updated`. If you leave every box unticked, the endpoint gets **all** events (accounts, contacts and opportunities too), so don't do that for a single-object database.
3. Save. **Copy the signing secret now and store it in 1Password.** It's only needed if we later move to Make/n8n, but this is the one chance to copy it easily.
4. Press **Send test**. Notion needs this sample request to learn the payload shape before it can map any fields.

## Step 3: Map the fields in Notion

1. Back in the Notion automation, confirm the test request shows up.
2. Add the action **Add page to** → this database.
3. Map the payload fields to properties. Everything you need is under `data`:

| Notion property | Payload field | Notes |
|---|---|---|
| **GTM ID** (text) | `data.id` | **Required.** It's the only stable key for matching a record later |
| Name | `data.firstName` + `data.lastName` | |
| Email | `data.email` | We match leads on email, so never leave it blank |
| Status (select) | `data.status` | Use the label, **not** `data.statusId` (that's a UUID) |
| Source (select) | `data.source` | Same rule: use the label, not `sourceId` |
| Stage (select, opps only) | `data.stage` | Same rule: use the label, not `stageId` |

4. Turn the automation **on**.
5. Check it end to end: edit a test lead in GTM Engine and confirm a row appears in Notion within a few seconds.

Repeat Steps 1–3 for each database (Accounts, Contacts, Opportunities), using one endpoint per database with only its matching events ticked.

---

## Known limits (read before you go live)

- **Notion automations only create pages; they never update existing ones.** Every `*.updated` event adds a **new row**, so with this setup you'll get duplicates. Choose one of these:
  - **Option A:** subscribe to `*.created` events only. The Notion row is then a snapshot taken when the record was created.
  - **Option B:** if Notion has to stay in sync, set the Target URL to a **Make / Zapier / n8n** webhook instead. Have it find the Notion page by **email** (or `data.id`) and update the page if it exists, otherwise create it. Talk to Prash before building this.
- **Failed deliveries aren't retried.** If Notion is down, that change is lost. The admin table shows only the most recent status or error for each endpoint, so check it if rows seem to be missing.
- **Deletes aren't sent.** Deleting a record in GTM Engine leaves its Notion row in place.
- **Bulk actions don't send events.** Bulk owner reassignment, dedupe merges and backfills write directly to the database, so Notion won't see those changes.

## Troubleshooting

| Symptom | Check |
|---|---|
| The Notion automation has no fields to map | You skipped **Send test**. Press it again in GTM Engine |
| Select properties fill with long IDs | You mapped `statusId`/`sourceId`. Map `status`/`source` instead |
| Rows stopped arriving | Look for an error in the endpoint row in the admin table, and check whether someone turned the Notion automation off |
| Wrong object types are arriving (for example accounts in Leads) | The event boxes were left unticked. Tick only the events this database needs |

Full technical reference: `docs/outbound-webhooks.md`.

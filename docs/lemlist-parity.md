# Lemlist parity: native support for the whole Lemlist API

Goal (set 2026-10-24): GTM Engine supports every Lemlist API capability natively, with CRM screens
rather than just a pass-through, so a rep never needs to open Lemlist.

Source: the full API reference at https://developer.lemlist.com/llms-full.txt (crawled 2026-10-24),
which has **211 endpoints in 28 groups**. GTM Engine called **13** of them when this was written; it now uses **185**.
client is `lib/lemlist/client.ts`.

## Constraints that shape every phase

- **Rate limit: 20 requests per 2 seconds per API key**, on all routes. Responses carry
  `Retry-After` / `X-RateLimit-*` headers. `lemlistFetch` retries a 429 after `Retry-After`
  (capped at 5 s, 3 attempts), added in phase 2. Pages that show many Lemlist objects (campaign lists,
  inbox) read from a local cache that webhooks and the poll keep fresh, not from the API on every
  render.
- **Webhooks:** at most 200 per workspace. A `targetUrl` can be registered only once, and disabled
  webhooks still count toward the 200. Our single `/api/webhooks/lemlist` hook should be
  registered *without* a `type`, so it receives every event.
- **Unsubscribe events changed on 2026-03-30.** A real unsubscribe now arrives as
  `entityUnsubscribed` (whole contact) or `variableUnsubscribed` (one email, phone or LinkedIn
  URL). `emailsUnsubscribed` now only means "stopped because already on the list". Handled in phase 0.
- **Two CRMs.** Lemlist has its own contacts, companies, lists, notes and fields (phase 7). Until
  someone decides which system wins for each field, nothing syncs automatically: phase 7 ships
  reads plus explicit, one-click copies in each direction.

## Roles

The same rule applies in every phase (`lib/lemlist/guard.ts`, and the MCP tools in `lib/mcp/lemlist-tools.ts`):

| Action | Minimum role |
|---|---|
| Reads | any signed-in user |
| Edits (rename, schedules, senders, tasks, notes, fields…) | Member |
| Anything that sends real messages, spends lemlist credits, unsubscribes people, or starts/stops something (campaigns, lemwarm, LinkedIn limits) | Manager, with a confirmation step in the UI |
| Deletes, merges, mailbox disconnects, webhook changes | Admin |

Every write leaves an audit row. `audit_logs.entity_id` is a uuid and lemlist ids (`cam_…`) aren't, so the lemlist id goes in `meta`.

## Testing

Nothing here ever calls a real lemlist account. `scripts/lib/lemlist-stub.ts` replaces `fetch`. It rejects any route that isn't in lemlist's published spec, checks request bodies and query strings against that spec, and answers with the spec's own example response. The spec is `scripts/fixtures/lemlist-spec.json`, generated from the crawled docs on 2026-10-24.

```bash
npx tsx --tsconfig scripts/tsconfig.scripts.json scripts/lemlist-conformance-smoke.ts
```
```bash
npx tsx --tsconfig scripts/tsconfig.scripts.json scripts/lemlist-campaigns-smoke.ts
```
```bash
npm run mcp:smoke
```
```bash
npm run lemlist:ingest-smoke
```

## Phases

| # | Phase | Lemlist groups | What it adds in GTM Engine |
|---|---|---|---|
| 0 | Unsubscribe fix ✅ | webhooks (events) | `entityUnsubscribed` / `variableUnsubscribed` / `apiUnsubscribed` / `manualUnsubscribed` are logged as unsubscribes and set the lead to Do Not Contact |
| 1 | Foundations ✅ (2026-10-24) | team, users, webhooks, activities | **Admin → Integrations → Lemlist** (`/o/admin/integrations/lemlist`): credits, every member's mailboxes (status, daily limit, lemwarm), LinkedIn status and limits editor (Manager), which campaigns each member sends in, and the API key's own channels. **Webhook manager** (Admin): lists every hook with disabled/error state, "Subscribe to all events" registers this deployment once with no `type` (the URL and its secret are built on the server; a 409 "already exists" counts as success), and deletes other hooks but refuses to delete our own. Activity sync fixed: `GET /activities` now sends the mandatory `version=v2` and filters with `minDate` (the old `createdAt[gte]` isn't a documented parameter). 39 of 113 activity types now map to a kind (replies, interest and sends on LinkedIn, WhatsApp and SMS; meetings; out-of-office). MCP: `get_lemlist_workspace`. Shared code for later phases: `lib/lemlist/guard.ts` (role check, audit, refresh), `components/crm/lemlist/ui.tsx`, `lib/mcp/lemlist-tools.ts`, and a spec-checked test stub. **Deferred:** deleting a call's recording and transcript (`DELETE /activities/{id}/recording-transcript`), which has no screen yet |
| 2 | Campaigns ✅ (2026-10-24) | campaigns, schedules, senders | Native campaign list and detail page (`/o/campaigns/[id]`): create, duplicate, rename, start/pause (Manager role and up, with a confirmation step). Health issues (statutes). Lifetime stats by channel and by step. Schedules editor (edit, create and attach, reuse a team schedule). Sender pool, with each channel switchable on or off. MCP: `list_campaigns`, `get_campaign`, `create/duplicate/rename/start/pause_campaign`. Roster and dashboard now use batch stats, one call per 100 campaigns, instead of one call per campaign. **Deferred:** campaign settings (no GET returns them, so an editor couldn't show their current values), CSV exports (a 3-step async flow), reports, signal-agent triggers (need phase 8 watch-lists) |
| 3 | Sequence editor ✅ (2026-10-24) | sequences, message-templates, snippets | A **Sequence** card on each campaign page shows every step in order, with condition branches nested under their step. Add or edit steps of any type (Member), with delays in days (0–1500), a template picker and a snippet inserter; a PATCH only carries the fields the step's type accepts. Delete a step (Admin). Skip a step for everyone (Manager, after a confirmation that says it can't be undone; condition steps can't be skipped). A/B: add, edit and delete variant B, delete A or B (Admin), pick a winner. Pin a sender to a step or put it back on the pool. Condition branches: rename (Member), delete (Admin). MCP: `get_campaign_sequence`, `list_message_templates`, `add_sequence_step`, `update_sequence_step`. **Deferred:** adding branches, reordering them and editing their conditions (lemlist's closed beta answers 403); reordering steps (lemlist has no reorder endpoint, only an `index` when adding); a rich-text email editor (email bodies are edited as HTML) |
| 4 | Leads in campaigns ✅ (2026-10-24) | leads, tasks | A **Lemlist card on every lead page**: each campaign the person is in, with pause (Member), resume and launch (Manager, confirmed), interested/not interested, editing name/company/title (which writes through to lemlist's contact and company), custom variables (add, update, erase), per-step personalisation and reset, skip a step for this lead (Manager, irreversible), unsubscribe from the campaign (Manager), delete in lemlist (Admin), and the person's lemlist tasks with a "new task" form. A **Leads** card on each campaign page lists the first 100 enrolments by state, linked to the CRM lead. **Lemlist tasks page** (`/o/tasks/lemlist`): filter by status and owner, then complete, reschedule or ignore. These are explicit actions, with no automatic sync into CRM tasks. **Fixed existing calls:** enrolment now uses the documented create route (email in the body); pausing by email resolves the lead id and uses the documented pause route; unsubscribe-from-campaign uses the documented `DELETE`; "not interested" uses the documented lowercase `notinterested` path; deleted the unused `getActivity` (its `GET /activities/{id}` route isn't documented). MCP: `get_lemlist_lead`, `list_lemlist_tasks`, `pause_lemlist_lead`, `resume_lemlist_lead`, `set_lemlist_lead_interest`, `create_lemlist_task`, `complete_lemlist_task`. **Deferred:** importing a CRM filter into a campaign (needs phase 7's CRM filters), voice-message audio upload (a file upload), account-wide interest endpoints (the campaign-scoped ones are used) |
| 5 | Inbox ✅ (2026-10-24) | inbox | The **conversation** across email, LinkedIn, WhatsApp and SMS is shown in each lead's Lemlist card and on a new **Lemlist inbox** page (`/o/replies/lemlist`), which lists each sender's conversations, opens them inline and links from Replies. Reading never marks anything as read in lemlist. Bodies are shown as plain text; lemlist's HTML is never injected. **Sending** on any channel needs Manager: you pick the sender and their mailbox, WhatsApp account or SMS number, and a confirmation shows the exact sender, recipient and subject before it goes. Email can reply in the person's last thread. Every send is audited. Drafts: save, open and discard, owned by the lemlist user whose email matches yours. Labels: create, add and remove. MCP: `list_lemlist_inbox`, `get_lemlist_conversation`, `send_lemlist_message` (Manager). **Deferred:** attachments on drafts and emails (they need file hosting) |
| 6 | Compliance & deliverability ✅ (2026-10-24) | unsubscribes, deliverability-alerts, lemwarm, email-accounts, sender-picture | **Do Not Contact sync in both directions:** lemlist unsubscribes already flag the lead (phase 0). Now a lead *newly* flagged Do Not Contact in this CRM (manual edit or call disposition) has its email and phone added to lemlist's team-wide unsubscribe list, best-effort and never echoed back to lemlist; clearing the flag doesn't re-subscribe. **Unsubscribes page** (`/o/admin/integrations/lemlist/unsubscribes`): check a value; unsubscribe one or many emails, domains, LinkedIn URLs or phone numbers (Manager); re-subscribe (Admin, and refused for values the person unsubscribed themselves or that were flagged as abuse); CSV export (Admin, protected against spreadsheet formulas). A lead's Lemlist card shows their contact-level do-not-contact with set (Manager) and clear (Admin). **Deliverability page** (`/o/admin/integrations/lemlist/deliverability`): open incidents, warmup problems, lemwarm per mailbox (start/pause and settings, Manager), alert rules (create and toggle, Manager; delete, Admin), sender pictures with sync. MCP: `check_lemlist_unsubscribe`, `unsubscribe_in_lemlist` (Manager). **Deliberately not built:** connecting, testing and disconnecting mailboxes (email-accounts), because it means SMTP/IMAP passwords passing through this app; that stays in lemlist. **Superseded, unused:** the legacy `/unsubscribes` and `/unsubs/export` routes (the `/v2/unsubscribes` ones replace them) |
| 7 | Lemlist CRM objects ✅ (2026-10-24) | contacts, companies, fields, crm | **Lemlist contacts and companies pages** (`/o/lemlist`, `/o/lemlist/companies`): search, filter by list, contacts not in any campaign, paging. Multi-select to add to or remove from static lists, create lists, push to the connected HubSpot/Salesforce/Pipedrive ("Create in CRM" or "Search & connect", Manager), and merge (Admin, up to 10). A detail panel shows fields, campaigns, notes (add, Member) and the CRM sync log, with delete (Admin). List CSV export (Admin). **Explicit copies only:** "Create CRM lead" on a lemlist contact (skipped if a lead with that email exists) and "Copy to lemlist contacts" on a lead's Lemlist card (`fillEmptyOnly`, never overwrites lemlist data). **Fields page** (`/o/lemlist/fields`): default, custom and CRM-synced fields; create, edit and delete custom fields (Admin). Campaign pages can link a CRM filter for recurring import ("Import from CRM", Manager; the phase 4 deferral). MCP: `search_lemlist_contacts`, `get_lemlist_contact`, `add_lemlist_note`. **Open decision:** the default is no automatic sync between lemlist contacts/companies and this CRM's leads/accounts. Deciding which system wins for each field is still yours; account ↔ company copies aren't built until then |
| 8 | Prospecting & enrichment ✅ (2026-10-24) | people-database, enrich, enrichment-providers, enrichment-waterfalls, contact-sourcing, watch-list | **Prospect page** (`/o/prospect`): search lemlist's People and Companies database with a filter builder (filters from `GET /database/filters`); start from saved searches and personas; save new ones (Member; delete, Admin). Selected people can be added to lemlist contacts or created as CRM leads (Member), or have their emails found (Manager, spends credits). CSV export up to 1000 rows (Admin). **Enrichment** (find email, find phone, verify, LinkedIn data) on the Prospect page and in each lead's Lemlist card, with "Save to this lead": Manager, behind a confirmation that shows credits left; results are polled until lemlist finishes. **Enrichment settings** (`/o/admin/integrations/lemlist/enrichment`): providers, and email/phone waterfall order and on/off with reset (Admin). **AI contact sourcing** in each lemlist company's panel: find the buying committee (Manager, credits), then add recommended people as contacts. **Signals page** (`/o/signals`): Signal Agents (create, activate or pause: Manager; delete: Admin) and their signals, marked handled or ignored (Member). Campaign pages get **signal triggers**: lemlist can't read a campaign's current triggers, so the card says so until the first change returns the real list. New sidebar group "Lemlist": Prospect, Signals, Lemlist contacts. MCP: `search_people_database`, `get_enrichment`, `list_signals`, `enrich_person` (Manager), `mark_signals`. **Deliberately not built:** connecting an enrichment provider, because it means pasting that provider's API key through this app (that stays in lemlist). Pushing external signals and monitoring CRM lists exist in the client and tests, but have no screen yet |

Each phase also adds the matching MCP tools, so agents get the same features as the UI.

## Endpoint coverage

Status is "✅" with the phase that added it, or the reason the endpoint isn't used.

### activities — phase 1

| Method | Path | Endpoint | Status |
|---|---|---|---|
| DELETE | `/activities/{activityId}/recording-transcript` | Delete Activity Recording & Transcript | deferred — no screen yet |
| GET | `/activities` | Get Many Activities | ✅ phase 1 |

### campaigns — phase 2

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/campaigns/{campaignId}/triggers/watch-lists` | Add Signal Agent Trigger | ✅ phase 8 |
| POST | `/campaigns` | Create Campaign | ✅ phase 2 |
| POST | `/campaigns/{campaignId}/duplicate` | Duplicate Campaign | ✅ phase 2 |
| GET | `/campaigns/{campaignId}/export/leads` | Export Campaign Leads (legacy) | deferred — async CSV export flow |
| GET | `/v2/campaigns/{campaignId}/export/leads` | Export Campaign Leads | deferred — async CSV export flow |
| POST | `/v2/campaigns/stats/batch` | Get Batch Campaign Stats | ✅ phase 2 |
| GET | `/campaigns/{campaignId}` | Get Campaign | ✅ phase 2 |
| GET | `/campaigns/{campaignId}/export/{exportId}/status` | Get Campaign Export Status | deferred — async CSV export flow |
| GET | `/campaigns/reports` | Get Campaign Reports | deferred — stats cover it |
| GET | `/v2/campaigns/{campaignId}/stats` | Get Campaign Stats | ✅ used today |
| GET | `/campaigns/{campaignId}/statutes` | Get Campaign Statutes | ✅ phase 2 |
| GET | `/campaigns` | Get Many Campaigns | ✅ used today |
| POST | `/campaigns/{campaignId}/pause` | Pause Campaign | ✅ phase 2 |
| DELETE | `/campaigns/{campaignId}/triggers/watch-lists/{watchListId}` | Remove Signal Agent Trigger | ✅ phase 8 |
| PUT | `/campaigns/{campaignId}/export/{exportId}/email/{email}` | Set Email for Campaign Export Notification | deferred — async CSV export flow |
| POST | `/campaigns/{campaignId}/steps/{stepId}/skip` | Skip Step for Everyone | ✅ phase 3 |
| POST | `/campaigns/{campaignId}/steps/{stepId}/skip-for-leads` | Skip Step for Leads | ✅ phase 4 |
| POST | `/campaigns/{campaignId}/start` | Start Campaign | ✅ phase 2 |
| GET | `/campaigns/{campaignId}/export/start` | Start Campaign Stats Export | deferred — async CSV export flow |
| PATCH | `/campaigns/{campaignId}` | Update Campaign | ✅ phase 2 |

### companies — phase 7

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/companies/crm/create` | Create Companies in the CRM | ✅ phase 7 |
| POST | `/companies/lists` | Create Company List | ✅ phase 7 |
| POST | `/companies/{companyId}/notes` | Create Company Note | ✅ phase 7 |
| DELETE | `/companies/{companyId}` | Delete Company | ✅ phase 7 |
| GET | `/companies/{companyId}` | Get Company | ✅ phase 7 |
| GET | `/companies/lists` | Get Company Lists | ✅ phase 7 |
| GET | `/companies/{companyId}/notes` | Get Company Notes | ✅ phase 7 |
| GET | `/companies` | Get Many Companies | ✅ phase 7 |
| POST | `/companies/lists/{listId}/entities` | Add or Remove Companies in a List | ✅ phase 7 |
| POST | `/companies/merge` | Merge Companies | ✅ phase 7 |
| POST | `/companies/crm/search-and-connect` | Search & Connect Companies in the CRM | ✅ phase 7 |
| POST | `/companies` | Add and update company | ✅ phase 7 |

### contact-sourcing — phase 8

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/contact-sourcing/contacts` | Add a Sourced Contact | ✅ phase 8 |
| GET | `/contact-sourcing` | Get Contact Sourcing Run | ✅ phase 8 |
| POST | `/contact-sourcing` | Run Contact Sourcing | ✅ phase 8 |

### contacts — phase 7

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/contacts/lists` | Create Contact List | ✅ phase 7 |
| POST | `/contacts/{idOrEmail}/notes` | Create Contact Note | ✅ phase 7 |
| POST | `/contacts/crm/create` | Create Contacts in the CRM | ✅ phase 7 |
| DELETE | `/contacts/{idOrEmail}` | Delete Contact | ✅ phase 7 |
| GET | `/contacts/export` | Export Contact List | ✅ phase 7 |
| GET | `/contacts/{idOrEmail}` | Get Contact | ✅ phase 7 |
| GET | `/contacts/lists` | Get Contact Lists | ✅ phase 7 |
| GET | `/contacts/{idOrEmail}/notes` | Get Contact Notes | ✅ phase 7 |
| GET | `/contacts` | Get Many Contacts | ✅ phase 7 |
| POST | `/contacts/lists/{listId}/entities` | Add or Remove Contacts in a List | ✅ phase 7 |
| POST | `/contacts/merge` | Merge Contacts | ✅ phase 7 |
| POST | `/contacts/crm/search-and-connect` | Search & Connect Contacts in the CRM | ✅ phase 7 |
| POST | `/contacts` | Add and update contact | ✅ phase 7 |

### crm — phase 7

| Method | Path | Endpoint | Status |
|---|---|---|---|
| GET | `/crm/filters` | Get CRM Filters | ✅ phase 7 |
| GET | `/v2/crm/logs` | Get CRM Logs | ✅ phase 7 |
| GET | `/team/crmUsers` | Get Team CRM Users | ✅ phase 7 |

### deliverability-alerts — phase 6

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/deliverability/alerts` | Create Deliverability Alert | ✅ phase 6 |
| DELETE | `/deliverability/alerts/{alertId}` | Delete Deliverability Alert | ✅ phase 6 |
| GET | `/deliverability/alerts/{alertId}` | Get Deliverability Alert | ✅ phase 6 |
| GET | `/deliverability/alerts` | List Deliverability Alerts | ✅ phase 6 |
| GET | `/deliverability/incidents` | List Deliverability Incidents | ✅ phase 6 |
| PATCH | `/deliverability/alerts/{alertId}` | Update Deliverability Alert | ✅ phase 6 |

### email-accounts — phase 6

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/user/email-accounts` | Connect Email Account | not built — SMTP/IMAP passwords would pass through the app |
| DELETE | `/user/email-accounts/{emailAccountId}` | Disconnect Email Account | not built — mailbox management stays in lemlist |
| POST | `/user/email-accounts/{emailAccountId}/test` | Test Email Account | not built — mailbox management stays in lemlist |

### enrich — phase 8

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/v2/enrichments/bulk` | Bulk Enrich Data | ✅ phase 8 |
| POST | `/enrich` | Enrich Data | ✅ phase 8 |
| POST | `/leads/{leadId}/enrich` | Enrich Lead | ✅ phase 8 |
| GET | `/enrich/{enrichId}` | Get Enrichment Result | ✅ phase 8 |

### enrichment-providers — phase 8

| Method | Path | Endpoint | Status |
|---|---|---|---|
| PUT | `/v2/enrichments/providers/{providerId}/connection` | Connect Provider | not built — provider API keys would pass through the app |
| DELETE | `/v2/enrichments/providers/{providerId}/connection` | Disconnect Provider | ✅ phase 8 |
| GET | `/v2/enrichments/providers` | List Enrichment Providers | ✅ phase 8 |

### enrichment-waterfalls — phase 8

| Method | Path | Endpoint | Status |
|---|---|---|---|
| GET | `/v2/enrichments/waterfalls/{waterfallId}` | Get Enrichment Waterfall | ✅ phase 8 |
| GET | `/v2/enrichments/waterfalls` | List Enrichment Waterfalls | ✅ phase 8 |
| PUT | `/v2/enrichments/waterfalls/{waterfallId}/reset` | Reset Enrichment Waterfall | ✅ phase 8 |
| PATCH | `/v2/enrichments/waterfalls/{waterfallId}` | Update Enrichment Waterfall | ✅ phase 8 |

### fields — phase 7

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/fields` | Create or Update Field | ✅ phase 7 |
| DELETE | `/fields/{entity}/{name}` | Delete Field | ✅ phase 7 |
| GET | `/fields` | List Fields | ✅ phase 7 |

### inbox — phase 5

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/inbox/conversations/labels/{contactId}` | Attach Labels to Conversations | ✅ phase 5 |
| POST | `/inbox/{contactId}/drafts` | Create Draft | ✅ phase 5 |
| POST | `/inbox/labels` | Create Label | ✅ phase 5 |
| DELETE | `/inbox/{contactId}/drafts/{draftId}` | Delete Draft | ✅ phase 5 |
| GET | `/inbox/{contactId}` | Get Contact Messages | ✅ phase 5 |
| GET | `/inbox/{contactId}/drafts/{draftId}` | Get Draft | ✅ phase 5 |
| GET | `/inbox/labels/{labelId}` | Get Label | ✅ phase 5 |
| GET | `/inbox` | Get Many Inboxes | ✅ phase 5 |
| GET | `/inbox/labels` | Get Many Labels | ✅ phase 5 |
| GET | `/inbox/{contactId}/drafts` | List Drafts | ✅ phase 5 |
| DELETE | `/inbox/conversations/labels/{contactId}` | Remove Labels from Conversation | ✅ phase 5 |
| POST | `/inbox/email` | Send Email | ✅ phase 5 |
| POST | `/inbox/linkedin` | Send LinkedIn Message | ✅ phase 5 |
| POST | `/inbox/sms` | Send SMS Message | ✅ phase 5 |
| POST | `/inbox/whatsapp` | Send WhatsApp Message | ✅ phase 5 |
| PATCH | `/inbox/{contactId}/drafts/{draftId}` | Update Draft | ✅ phase 5 |

### leads — phase 4

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/leads/{leadId}/variables` | Add Custom Variables on Leads | ✅ phase 4 |
| POST | `/campaigns/{campaignId}/leads/` | Create Lead in Campaign | ✅ phase 4 |
| DELETE | `/campaigns/{campaignId}/leads/{leadId}` | Delete or Unsubscribe Lead | ✅ phase 4 |
| DELETE | `/leads/{leadId}/variables` | Erase Values of Custom Variables on a Lead | ✅ phase 4 |
| GET | `/campaigns/{campaignId}/leads/` | Get Campaign Leads | ✅ phase 4 |
| GET | `/leads/{email}` | Get Lead by Email | ✅ phase 4 |
| GET | `/leads` | Get Lead by Email or ID | ✅ phase 4 |
| POST | `/campaigns/{campaignId}/leads/import` | Import Leads from CRM | ✅ phase 7 |
| POST | `/leads/review/{leadId}` | Launch Lead | ✅ phase 4 |
| POST | `/leads/interested/{leadIdOrEmail}` | Mark Lead as Interested | not needed — campaign-scoped version used |
| POST | `/campaigns/{campaignId}/leads/{leadIdOrEmail}/interested` | Mark Lead as Interested in Campaign | ✅ phase 4 |
| POST | `/leads/notinterested/{leadIdOrEmail}` | Mark Lead as Not Interested | not needed — campaign-scoped version used |
| POST | `/campaigns/{campaignId}/leads/{leadIdOrEmail}/notinterested` | Mark Lead as Not Interested in Campaign | ✅ phase 4 |
| POST | `/leads/pause/{leadId}` | Pause Lead | ✅ phase 4 |
| PUT | `/campaigns/{campaignId}/leads/{leadIdOrEmail}/steps/{stepId}/personalization` | Personalize Step for Lead | ✅ phase 4 |
| DELETE | `/campaigns/{campaignId}/leads/{leadIdOrEmail}/steps/{stepId}/personalization` | Reset Step Personalization for Lead | ✅ phase 4 |
| POST | `/leads/start/{leadId}` | Resume Paused Lead | ✅ phase 4 |
| POST | `/campaigns/{campaignId}/leads/{leadIdOrEmail}/steps/{stepId}/skip` | Skip Step for Lead | superseded — skip-for-leads used |
| DELETE | `/campaigns/{campaignId}/leads/{email}` | Unsubscribe Lead from Campaign | ✅ phase 4 |
| PATCH | `/campaigns/{campaignId}/leads/{leadId}` | Update Lead in a Campaign | ✅ phase 4 |
| PATCH | `/leads/{leadId}/variables` | Update Values of Custom Variables of a Lead | ✅ phase 4 |
| POST | `/leads/audio` | Upload Audio for Voice Message Step | deferred — file upload |

### lemwarm — phase 6

| Method | Path | Endpoint | Status |
|---|---|---|---|
| GET | `/lemwarm/{userMailboxId}/settings` | Get lemwarm Settings | ✅ phase 6 |
| GET | `/lemwarm/errors` | Get warmup errors | ✅ phase 6 |
| POST | `/lemwarm/{userMailboxId}/pause` | Pause lemwarm | ✅ phase 6 |
| POST | `/lemwarm/{userMailboxId}/start` | Start lemwarm | ✅ phase 6 |
| PATCH | `/lemwarm/{userMailboxId}/settings` | Update lemwarm Settings | ✅ phase 6 |

### message-templates — phase 3

| Method | Path | Endpoint | Status |
|---|---|---|---|
| GET | `/message-templates/{templateId}` | Get Message Template | ✅ phase 3 |
| GET | `/message-templates/tags` | List Message Template Tags | ✅ phase 3 |
| GET | `/message-templates` | List Message Templates | ✅ phase 3 |

### people-database — phase 8

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/database/personas` | Create Persona | ✅ phase 8 |
| POST | `/database/saved-searches` | Create Saved Search | ✅ phase 8 |
| DELETE | `/database/personas/{personaId}` | Delete Persona | ✅ phase 8 |
| DELETE | `/database/saved-searches/{savedSearchId}` | Delete Saved Search | ✅ phase 8 |
| GET | `/database/companies/export` | Export Companies database | ✅ phase 8 |
| GET | `/database/people/export` | Export People database | ✅ phase 8 |
| GET | `/database/filters` | Get Database Filters | ✅ phase 8 |
| GET | `/database/saved-searches/{savedSearchId}` | Get Saved Search | ✅ phase 8 |
| GET | `/database/personas` | List Personas | ✅ phase 8 |
| GET | `/database/saved-searches` | List Saved Searches | ✅ phase 8 |
| POST | `/database/companies` | Search Companies Database | ✅ phase 8 |
| POST | `/database/people` | Search People database | ✅ phase 8 |
| PATCH | `/database/saved-searches/{savedSearchId}` | Update Saved Search | ✅ phase 8 |

### schedules — phase 2

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/campaigns/{campaignId}/schedules/{scheduleId}` | Associate Schedule with Campaign | ✅ phase 2 |
| POST | `/schedules` | Create Schedule | ✅ phase 2 |
| DELETE | `/schedules/{scheduleId}` | Delete Schedule | deferred — no delete in the editor yet |
| GET | `/campaigns/{campaignId}/schedules/` | Get Campaign Schedules | ✅ phase 2 |
| GET | `/schedules` | Get Many Schedules | ✅ phase 2 |
| GET | `/schedules/{scheduleId}` | Get Schedule | not needed — lists return full schedules |
| PATCH | `/schedules/{scheduleId}` | Update Schedule | ✅ phase 2 |

### sender-picture — phase 6

| Method | Path | Endpoint | Status |
|---|---|---|---|
| GET | `/sender-picture/mailboxes` | Get Sender Picture Status | ✅ phase 6 |
| POST | `/sender-picture/sync` | Sync Sender Picture | ✅ phase 6 |

### senders — phase 2

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/campaigns/{campaignId}/senders` | Add Campaign Senders | ✅ phase 2 |
| GET | `/campaigns/{campaignId}/senders` | Get Campaign Senders | not needed — GET /senders?campaignId carries the pool |
| GET | `/senders` | List Senders | ✅ phase 4 |
| DELETE | `/campaigns/{campaignId}/senders/{userId}` | Remove Campaign Sender | ✅ phase 2 |
| PUT | `/campaigns/{campaignId}/senders` | Replace Campaign Senders | not needed — add/remove/channel edits used |
| PATCH | `/campaigns/{campaignId}/senders/{userId}` | Update Campaign Sender Channels | ✅ phase 2 |

### sequences — phase 3

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/sequences/{sequenceId}/steps/{stepId}/branches` | Add Condition Branch | lemlist closed beta (403) |
| POST | `/sequences/{sequenceId}/steps` | Add Step to Sequence | ✅ phase 3 |
| POST | `/sequences/{sequenceId}/steps/{stepId}/ab-test` | Create A/B Test Variant | ✅ phase 3 |
| DELETE | `/sequences/{sequenceId}/steps/{stepId}/ab-test` | Delete A/B Test Variant | ✅ phase 3 |
| DELETE | `/sequences/{sequenceId}/steps/{stepId}/branches/{branchSequenceId}` | Delete Condition Branch | ✅ phase 3 |
| DELETE | `/sequences/{sequenceId}/steps/{stepId}` | Delete Sequence Step | ✅ phase 3 |
| GET | `/sequences/{sequenceId}/steps/{stepId}/ab-test` | Get A/B Test Variant | ✅ phase 3 |
| GET | `/campaigns/{campaignId}/sequences` | Get Campaign Sequences | ✅ phase 3 |
| GET | `/sequences/{sequenceId}/steps/{stepId}/sender` | Get Step Sender | ✅ phase 3 |
| GET | `/sequences/{sequenceId}/steps/{stepId}/branches` | List Condition Branches | ✅ phase 3 |
| DELETE | `/sequences/{sequenceId}/steps/{stepId}/sender` | Remove Step Sender | ✅ phase 3 |
| PATCH | `/sequences/{sequenceId}/steps/{stepId}/branches` | Reorder Condition Branches | lemlist closed beta (403) |
| POST | `/sequences/{sequenceId}/steps/{stepId}/ab-test/winner` | Select A/B Test Winner | ✅ phase 3 |
| PUT | `/sequences/{sequenceId}/steps/{stepId}/sender` | Set Step Sender | ✅ phase 3 |
| PATCH | `/sequences/{sequenceId}/steps/{stepId}/ab-test` | Update A/B Test Variant | ✅ phase 3 |
| PATCH | `/sequences/{sequenceId}/steps/{stepId}/branches/{branchSequenceId}` | Update Condition Branch | ✅ phase 3 |
| PATCH | `/sequences/{sequenceId}/steps/{stepId}` | Update Sequence Step | ✅ phase 3 |

### snippets — phase 3

| Method | Path | Endpoint | Status |
|---|---|---|---|
| GET | `/snippets/{snippetId}` | Get Snippet | ✅ phase 3 |
| GET | `/snippets` | List Snippets | ✅ phase 3 |

### tasks — phase 4

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/tasks` | Create Task | ✅ phase 4 |
| GET | `/tasks` | Get Many Tasks | ✅ phase 4 |
| GET | `/v2/tasks` | Search Tasks | ✅ phase 4 |
| GET | `/v2/tasks/filters` | List Task Filters | ✅ phase 4 |
| POST | `/tasks/ignore` | Ignore Tasks | ✅ phase 4 |
| PATCH | `/tasks` | Update Task | ✅ phase 4 |

### team — phase 1

| Method | Path | Endpoint | Status |
|---|---|---|---|
| GET | `/team` | Get Team | ✅ phase 1 |
| GET | `/team/credits` | Get Team Credits | ✅ phase 1 |
| GET | `/team/senders` | Get Team Senders | ✅ phase 1 |

### unsubscribes — phase 6

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/unsubscribes/{email}` | Add Unsubscribe Email or Domain | superseded — /v2/unsubscribes used |
| POST | `/v2/unsubscribes/variables` | Bulk Unsubscribe Variables | ✅ phase 6 |
| DELETE | `/unsubscribes/{email}` | Delete Unsubscribe Email | superseded — /v2/unsubscribes used |
| GET | `/v2/unsubscribes/exports/contacts` | Export Unsubscribed Contacts | ✅ phase 6 |
| GET | `/v2/unsubscribes/exports/variables` | Export Unsubscribed Variables | ✅ phase 6 |
| GET | `/unsubs/export` | Export Unsubscribes | superseded — /v2/unsubscribes used |
| GET | `/v2/unsubscribes/contacts/{contactId}` | Get Contact Subscription Status | ✅ phase 6 |
| GET | `/unsubscribes` | Get Many Unsubscribes | superseded — /v2/unsubscribes used |
| GET | `/unsubscribes/{email}` | Get Unsubscribe by Email | superseded — /v2/unsubscribes used |
| GET | `/v2/unsubscribes/variables/{value}` | Get Unsubscribed Variable | ✅ phase 6 |
| GET | `/v2/unsubscribes/variables` | List Unsubscribed Variables | ✅ phase 6 |
| DELETE | `/v2/unsubscribes/contacts/{contactId}` | Re-subscribe Contact | ✅ phase 6 |
| DELETE | `/v2/unsubscribes/variables/{value}` | Re-subscribe Variable | ✅ phase 6 |
| POST | `/v2/unsubscribes/contacts/{contactId}` | Unsubscribe Contact | ✅ phase 6 |
| POST | `/v2/unsubscribes/variables/{value}` | Unsubscribe Variable | ✅ phase 6 |

### users — phase 1

| Method | Path | Endpoint | Status |
|---|---|---|---|
| GET | `/users/{userId}` | Get User | ✅ phase 1 |
| GET | `/user/channels` | Get User Channels | ✅ phase 1 |
| PATCH | `/users/{userId}/linkedin-limits` | Update User LinkedIn Limits | ✅ phase 1 |

### watch-list — phase 8

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/watchlist/crm-lists` | Monitor CRM Lists with a Signal Agent | ✅ phase 8 |
| POST | `/watchlist` | Create Signal Agent | ✅ phase 8 |
| DELETE | `/watchlist` | Delete Signal Agent | ✅ phase 8 |
| GET | `/watchlist/filter-values` | Autocomplete filter values | ✅ phase 8 |
| GET | `/watchlist/filters` | List allowed filters per signal type | ✅ phase 8 |
| GET | `/watchlist/history` | Get Signal Agent configuration history | ✅ phase 8 |
| GET | `/watchlist/library` | List available signal types | ✅ phase 8 |
| GET | `/watchlist/signals` | Get Signal Agent signals | ✅ phase 8 |
| GET | `/watchlist` | List Signal Agents | ✅ phase 8 |
| PUT | `/watchlist/signals` | Mark signals handled or ignored | ✅ phase 8 |
| POST | `/watchlist/{watchListId}/external-signals` | Push external signals | ✅ phase 8 |
| PATCH | `/watchlist` | Update Signal Agent | ✅ phase 8 |

### webhooks — phase 1

| Method | Path | Endpoint | Status |
|---|---|---|---|
| POST | `/hooks` | Add Webhook | ✅ phase 1 |
| DELETE | `/hooks/{hookId}` | Delete Webhook | ✅ phase 1 |
| GET | `/hooks` | Get Many Webhooks | ✅ phase 1 |
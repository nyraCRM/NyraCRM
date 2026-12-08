# Lemlist operation inventory

Use this as a planning inventory for the optional connector. Verify endpoint availability, scopes, plan requirements, and any superseding operation before exposing it. Prioritize lead identity, replies, suppression and task completion for the first provider-backed agent. Broader provider administration can ship independently.

### Activities

| Method | Provider path | Operation |
| --- | --- | --- |
| DELETE | `/activities/{activityId}/recording-transcript` | Delete Activity Recording & Transcript |
| GET | `/activities` | Get Many Activities |

### Campaigns

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/campaigns/{campaignId}/triggers/watch-lists` | Add Signal Agent Trigger |
| POST | `/campaigns` | Create Campaign |
| POST | `/campaigns/{campaignId}/duplicate` | Duplicate Campaign |
| GET | `/campaigns/{campaignId}/export/leads` | Export Campaign Leads (legacy) |
| GET | `/v2/campaigns/{campaignId}/export/leads` | Export Campaign Leads |
| POST | `/v2/campaigns/stats/batch` | Get Batch Campaign Stats |
| GET | `/campaigns/{campaignId}` | Get Campaign |
| GET | `/campaigns/{campaignId}/export/{exportId}/status` | Get Campaign Export Status |
| GET | `/campaigns/reports` | Get Campaign Reports |
| GET | `/v2/campaigns/{campaignId}/stats` | Get Campaign Stats |
| GET | `/campaigns/{campaignId}/statutes` | Get Campaign Statutes |
| GET | `/campaigns` | Get Many Campaigns |
| POST | `/campaigns/{campaignId}/pause` | Pause Campaign |
| DELETE | `/campaigns/{campaignId}/triggers/watch-lists/{watchListId}` | Remove Signal Agent Trigger |
| PUT | `/campaigns/{campaignId}/export/{exportId}/email/{email}` | Set Email for Campaign Export Notification |
| POST | `/campaigns/{campaignId}/steps/{stepId}/skip` | Skip Step for Everyone |
| POST | `/campaigns/{campaignId}/steps/{stepId}/skip-for-leads` | Skip Step for Leads |
| POST | `/campaigns/{campaignId}/start` | Start Campaign |
| GET | `/campaigns/{campaignId}/export/start` | Start Campaign Stats Export |
| PATCH | `/campaigns/{campaignId}` | Update Campaign |

### Companies

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/companies/crm/create` | Create Companies in the CRM |
| POST | `/companies/lists` | Create Company List |
| POST | `/companies/{companyId}/notes` | Create Company Note |
| DELETE | `/companies/{companyId}` | Delete Company |
| GET | `/companies/{companyId}` | Get Company |
| GET | `/companies/lists` | Get Company Lists |
| GET | `/companies/{companyId}/notes` | Get Company Notes |
| GET | `/companies` | Get Many Companies |
| POST | `/companies/lists/{listId}/entities` | Add or Remove Companies in a List |
| POST | `/companies/merge` | Merge Companies |
| POST | `/companies/crm/search-and-connect` | Search & Connect Companies in the CRM |
| POST | `/companies` | Add and update company |

### Contact-sourcing

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/contact-sourcing/contacts` | Add a Sourced Contact |
| GET | `/contact-sourcing` | Get Contact Sourcing Run |
| POST | `/contact-sourcing` | Run Contact Sourcing |

### Contacts

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/contacts/lists` | Create Contact List |
| POST | `/contacts/{idOrEmail}/notes` | Create Contact Note |
| POST | `/contacts/crm/create` | Create Contacts in the CRM |
| DELETE | `/contacts/{idOrEmail}` | Delete Contact |
| GET | `/contacts/export` | Export Contact List |
| GET | `/contacts/{idOrEmail}` | Get Contact |
| GET | `/contacts/lists` | Get Contact Lists |
| GET | `/contacts/{idOrEmail}/notes` | Get Contact Notes |
| GET | `/contacts` | Get Many Contacts |
| POST | `/contacts/lists/{listId}/entities` | Add or Remove Contacts in a List |
| POST | `/contacts/merge` | Merge Contacts |
| POST | `/contacts/crm/search-and-connect` | Search & Connect Contacts in the CRM |
| POST | `/contacts` | Add and update contact |

### CRM

| Method | Provider path | Operation |
| --- | --- | --- |
| GET | `/crm/filters` | Get CRM Filters |
| GET | `/v2/crm/logs` | Get CRM Logs |
| GET | `/team/crmUsers` | Get Team CRM Users |

### Deliverability-alerts

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/deliverability/alerts` | Create Deliverability Alert |
| DELETE | `/deliverability/alerts/{alertId}` | Delete Deliverability Alert |
| GET | `/deliverability/alerts/{alertId}` | Get Deliverability Alert |
| GET | `/deliverability/alerts` | List Deliverability Alerts |
| GET | `/deliverability/incidents` | List Deliverability Incidents |
| PATCH | `/deliverability/alerts/{alertId}` | Update Deliverability Alert |

### Email-accounts

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/user/email-accounts` | Connect Email Account |
| DELETE | `/user/email-accounts/{emailAccountId}` | Disconnect Email Account |
| POST | `/user/email-accounts/{emailAccountId}/test` | Test Email Account |

### Enrich

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/v2/enrichments/bulk` | Bulk Enrich Data |
| POST | `/enrich` | Enrich Data |
| POST | `/leads/{leadId}/enrich` | Enrich Lead |
| GET | `/enrich/{enrichId}` | Get Enrichment Result |

### Enrichment-providers

| Method | Provider path | Operation |
| --- | --- | --- |
| PUT | `/v2/enrichments/providers/{providerId}/connection` | Connect Provider |
| DELETE | `/v2/enrichments/providers/{providerId}/connection` | Disconnect Provider |
| GET | `/v2/enrichments/providers` | List Enrichment Providers |

### Enrichment-waterfalls

| Method | Provider path | Operation |
| --- | --- | --- |
| GET | `/v2/enrichments/waterfalls/{waterfallId}` | Get Enrichment Waterfall |
| GET | `/v2/enrichments/waterfalls` | List Enrichment Waterfalls |
| PUT | `/v2/enrichments/waterfalls/{waterfallId}/reset` | Reset Enrichment Waterfall |
| PATCH | `/v2/enrichments/waterfalls/{waterfallId}` | Update Enrichment Waterfall |

### Fields

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/fields` | Create or Update Field |
| DELETE | `/fields/{entity}/{name}` | Delete Field |
| GET | `/fields` | List Fields |

### Inbox

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/inbox/conversations/labels/{contactId}` | Attach Labels to Conversations |
| POST | `/inbox/{contactId}/drafts` | Create Draft |
| POST | `/inbox/labels` | Create Label |
| DELETE | `/inbox/{contactId}/drafts/{draftId}` | Delete Draft |
| GET | `/inbox/{contactId}` | Get Contact Messages |
| GET | `/inbox/{contactId}/drafts/{draftId}` | Get Draft |
| GET | `/inbox/labels/{labelId}` | Get Label |
| GET | `/inbox` | Get Many Inboxes |
| GET | `/inbox/labels` | Get Many Labels |
| GET | `/inbox/{contactId}/drafts` | List Drafts |
| DELETE | `/inbox/conversations/labels/{contactId}` | Remove Labels from Conversation |
| POST | `/inbox/email` | Send Email |
| POST | `/inbox/linkedin` | Send LinkedIn Message |
| POST | `/inbox/sms` | Send SMS Message |
| POST | `/inbox/whatsapp` | Send WhatsApp Message |
| PATCH | `/inbox/{contactId}/drafts/{draftId}` | Update Draft |

### Leads

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/leads/{leadId}/variables` | Add Custom Variables on Leads |
| POST | `/campaigns/{campaignId}/leads/` | Create Lead in Campaign |
| DELETE | `/campaigns/{campaignId}/leads/{leadId}` | Delete or Unsubscribe Lead |
| DELETE | `/leads/{leadId}/variables` | Erase Values of Custom Variables on a Lead |
| GET | `/campaigns/{campaignId}/leads/` | Get Campaign Leads |
| GET | `/leads/{email}` | Get Lead by Email |
| GET | `/leads` | Get Lead by Email or ID |
| POST | `/campaigns/{campaignId}/leads/import` | Import Leads from CRM |
| POST | `/leads/review/{leadId}` | Launch Lead |
| POST | `/leads/interested/{leadIdOrEmail}` | Mark Lead as Interested |
| POST | `/campaigns/{campaignId}/leads/{leadIdOrEmail}/interested` | Mark Lead as Interested in Campaign |
| POST | `/leads/notinterested/{leadIdOrEmail}` | Mark Lead as Not Interested |
| POST | `/campaigns/{campaignId}/leads/{leadIdOrEmail}/notinterested` | Mark Lead as Not Interested in Campaign |
| POST | `/leads/pause/{leadId}` | Pause Lead |
| PUT | `/campaigns/{campaignId}/leads/{leadIdOrEmail}/steps/{stepId}/personalization` | Personalize Step for Lead |
| DELETE | `/campaigns/{campaignId}/leads/{leadIdOrEmail}/steps/{stepId}/personalization` | Reset Step Personalization for Lead |
| POST | `/leads/start/{leadId}` | Resume Paused Lead |
| POST | `/campaigns/{campaignId}/leads/{leadIdOrEmail}/steps/{stepId}/skip` | Skip Step for Lead (superseded — skip-for-leads used) |
| DELETE | `/campaigns/{campaignId}/leads/{email}` | Unsubscribe Lead from Campaign |
| PATCH | `/campaigns/{campaignId}/leads/{leadId}` | Update Lead in a Campaign |
| PATCH | `/leads/{leadId}/variables` | Update Values of Custom Variables of a Lead |
| POST | `/leads/audio` | Upload Audio for Voice Message Step |

### Lemwarm

| Method | Provider path | Operation |
| --- | --- | --- |
| GET | `/lemwarm/{userMailboxId}/settings` | Get lemwarm Settings |
| GET | `/lemwarm/errors` | Get warmup errors |
| POST | `/lemwarm/{userMailboxId}/pause` | Pause lemwarm |
| POST | `/lemwarm/{userMailboxId}/start` | Start lemwarm |
| PATCH | `/lemwarm/{userMailboxId}/settings` | Update lemwarm Settings |

### Message-templates

| Method | Provider path | Operation |
| --- | --- | --- |
| GET | `/message-templates/{templateId}` | Get Message Template |
| GET | `/message-templates/tags` | List Message Template Tags |
| GET | `/message-templates` | List Message Templates |

### People-database

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/database/personas` | Create Persona |
| POST | `/database/saved-searches` | Create Saved Search |
| DELETE | `/database/personas/{personaId}` | Delete Persona |
| DELETE | `/database/saved-searches/{savedSearchId}` | Delete Saved Search |
| GET | `/database/companies/export` | Export Companies database |
| GET | `/database/people/export` | Export People database |
| GET | `/database/filters` | Get Database Filters |
| GET | `/database/saved-searches/{savedSearchId}` | Get Saved Search |
| GET | `/database/personas` | List Personas |
| GET | `/database/saved-searches` | List Saved Searches |
| POST | `/database/companies` | Search Companies Database |
| POST | `/database/people` | Search People database |
| PATCH | `/database/saved-searches/{savedSearchId}` | Update Saved Search |

### Schedules

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/campaigns/{campaignId}/schedules/{scheduleId}` | Associate Schedule with Campaign |
| POST | `/schedules` | Create Schedule |
| DELETE | `/schedules/{scheduleId}` | Delete Schedule |
| GET | `/campaigns/{campaignId}/schedules/` | Get Campaign Schedules |
| GET | `/schedules` | Get Many Schedules |
| GET | `/schedules/{scheduleId}` | Get Schedule |
| PATCH | `/schedules/{scheduleId}` | Update Schedule |

### Sender-picture

| Method | Provider path | Operation |
| --- | --- | --- |
| GET | `/sender-picture/mailboxes` | Get Sender Picture Status |
| POST | `/sender-picture/sync` | Sync Sender Picture |

### Senders

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/campaigns/{campaignId}/senders` | Add Campaign Senders |
| GET | `/campaigns/{campaignId}/senders` | Get Campaign Senders |
| GET | `/senders` | List Senders |
| DELETE | `/campaigns/{campaignId}/senders/{userId}` | Remove Campaign Sender |
| PUT | `/campaigns/{campaignId}/senders` | Replace Campaign Senders |
| PATCH | `/campaigns/{campaignId}/senders/{userId}` | Update Campaign Sender Channels |

### Sequences

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/sequences/{sequenceId}/steps/{stepId}/branches` | Add Condition Branch |
| POST | `/sequences/{sequenceId}/steps` | Add Step to Sequence |
| POST | `/sequences/{sequenceId}/steps/{stepId}/ab-test` | Create A/B Test Variant |
| DELETE | `/sequences/{sequenceId}/steps/{stepId}/ab-test` | Delete A/B Test Variant |
| DELETE | `/sequences/{sequenceId}/steps/{stepId}/branches/{branchSequenceId}` | Delete Condition Branch |
| DELETE | `/sequences/{sequenceId}/steps/{stepId}` | Delete Sequence Step |
| GET | `/sequences/{sequenceId}/steps/{stepId}/ab-test` | Get A/B Test Variant |
| GET | `/campaigns/{campaignId}/sequences` | Get Campaign Sequences |
| GET | `/sequences/{sequenceId}/steps/{stepId}/sender` | Get Step Sender |
| GET | `/sequences/{sequenceId}/steps/{stepId}/branches` | List Condition Branches |
| DELETE | `/sequences/{sequenceId}/steps/{stepId}/sender` | Remove Step Sender |
| PATCH | `/sequences/{sequenceId}/steps/{stepId}/branches` | Reorder Condition Branches |
| POST | `/sequences/{sequenceId}/steps/{stepId}/ab-test/winner` | Select A/B Test Winner |
| PUT | `/sequences/{sequenceId}/steps/{stepId}/sender` | Set Step Sender |
| PATCH | `/sequences/{sequenceId}/steps/{stepId}/ab-test` | Update A/B Test Variant |
| PATCH | `/sequences/{sequenceId}/steps/{stepId}/branches/{branchSequenceId}` | Update Condition Branch |
| PATCH | `/sequences/{sequenceId}/steps/{stepId}` | Update Sequence Step |

### Snippets

| Method | Provider path | Operation |
| --- | --- | --- |
| GET | `/snippets/{snippetId}` | Get Snippet |
| GET | `/snippets` | List Snippets |

### Tasks

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/tasks` | Create Task |
| GET | `/tasks` | Get Many Tasks |
| GET | `/v2/tasks` | Search Tasks |
| GET | `/v2/tasks/filters` | List Task Filters |
| POST | `/tasks/ignore` | Ignore Tasks |
| PATCH | `/tasks` | Update Task |

### Team

| Method | Provider path | Operation |
| --- | --- | --- |
| GET | `/team` | Get Team |
| GET | `/team/credits` | Get Team Credits |
| GET | `/team/senders` | Get Team Senders |

### Unsubscribes

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/unsubscribes/{email}` | Add Unsubscribe Email or Domain (superseded — /v2/unsubscribes used) |
| POST | `/v2/unsubscribes/variables` | Bulk Unsubscribe Variables |
| DELETE | `/unsubscribes/{email}` | Delete Unsubscribe Email (superseded — /v2/unsubscribes used) |
| GET | `/v2/unsubscribes/exports/contacts` | Export Unsubscribed Contacts |
| GET | `/v2/unsubscribes/exports/variables` | Export Unsubscribed Variables |
| GET | `/unsubs/export` | Export Unsubscribes (superseded — /v2/unsubscribes used) |
| GET | `/v2/unsubscribes/contacts/{contactId}` | Get Contact Subscription Status |
| GET | `/unsubscribes` | Get Many Unsubscribes (superseded — /v2/unsubscribes used) |
| GET | `/unsubscribes/{email}` | Get Unsubscribe by Email (superseded — /v2/unsubscribes used) |
| GET | `/v2/unsubscribes/variables/{value}` | Get Unsubscribed Variable |
| GET | `/v2/unsubscribes/variables` | List Unsubscribed Variables |
| DELETE | `/v2/unsubscribes/contacts/{contactId}` | Re-subscribe Contact |
| DELETE | `/v2/unsubscribes/variables/{value}` | Re-subscribe Variable |
| POST | `/v2/unsubscribes/contacts/{contactId}` | Unsubscribe Contact |
| POST | `/v2/unsubscribes/variables/{value}` | Unsubscribe Variable |

### Users

| Method | Provider path | Operation |
| --- | --- | --- |
| GET | `/users/{userId}` | Get User |
| GET | `/user/channels` | Get User Channels |
| PATCH | `/users/{userId}/linkedin-limits` | Update User LinkedIn Limits |

### Watch-list

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/watchlist/crm-lists` | Monitor CRM Lists with a Signal Agent |
| POST | `/watchlist` | Create Signal Agent |
| DELETE | `/watchlist` | Delete Signal Agent |
| GET | `/watchlist/filter-values` | Autocomplete filter values |
| GET | `/watchlist/filters` | List allowed filters per signal type |
| GET | `/watchlist/history` | Get Signal Agent configuration history |
| GET | `/watchlist/library` | List available signal types |
| GET | `/watchlist/signals` | Get Signal Agent signals |
| GET | `/watchlist` | List Signal Agents |
| PUT | `/watchlist/signals` | Mark signals handled or ignored |
| POST | `/watchlist/{watchListId}/external-signals` | Push external signals |
| PATCH | `/watchlist` | Update Signal Agent |

### Webhooks

| Method | Provider path | Operation |
| --- | --- | --- |
| POST | `/hooks` | Add Webhook |
| DELETE | `/hooks/{hookId}` | Delete Webhook |
| GET | `/hooks` | Get Many Webhooks |

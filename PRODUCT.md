# Nyra CRM

<!-- impeccable:product-schema 1 -->

Product and implementation specification · Draft

Use the first workflow as the release boundary. Later sections specify capabilities to design and test as the product expands. Provider operations are candidates for verification during integration development.

[Core records](#core-records) · [Agent catalog](#agent-catalog-and-execution) · [Sales workflows](#sales-workflows) · [Communications](#communications) · [Administration](#administration-and-automation) · [Deployment](#deployment-and-operations) · [Record dictionary](#record-dictionary) · [MCP tools](#mcp-tool-contracts) · [Provider operations](docs/lemlist-operation-inventory.md)

## Platform

web

## Stack

Build the web application in Next.js and TypeScript. Use PostgreSQL for persistent CRM data and Drizzle for schema definitions, queries, and versioned migrations. Each team should be able to deploy a copy on Vercel, connect its database, run migrations, and create its first workspace owner. Connecting an AI provider or sales tool is optional during setup. Use fictional records for examples and onboarding.

The interface and the hosted Model Context Protocol (MCP) endpoint call the same application functions. Those functions resolve the acting user and workspace, validate the requested change, and record the result. Persist agent runs and follow-up dates in PostgreSQL so closing the browser does not lose work. For scheduled jobs, the deployment guide will need to specify how due work is triggered and retried.

## Users

- **Solo founders running sales.** A founder returns to the CRM between other responsibilities. They need to see whom they promised to follow up with, recover the context quickly, and take the next step themselves or delegate it to their coding agent.
- **Small go-to-market teams.** Several people may work the same account. Each needs to know who owns a lead, what happened last, and who is expected to act next. A teammate picking up a deal should be able to reconstruct the handoff from its history.

## Product Purpose

Build an open-source CRM where people and their agents can carry a sales relationship from first contact through qualification and into the pipeline. A founder should get value by entering one lead manually. A team connecting an MCP client should gain another way to work on those same records.

## First workflow and release test

### Core records

| Record | What it represents |
| --- | --- |
| Workspace | A founder or team and its members, CRM records, settings, and connected services. |
| Lead | A prospect being qualified. Capture the person or company, owner, source, status, qualification notes, and next action as they become known. |
| Account and contact | The company and the person involved in a sales relationship. Reuse an existing match during conversion. Ask the user to resolve ambiguous matches. |
| Opportunity | A qualified deal linked to its account, relevant contacts, owner, stage, and originating lead. Amount and expected close date can be added when known. |
| Activity and task | An activity records what happened, when, and who acted. A task records work still owed, its owner, due date, and completion state. |

### Lead conversion

**Proposed first milestone:** capture a lead, qualify it, schedule a follow-up, and convert it into an opportunity.

1. A founder creates a lead with a name, company, and a note about their first conversation. A team can assign the lead to a rep.
2. The owner records why the lead is qualified and schedules a dated follow-up. Their work queue shows the lead, the reason to act, and the due date.
3. When the conversation becomes a deal, the owner converts the lead. The opportunity retains the relationship, owner, notes, and outstanding follow-up.
4. A teammate opens the opportunity and can see who qualified the lead, what was promised, and which changes came from an agent.

Exercise the workflow once through the UI and once through an MCP client using equivalent permissions. Both paths should produce the same business outcome, enforce the same validation, and leave an attributable history. Retrying the conversion should return the existing opportunity. A founder should be able to complete the UI path before connecting any AI service.

## Agent catalog and execution

The CRM will include free GTM and lead-management agents and support user-defined agents. A **catalog listing** describes a job someone can delegate. An **execution option** determines what runs it. A **service connection** grants access to a third-party tool the job requires. Users should see all three before enabling an agent.

### Marketplace categories

| Job | What a rep can delegate | Candidate implementations |
| --- | --- | --- |
| Sequencing | Enroll eligible leads in a cadence, schedule steps and stop follow-ups after a reply or opt-out. | A local sequencer in the workspace’s CRM deployment, or a provider-contributed agent such as Lemlist or Dripify. The listing identifies which system owns the schedule. |
| Cold prospecting | Discover prospects matching a target profile and bring them into the CRM with their source and reason for inclusion. | Gojiberry.ai and PumpGTM are candidate contributors. Match incoming prospects against existing leads before creating records. |
| Research | Prepare a company brief or summarize a lead’s history before outreach. Save findings and their sources on the relevant record. | A CRM-only agent can summarize existing notes and activity. A research agent with an external connection can add findings from permitted sources. |

### How agents connect and run

Each listing declares the options it supports. A single run can combine them. For example, a research agent can use MCP to read a lead and send its completed brief to another service by webhook.

| Option | How it works |
| --- | --- |
| MCP with an AI subscription | The user connects a compatible AI client to the CRM’s MCP endpoint. The client runs the agent using the user’s subscription under that client’s plan terms. |
| MCP with a model API | The CRM runs the agent using a configured model API key and calls tools over MCP. Support an expanding set of provider packs, with OpenRouter and Anthropic’s Claude API as candidates. Model usage is billed to the configured API account. |
| Direct API | The agent calls a connected service’s API with workspace credentials, for example to enroll a lead in a provider’s sequence. This path can run without a model. |
| Webhooks | Inbound events can start or resume a job, such as matching a newly discovered prospect. Outbound events can send work or results to a connected endpoint. The listing specifies the direction, event and data exchanged. |

| Decision | Product behavior |
| --- | --- |
| Choose a job | Explain the intended result, which records the agent reads, what it can change, and where the result appears. Start with lead research as a candidate CRM-only job. |
| Choose how it runs | Show supported connections and identify whether the CRM, the user’s AI client, or a connected provider executes each action. |
| Connect services | A third-party agent may require a separate provider account and permissions. Confirm supported actions and access terms before listing an integration as available. |
| Understand cost | The agent definition is free. Show which model or third-party account may incur usage charges before the user starts a run. |
| Inspect the result | Attribute changes to the run and its initiating user. If a required connection expires, show the unfinished action and how to reconnect. Keep credentials out of record history and MCP responses. |

A proposed first marketplace test is a follow-up agent that selects eligible leads and previews enrollment in a local sequence or a connected provider’s campaign. The user should be able to tell which leads would be enrolled, which campaign would receive them, and which account authorizes the action.

## Interaction and customization

- **UI and MCP are core interfaces.** Implement CRM actions once and call them from both. Permissions, field validation, duplicate handling, and activity history should follow the action across interfaces.
- **Side chat comes later and is optional.** When enabled, it should understand the open record and act through the same CRM operations. Clarify the affected records and offer a preview for consequential actions such as campaign enrollment. The setting’s scope and default remain open.
- **Customization must preserve alignment.** Proposed controls include custom fields, section order, visible columns, and saved views. Test the same record after reordering fields, hiding values, entering a long company name, narrowing the viewport, and opening chat. Labels must remain paired with their values and primary actions must stay reachable.
- **Typography needs a product test.** Evaluate candidate fonts on realistic lead tables and record details containing long addresses, dates, currency, and similar characters. Select the typeface during design after checking reading comfort and scanability at normal working size.

## Delivery order and open decisions

Start with this product brief, then validate the lead list, record detail, and work queue against the first workflow. Build that workflow through the UI and MCP before expanding the catalog. Use one CRM-only agent and one provider-backed agent to validate the first supported connections. Add side chat after the underlying actions work end to end.

Before public release, choose the open-source license and review the provenance of any reused code or assets. Before opening the marketplace to external publishers, decide who may publish agent definitions, how updates are reviewed, and how users approve expanded permissions. The first supported model provider, third-party integration, and scope of the custom-agent editor are open decisions.
## Workspace layouts

Use the rep’s role to choose the home screen. A sales development representative (SDR) starts on leads to scan and qualify. An account executive (AE) starts on the opportunity pipeline. Both roles can navigate to the other view when their permissions allow.

| Surface | Information and actions |
| --- | --- |
| Work queue | Group overdue commitments, work due today and suggested leads. Each item shows its owner, due time, reason and next action. Completing a task updates the record timeline. |
| Lead list | Search across permitted records. Keep selection, filters, sort and visible columns when a rep opens a record and returns. Show a preview before a bulk edit or enrollment. |
| Record detail | Keep identity, owner, status and next action in a stable header. Group configurable fields below it. Use one chronological timeline for notes, messages, calls, meetings and agent actions, with channel filters. |
| Reply activity | Show reply status, the related record, and the next follow-up action. Let reps match eligible replies to leads. |
| Pipeline | Offer a board for moving a deal and a table for comparing dates and amounts. Both views expose the same records. Provide a keyboard-accessible stage control alongside dragging. |
| Marketplace | Show the job, execution options, access requested, service account and cost basis before enabling an agent. Put connection failures and past runs on the installed agent’s detail view. |

Test a long company name, multiline field, missing value, narrow laptop and open side panel on the same sample record. Use shared column and spacing rules for built-in and custom fields. Compare font candidates using real text sizes, dates, currency and email addresses. Record the chosen typography and layout rules after this test.

## Sales workflows

### Prospecting and the daily queue

A founder starts with a name and a reason to follow up. A rep working a larger list can import prospects, filter by owner, source or status, and save the view. Show dated commitments first and distinguish them from suggested work. On a suggested warm lead, display the actual signal and its timestamp. A direct reply or booked meeting deserves more weight than a tracked open, which email proxies can generate. The rep can assign, defer, complete or dismiss the item.

Accept manual entry, CSV, web forms, and provider events. Preview CSV mappings and duplicate candidates before committing. Preserve the provider record ID even when an email is missing. Imported custom fields enter a discovery queue where an admin can map them, assign a type, and decide who sees them. Preserve the origin and owner when a second channel finds the same person.

Record enrichment per field with the observed value, source and observation time. Show conflicting values for review and preserve a person's correction. Keep enrichment state and verified contact details separate from sales qualification. Proposed lead agents include prospect research, inbound fit assessment, and follow-up preparation. An agent-generated score needs its supporting observations.

### Qualification and handoff

Allow each workspace to define ordered statuses, sources, opportunity stages, and disqualification reasons. Keep stable identifiers when a label changes. A booked demo or a positive reply can prompt qualification. Let the team choose whether either signal opens a conversion request or triggers a conversion automatically. Record a no-show as a meeting outcome so the owner can reschedule without losing the original interaction.

Perform conversion in one transaction. Resolve the account by a reliable company identifier and the contact by verified email or a linked identity. Show ambiguous candidates for review. Copy company name, domain, industry and size to the account. Map the person's name, role, email and phone to the contact. Preserve existing verified details, put the owner and initial estimate on the opportunity, link the originating lead, and record the transition. Concurrent or repeated conversions must resolve to the same opportunity.

### Pipeline and commercial records

Provide list and board views over the same opportunities. Moving a card and editing its stage should invoke the same validation and approval process. Support multiple contacts on a deal, including a primary contact and buying roles. Teams with complex deals can enable MEDDPICC qualification. Keep next step, due date, owner, stage, and expected close visible in the record summary.

A quote contains product lines with quantities, prices, discounts and currency. Preserve the quoted prices when the catalog changes. Link revisions, issued invoices, and receipts so a rep can distinguish pipeline estimate, quoted amount, billed amount and cash received. Attach agreements such as an MSA to the deal they govern. An account can have several deals. A deal-specific note, agreement, or call belongs only on that deal unless a user explicitly links it elsewhere.

Report on replies, meetings booked, conversion, pipeline by stage, closed revenue and win rate. Define the time window and denominator for each rate. Forecasts should show the underlying opportunities and currency assumptions. Stage snapshots let a manager reconstruct what the forecast showed at an earlier date.

## Communications

### Sequences and reply activity

Record outreach replies on the related leads and surface them for follow-up. Match by provider identifiers and contact address. Keep opportunity-specific activity attached to the correct deal.

Connect Gmail or Microsoft 365 accounts for sequence delivery and reply tracking. Register callbacks for the deployment and request scopes needed by the enabled features. Encrypt refresh tokens, keep a sync cursor for each account, and resume from the last successful page after failure.

A sequence consists of ordered email or rep-task steps, delays, sender mailboxes, sending days, timezone and stop conditions. Preview resolved template variables before activation. Track the assigned sender, due time, step and provider thread for each enrollment. Enforce suppression, recipient preferences, phone blocklists, mailbox limits and sequence caps again when a step executes. Detect overlapping campaigns for the same person.

Lease due work and give every enrollment-step pair a unique delivery identity. Persist the intent before contacting the provider. If delivery is uncertain after a timeout, reconcile it before sending again. Pause affected enrollments on expired credentials. Monitor bounce rates, support mailbox ramp-up and allow a manager to pause a company after a reply. Track new daily enrollments separately from total daily sends.

Classify replies as interested, meeting request, question, later, declined, unsubscribe, referral or other. An explicit opt-out takes effect even if a model is unavailable. For “contact me in March,” retain the original message, propose a dated task and let the owner edit it. Filter quoted footers and earlier replies before interpreting opt-outs. Treat model output as a suggestion constrained to the supported actions.

### Calls and messaging

The calls workspace needs a dialpad, rep queue, cost view and searchable call log. A rep can dial a normalized number, cancel during ringing, mute or hold when supported, record a disposition, and open earlier conversations. Persist call IDs, provider, agent, timestamps, outcome and related record. Separate a voicemail, busy signal, no answer, and answered conversation. Keep SMS delivery state separate from the call disposition.

For Twilio, plan for a browser voice credential, configured outbound caller ID, voice handling and signed status callbacks. For Telnyx, distinguish the browser call leg from the outbound prospect leg and correlate both to a CRM call. Expose provider-specific availability for transcription, recording, answering-machine detection, conference bridging and parallel dialing. With parallel dialing, connect one answered person to the rep and terminate other legs promptly. Recording and transcription settings belong to the workspace, with access and retention controls.

Test a human pickup, voicemail including uncertain machine detection, early hangup, busy number, provider timeout, and an SMS with a delayed delivery receipt. Each should settle to one outcome in the timeline. A manual or automatic disposition should complete a linked provider task once. When recordings or transcript segments arrive later, attach them to the existing interaction.

### Provider connections and events

| Connection | Intended behavior | Verification before enabling |
| --- | --- | --- |
| Lemlist | Sync campaign leads, activities, replies, call tasks, ownership, suppressions and campaign state. Show campaigns in CRM selectors only when they have linked CRM leads or contacts. Allow authorized actions from the record or an agent run. | Replay a webhook, match the lead and campaign, close a linked call task, and verify opt-out survives a later import. |
| Gojiberry | Ingest lead creation and replies. Match by provider contact ID when email is absent. Record an interested reply and make follow-up work visible. | Verify credentials separately for each configured event. Test duplicate payloads, a contact without email, an unidentifiable payload, and a reply matched to an existing lead. |
| PumpGTM | Candidate marketplace connection. Its listing depends on the actions, credentials and permissions the provider actually supports. | Validate one end-to-end action and document what it costs and which data it accesses. |
| Enrichment provider | Use a provider such as Prospeo to obtain verified person or company data on demand. | Preview paid work, handle exhausted credits, and preserve provenance and corrected fields. |
| Booking and intent sources | Capture a meeting or engagement signal, match it to a relationship and suggest the next action. | Replay an event without duplicating the meeting, pausing unrelated accounts or producing redundant tasks. |

For Lemlist, expect both webhook delivery and reconciliation against a paginated activity feed. Store external contact, campaign, task and event identifiers. A reply can start a lead when identity is sufficient. Send uncertain matches to review. Derive ownership from an explicit mapping and preserve a manual reassignment. Checkpoint large backfills so they can resume after a timeout. The [connector inventory](docs/lemlist-operation-inventory.md) describes its optional operations.

For outbound subscriptions, support create and update events on leads, accounts, contacts and opportunities. A proposed payload includes a unique delivery ID, event name, occurrence time, record ID and allowed fields. Include resolved labels alongside stage and status IDs. Sign the raw request body with HMAC-SHA256, provide secret rotation, and expose delivery attempts and replay. Receivers can deduplicate on delivery ID. A Notion or spreadsheet connector can translate the payload into the destination's fields.

## Administration and automation

A founder starts as workspace owner. Admins can invite and deactivate members, assign roles, configure sources and layouts, issue scoped agent credentials, and manage connections. Members work the records visible to them. A manager can handle approvals and team operations. Offer a read-only role for observers. Enforce ownership, workspace boundaries and field visibility in UI actions, search, exports, MCP and background runs.

Support validation rules, duplicate review, source mappings, and configurable lead conversion gates. A workflow has a trigger, optional conditions, action and enabled state. Start with status changes, field matches, and inactivity. Actions can create a task, notify an owner or update an allowed field. Repeated evaluations should avoid duplicate effects. Approval requests identify the proposed change, requester, approver and decision. Prevent competing changes from silently invalidating a pending decision.

Provide an audit trail, notification preferences, workspace time zone, business hours, connection health, and export and deletion controls. Scope field configuration by record type. Show what will happen to populated fields when an admin hides, reorders, or retires them. Access changes and agent key revocation should take effect on the next authorized operation.

## Agent runs and optional chat

A built-in or custom agent definition describes its inputs, tools, sources, permitted actions, expected output and stopping condition. Start with one CRM-only research agent and one provider-backed follow-up agent. Both should produce a reviewable result on the relevant record. For custom agents, version definitions so a run can be traced back to the instructions and permissions that governed it.

In connected-client execution the user's coding agent retrieves authorized context and calls CRM tools. In hosted execution the CRM uses the model provider key configured for that agent. Keep model credentials separate from service credentials. Record the initiating user, records touched, provider actions, outcome and any pending approval. Set a budget and bounded retry policy for hosted runs. Surface partial completion so resuming a run cannot silently repeat an external action.

Once core actions work in both interfaces, add optional side chat. Bind the active record visibly, retain conversation context across navigation, and let the user inspect the affected records before a bulk change or send. Display action results in both the chat and record timeline. Opening chat should preserve usable table and form alignment.

## Deployment and operations

The target install sequence is to provision PostgreSQL, configure the app and database connection, apply versioned Drizzle migrations, deploy Next.js to Vercel, set the public origin, and bootstrap the first owner. Make provider credentials optional and expose configuration status per integration. Use a separate fictional dataset for demos. A production database or authentication error must surface as an operational error.

Keep the database URL, session secret, token-encryption keys, and scheduler credential in deployment secrets. Store workspace provider credentials encrypted and restrict who can rotate them. Configure OAuth redirects and inbound webhook destinations for the deployment's public origin. On disconnect, stop scheduled provider work and show how to reconnect. Keep secrets out of logs, exports and MCP responses.

Schedule mailbox sync, outreach dispatch, rule evaluation, reconciliation and forecast snapshots at intervals appropriate to their jobs. Publish the required cadence with the deployment configuration. Use an authenticated external scheduler when the available deployment schedule is insufficient. Expose last successful run, overdue work, retry count and actionable failures. Verify a due follow-up executes after the browser closes.

Keep PostgreSQL access, attachment storage, mail and enrichment behind replaceable adapters. To move deployments, restore a backup into the destination database, validate migrations and record counts, transfer secrets, update public callback URLs, and switch scheduling once. Test login, conversion and one synthetic provider event before routing real traffic.

## Release acceptance

| Exercise | Evidence the feature works |
| --- | --- |
| Founder starts with an empty workspace | The owner creates a lead and completes the first follow-up without an AI or sales-provider account. |
| Two reps convert the same lead | One opportunity exists. Its contact, account, outstanding tasks and attributable history agree across UI and MCP. |
| Admin changes a busy record layout | Labels, long values, editable controls and empty fields remain readable after reordering, narrowing the window, and opening chat. Keyboard focus follows the visible order. |
| Rep searches or opens a related deal | Results respect workspace, record and field permissions. Another opportunity's private notes do not appear. |
| Provider repeats or delays an event | The timeline contains one activity, the sync cursor advances safely, and any external task is completed once. |
| An agent proposes a paid or outbound action | The user can see the account, affected records, cost basis and required approval. The eventual outcome is attributable to the run. |
| A worker stops after an external request | Recovery reconciles the provider result. The user can distinguish pending, completed and ambiguous work. |
| Administrator deploys a fresh instance | Migrations, login, a scheduled task, backup restoration and integration isolation pass with fictional records. |

## Record dictionary

These candidate fields support the workflows above. The first release needs the fields used by lead capture, ownership, follow-up and conversion. Additional fields can be enabled as the corresponding capability ships. Store stable identifiers for relationships, currency alongside monetary values, and an explicit time zone for scheduled activity.

### Lead

| Field | Type | Notes |
| --- | --- | --- |
| firstName · req / lastName / salutation / gender | text |  |
| email | text | de-dup key on convert |
| mobileNo / phone | text |  |
| organization | text | company **name string** (pre-Account) |
| website / companyDescription | text |  |
| jobTitle | text |  |
| industry / territory | text/ref |  |
| noOfEmployees / annualRevenue | band / num |  |
| linkedin / twitter / facebook | text |  |
| statusId · req | ref → Lead Status |  |
| sourceId | ref → Lead Source |  |
| leadOwnerId | ref → User |  |
| converted | bool |  |
| convertedAccountId / convertedContactId | ref | set on conversion |
| verifiedEmail / verifiedPhone | text | from Prospeo |
| enrichmentStatus / enrichmentSource | enum |  |
| External lead and campaign IDs | text | Optional links maintained by the connected integration. |
| outreachStatus | enum | Not started · In sequence · Replied · Meeting booked · Bounced |
| icpScore | int 0–10 |  |

### Account

| Field | Type | Notes |
| --- | --- | --- |
| name · req | text |  |
| domain | text | natural key (dedup + email match) |
| website | text |  |
| lifecycleStatus | enum | Lead · Active · Customer · Churned |
| sector / industry | text/ref |  |
| territory | ref |  |
| noOfEmployees / annualRevenue | band / num |  |
| currency / exchangeRate | ref / num |  |
| hq / addressId | text/ref | city + country |
| fitScore | int 1–10 | ICP fit |
| primaryContactId | ref → Contact |  |
| ownerId | ref → User |  |
| companyDescription / logo / socials | text |  |
| originLeadId | ref → Lead | which lead created it |
| lastActivityAt / openOpportunityValue | derived | rollups |

### Contact

| Field | Type | Notes |
| --- | --- | --- |
| firstName · req / lastName / salutation / gender | text |  |
| email | text | match key (Gmail sync later) |
| accountId · req | ref → Account | belongs to an Account |
| jobTitle | text |  |
| role | enum | CEO · COO · CIO · CFO · … |
| mobileNo / phone | text |  |
| linkedin | text |  |
| ownerId | ref → User |  |
| originLeadId | ref → Lead |  |
| lastInteractionAt | derived | "last touch" |
| emailOptOut | bool | GDPR |
| verifiedEmail / verifiedPhone | text | carried from lead |
| decisionRole | enum | Champion · Decision-maker · Influencer · Blocker |

### Opportunity

| Field | Type | Notes |
| --- | --- | --- |
| name · req | text |  |
| accountId · req | ref → Account |  |
| stageId · req | ref → Opportunity Stage |  |
| primaryContactId | ref → Contact | starred |
| contacts[] | join | many, one `isPrimary` |
| leadId | ref → Lead | back-link to origin |
| estimatedValue | currency | pre-quote gut figure |
| value | derived | quote subtotal, else estimated |
| oneOffValue / expectedValue | currency |  |
| probability | % |  |
| currency / exchangeRate | ref / num |  |
| expectedCloseDate / closedAt / openedAt | date |  |
| ownerId | ref → User |  |
| nextStep | text | "what happens next" |
| lostReason / lostNotes | ref / text |  |
| source / industry / territory | ref | carried from lead |

### Opportunity ↔ Contact

| Field | Type | Notes |
| --- | --- | --- |
| opportunityId · req | ref |  |
| contactId · req | ref |  |
| isPrimary | bool | exactly one true per opp |

### MSA

| Field | Type | Notes |
| --- | --- | --- |
| opportunityId · req | ref |  |
| accountId | ref | denormalised from the opp |
| documentNumber / title | text | MSA-0001 |
| status | enum | Draft · Sent · Signed · Active · Expired · Terminated |
| effectiveDate / expiryDate | date |  |
| termMonths / autoRenew / noticePeriodDays | num/bool |  |
| governingLaw | text |  |
| contractValue / currency | currency | TCV over term (informational) |
| signedByContactId / signedByUserId / signedAt | ref/date |  |
| documentUrl / externalId | text | signed PDF · e-sign envelope |
| parentMsaId | ref | amendment → original |

### Commercial Document

| Field | Type | Notes |
| --- | --- | --- |
| opportunityId · req | ref | one per opp (current) |
| status · req | enum | Quote · Invoice · Receipt |
| documentNumber | text | QUO-0012 → INV-0012 |
| lineItems[] | child |  |
| subtotal | derived | **feeds Opportunity.value** |
| tax / total | derived | document only |
| currency | ref | mirrors the opp |
| issuedAt / paidAt / dueDate / validUntil | date |  |
| pdfUrl / externalId / paymentMethod / notes | text |  |

### Line Item

| Field | Type | Notes |
| --- | --- | --- |
| documentId · req | ref |  |
| productId | ref → Product |  |
| name | text (snapshot) |  |
| quantity | num |  |
| unitPrice | currency | defaults from listPrice |
| discountPct / discountAmt | num |  |
| termMonths | int | recurring → ARR/TCV |
| lineTotal | derived |  |

### Product

| Field | Type | Notes |
| --- | --- | --- |
| sku · unique · req | text | e.g. KORA-PRO-SEAT |
| name · req | text |  |
| description | text |  |
| listPrice | currency |  |
| currency | ref |  |
| unit | enum | per seat · per user · flat · per day |
| billingFrequency | enum | one-off · monthly · annual |
| productLine | enum | Kora · Kanvas · KIT · Kemory · Services |
| active | bool |  |

### Interaction

| Field | Type | Notes |
| --- | --- | --- |
| leadId / contactId / accountId / opportunityId | ref | People, company and deal explicitly linked to the activity |
| channel | enum | email · linkedin · call |
| direction | enum | inbound · outbound |
| kind | enum | reply · sent · opened · call · note · … |
| subject / body | text |  |
| source | text | Originating service or manual entry. |
| External activity ID | provider-scoped | Used to deduplicate deliveries from the same service. |
| messageId / meta | text/json | provider id · raw payload |
| occurredAt | datetime | activity time |

### Task

| Field | Type | Notes |
| --- | --- | --- |
| title · req | text |  |
| dueDate · req | date |  |
| status | enum | open · done |
| assignedTo | ref → User |  |
| leadId / contactId / opportunityId | ref | optional links |
| priority / type | enum |  |
| External task ID | text | Optional link for tasks synced by an integration. |

### User

| Field | Type | Notes |
| --- | --- | --- |
| name · req | text |  |
| email · unique · req | text | login + Gmail key |
| workspace role | membership | Owner · Admin · Manager · Member · Read-only |
| passwordHash / googleSub / image | text |  |
| active | bool |  |
| gmailConnected | bool |  |
| lastLoginAt | datetime |  |

### Config tables

| Table | Seed values |
| --- | --- |
| **Lead Status** | New · In sequence · Replied · Meeting booked · Unqualified · Junk |
| **Lead Source** | Sequence · Referral · Inbound · Event · Manual |
| **Opportunity Stage** | Demo Booked · Qualified · Proposal · Negotiation · Pending Payment · Closed Won · Closed Lost |
| _extra: `type`_ | Opportunity Stage rows carry Open · Won · Lost |

### Status Change Log

| Field | Type | Notes |
| --- | --- | --- |
| parentType · req | enum | lead · opportunity |
| parentId · req | ref |  |
| fromStatus / toStatus | text |  |
| changedBy | ref → User |  |
| changedAt | datetime |  |

### Outreach and agent execution records

| Table | Holds |
|---|---|
| `mailboxes` | One connected Gmail/Microsoft account per row: owner, address, encrypted refresh token, daily cap, min gap between sends, sync cursor, status/last error |
| `sequences` | Name, status (draft/active/paused/archived), timezone, sending window and days, stop-on-reply, tracking switches, owner |
| `sequence_steps` | Position, type, delay in days, subject/body (+ variant B), reply-in-thread, task title |
| `sequence_mailboxes` | Which mailboxes a sequence sends from |
| `enrollments` | Lead in a sequence: assigned mailbox, A/B variant, status, next step, next run time, thread id, stop reason. One active enrolment per lead per sequence |
| `outreach_messages` | Every message the engine sent: step, channel, provider ids, thread/Message-ID, tracking token, opens/clicks/reply/bounce timestamps |
| `suppressions` | Emails and domains that must never be contacted (unsubscribes, bounces, manual) |

| Additional record | What to persist |
| --- | --- |
| Agent definition and version | Owner, instructions, input schema, allowed tools, permitted sources, and approval policy. |
| Agent run | Definition version, workspace, initiating actor, execution mode, target records, budget, status, attempts, due time, and result. |
| Agent action | Proposed change, evidence, authorization decision, delivery identity and external result. |
| Connection | Workspace and provider, credential reference, granted scopes, health, last successful sync, and revocation time. |
| Workspace membership | User, workspace, role and active state. Evaluate membership for every UI request, MCP operation, and scheduled action. |

## MCP tool contracts

Publish a tool catalog with input schemas, required permissions and attributable results. The following candidate contracts cover lead and workflow configuration. Add record reading, task scheduling, qualification, and idempotent conversion to complete the first UI and MCP parity test. Read-only credentials expose read operations. Each write also checks the acting user’s permissions.

| Tool | Scope | Parameters (`?` = optional) |
| --- | --- | --- |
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
| `get_record` | read | Record type and ID. Return permitted fields and links. |
| `schedule_follow_up` | write | Record ID, owner, reason, due time and retry identifier. |
| `qualify_lead` | write | Lead ID, qualification reason and expected record version. |
| `convert_lead` | write | Lead ID and resolved identity matches. Return the resulting opportunity ID on first submission or replay. |

Remote clients connect to the deployment’s MCP endpoint with a revocable credential scoped to a workspace, actor and operations. Show the credential once and store a verifier. A local standard-input/output adapter can call the same tool registry. Test read-only access, revoked keys, cross-workspace record IDs, unknown fields and duplicate writes through the transport a real client uses.

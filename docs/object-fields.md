# Object Field Map — GTM Engine CRM

_Status: design draft · owner: Prashanth · last updated: 2026-07-19_

The **complete field list for every object** in the CRM, in one place. This supersedes the
scattered per-object tables in `docs/crm-plan.md` §5 and is the reference the Drizzle schema is
built from.

**Grounding.** The object *shapes* follow **Frappe CRM** (`github.com/frappe/crm`) — we take the
model, not the framework (per `docs/lead-deal-architecture.md`). Each field notes its **Frappe
origin** (the source doctype/fieldname) so the pattern is auditable; `ours` = a GTM Engine
addition, `new` = introduced this session. Frappe reference doctypes:
`crm_lead`, `crm_deal`, `crm_organization`, `crm_products`, `crm_contacts`, `crm_lead_status`,
`crm_deal_status`, `crm_lead_source`.

**⚠️ Custom-fields migration (2026-07-23, M14):** this doc already drifted from the real schema in
places (documents fields that were never built as columns — see the note at the end of each
section below). It's now drifting for a *second*, opposite reason: several fields that **were**
real typed columns have since moved to the admin-configurable custom-fields system
(`custom_field_defs` + a `customFields` JSONB column per object) and are no longer columns at all.
Treat rows marked **→ custom field** below as historical/no longer accurate to the schema — the
live definition for those now lives in the admin console's **Fields** page, not here.

**The locked tree** (`crm-plan.md` §2):

```
Lead  ──convert──▶  Account ──▶ Contact ──▶ Opportunity ──▶ { MSA · Quote→Invoice→Receipt }
(Outreach)          └──────────────── Deals ────────────────┘
```

---

## 0 · Conventions

**On every object** (not repeated in the tables): `id` (uuid, pk), `createdAt`, `updatedAt`
(timestamps), `createdBy` → User, `source` (manual · gmail · lemlist · import · enrichment).

**Naming:** TypeScript `camelCase` ↔ Postgres `snake_case`. We keep our vocabulary
(Account/Opportunity) even where Frappe says Organization/Deal.

**Legend:** `req` = required · `derived` = computed/read-only · `ext` = optional/extended · `fk` =
foreign key. A `Link` in Frappe becomes a `uuid` FK; a `Table` becomes a child table or join.

### Frappe fieldtype → our (Drizzle/Postgres) type

| Frappe fieldtype | Our type | Notes |
|---|---|---|
| Data | `text` | Plain string |
| Small Text / Text / Text Editor | `text` | Long / rich text |
| Select | `text` + app-level enum, **or** FK to a config table | status/source/stage are config tables (§13) |
| Link | `uuid` FK | References another object |
| Check | `boolean` | |
| Currency | `numeric(14,2)` | Store minor-unit-safe |
| Float / Percent | `numeric` | Percent stored 0–100 |
| Int | `integer` | |
| Date | `date` · Datetime → `timestamp` | |
| Duration | `integer` (seconds) | SLA timings |
| Attach / Attach Image | `text` (url) | Blob lives in object storage |
| Table | child table / join | e.g. line items, opportunity_contacts |

---

## 1 · Lead — Outreach (`leads`)

First-class, **denormalised** (person + company as inline strings). The home for a cold prospect;
no linked Account/Contact until conversion. Frappe origin: **`crm_lead`** + our Outreach additions.

| Field | Type | Frappe origin | Notes |
|---|---|---|---|
| salutation | text · ext | `salutation` | **Removed** (M13) — dropped outright, not migrated |
| firstName | text · req | `first_name` | |
| middleName / lastName | text | `middle_name` / `last_name` | lastName → **custom field** `last_name` (M14); middleName never built |
| leadName | text · derived | `lead_name` | Never built (aspirational) |
| gender | text · ext | `gender` | Never built (aspirational) |
| email | text | `email` | De-dup key on convert (Contact match) |
| mobileNo / phone | text | `mobile_no` / `phone` | → **custom fields** `mobile` / `phone` (M14) |
| website | text | `website` | → **custom field** `website` (M14) |
| jobTitle | text | `job_title` | → **custom field** `job_title` (M14, shared with Contact) |
| organization | text | `organization` | → **custom field** `organisation` (M14) |
| companyDescription | text | `company_description` | Never built (aspirational) |
| noOfEmployees | text (band) | `no_of_employees` | → **custom field** `no_of_employees` (M14, select type) |
| annualRevenue | numeric | `annual_revenue` | → **custom field** `annual_revenue` (M14) |
| industry | uuid fk | `industry` → CRM Industry | Was plain text, not an fk → **custom field** `industry` (M14) |
| territory | uuid fk | `territory` | Was plain text, not an fk → **custom field** `territory` (M14) |
| statusId | uuid fk · req | `status` → CRM Lead Status | Config table (§13) |
| sourceId | uuid fk | `source` → CRM Lead Source | Config table (§13) |
| leadOwnerId | uuid fk | `lead_owner` → User | "My leads" |
| converted | boolean | `converted` | Set true on conversion |
| convertedOpportunityId | uuid fk · derived | (ours) | Set by `convertLeadToOpportunity()` |
| image / organizationLogo | text (url) | `image` / `organization_logo` | Never built (aspirational) |
| linkedin / twitter / facebook | text | `linkedin` / `twitter` / `facebook` | linkedin → **custom field** (M14); twitter/facebook **removed** outright (M13) |
| products[] | child table · ext | `products` → CRM Products | Optional early quote figure (→ §8) |
| total / netTotal | numeric · derived | `total` / `net_total` | `netTotal` seeds `estimatedValue` on convert |
| lostReason | uuid fk · ext | `lost_reason` → CRM Lost Reason | Junk / unqualified |
| lostNotes | text · ext | `lost_notes` | |
| statusChangeLog[] | child table | `status_change_log` | Audit of transitions (§14) |
| **SLA block** (ext, later) | | `sla`, `response_by`, `first_responded_on`, `first_response_time`, `communication_status`, `sla_status` | Response-time tracking |
| **Outreach additions (ours)** | | | |
| verifiedEmail / verifiedPhone | text | ours | From enrichment (Prospeo) |
| enrichmentStatus | text · enum | ours | Not enriched · Enriching · Enriched · Failed |
| enrichmentSource | text · enum | ours | Prospeo · Vendor 2 · manual |
| lemlistLeadId / lemlistCampaignId | text | ours | Lemlist linkage |
| outreachStatus | text · enum | ours | Not started · In sequence · Replied · Meeting booked · Bounced/Unsub |
| icpScore | integer 0–10 | ours | Fit + priority |

---

## 2 · Account — Deals · supreme parent (`accounts`)

The company. **Born only at conversion**, de-duped by domain/name. Frappe origin:
**`crm_organization`** + our fields.

| Field | Type | Frappe origin | Notes |
|---|---|---|---|
| name | text · req | `organization_name` | Legal/trading name (Frappe autoname) |
| domain | text | (ours) | Natural key for dedup + email matching |
| website | text | `website` | |
| lifecycleStatus | text · enum | ours | Lead · Active · Customer · Churned (**not** a deal stage) |
| sector / industry | uuid fk | `industry` → CRM Industry | Was plain text `sector`, not an fk → **custom field** `sector` (M14) |
| territory | uuid fk | `territory` | Never built as an Account field (aspirational) |
| noOfEmployees | text (band) | `no_of_employees` | Was plain text `employees` → **custom field** `employees` (M14) |
| annualRevenue | numeric | `annual_revenue` | Never built (aspirational) |
| currency | uuid fk | `currency` | Never built (aspirational) |
| exchangeRate | numeric · ext | `exchange_rate` | Never built (aspirational) |
| addressId / hq | uuid fk / text | `address` | Was plain text `hq` → **custom field** `hq` (M14) |
| fitScore | integer 1–10 | ours | → **custom field** `fit_score` (M14, validated 1–10) |
| primaryContactId | uuid fk | ours | Main relationship |
| ownerId | uuid fk | ours (`deal_owner` analogue) | Who runs the relationship |
| organizationLogo / image | text (url) | `organization_logo` | |
| companyDescription | text | `company_description` | |
| linkedin / twitter / facebook | text | `linkedin` / `twitter` / `facebook` | |
| originLeadId | uuid fk · derived | ours | Lead that created this account |
| phone | text · ext | ours | |
| tags[] / customFields | json · ext | ours | |
| lastActivityAt | timestamp · derived | ours | Rollup |
| openOpportunityValue | numeric · derived | ours | Rollup |

---

## 3 · Contact — Deals · child of Account (`contacts`)

A person at an Account. Created at conversion (de-duped by email); enrichment carried over from the
originating Lead. Frappe uses the framework **Contact** doctype; fields merge Frappe person fields
with `crm-plan.md` §5.2.

| Field | Type | Frappe origin | Notes |
|---|---|---|---|
| salutation | text · ext | `salutation` | |
| firstName | text · req | `first_name` | |
| lastName | text · req | `last_name` | Store split, not one "name" |
| fullName | text · derived | `full_name` | |
| gender | text · ext | `gender` | |
| email | text · req | `email` | Match key for Gmail sync (consider `emails[]`) |
| accountId | uuid fk · req | (child-of-Account) | **Required** — a Contact belongs to an Account |
| jobTitle | text | `job_title` | → **custom field** `job_title` (M14, shared with Lead) |
| role | text · enum | ours | **Removed** (M13) — unused duplicate of jobTitle, dropped not migrated |
| mobileNo / phone | text | `mobile_no` / `phone` | Contact never had `mobileNo`; `phone` → **custom field** `phone` (M14, shared with Lead) |
| linkedInUrl | text | ours / `linkedin` | → **custom field** `linkedin` (M14, shared with Lead) |
| ownerId | uuid fk | ours | |
| originLeadId | uuid fk · derived | ours | Lead that created this contact |
| lastInteractionAt | timestamp · derived | ours | Powers "last touch" |
| emailOptOut | boolean | ours | GDPR consent — core for UK/EU |
| verifiedEmail / verifiedPhone | text · ext | ours | Carried from Lead enrichment |
| seniority / decisionRole | text · enum · ext | ours | Champion · Decision-maker · Influencer · Blocker |
| timezone / preferredChannel | text · ext | ours | |
| tags[] / notes / customFields | json/text · ext | ours | |

---

## 4 · Opportunity — Deals · child of Contact (`opportunities`)

The deal. Many contacts, one primary; belongs to the Account; back-links to its Lead. Frappe
origin: **`crm_deal`** + our money-flow fields (`crm-plan.md` §5.3).

| Field | Type | Frappe origin | Notes |
|---|---|---|---|
| name | text · req | (ours; Frappe titles by `organization`) | e.g. "Cognitive OS rollout" |
| accountId | uuid fk · req | `organization` → CRM Organization | Owning company |
| statusId / stage | uuid fk · req | `status` → CRM Deal Status | Demo Booked · Qualified · Proposal · Negotiation · Pending Payment · Closed Won · Closed Lost (§13) |
| primaryContactId | uuid fk · req | `contact` | The starred contact |
| contacts[] | join · req | `contacts` → CRM Contacts | Many-to-many, one `isPrimary` (§5) |
| leadId | uuid fk · derived | `lead` → CRM Lead | **Back-link** to origin lead |
| ownerId | uuid fk · req | `deal_owner` → User | The deal's rep |
| estimatedValue | numeric · manual | (ours) | Early figure, before any quote |
| value | numeric · derived | `deal_value` / `net_total` | = primary quote subtotal if it exists, else `estimatedValue` (headline = ARR) |
| oneOffValue | numeric · derived | ours | Never built (aspirational) |
| expectedValue | numeric · ext | `expected_deal_value` | Was dead/unused in the UI → now exposed as **custom field** `expected_value` (M14) |
| valueOverride | boolean · ext | ours | Never built (aspirational) |
| probability | numeric % · ext | `probability` | Was dead/unused → now exposed as **custom field** `probability` (M14, validated 0–100) |
| currency | uuid fk · derived | `currency` | Was plain text with a `GBP` default, dead/unused → now exposed as **custom field** `currency` (M14, no default) |
| exchangeRate | numeric · ext | `exchange_rate` | Never built (aspirational) |
| products[] | child table | `products` → CRM Products | `netTotal` (ex-VAT) feeds `value` (§8) |
| total / netTotal | numeric · derived | `total` / `net_total` | Never built (aspirational) |
| nextStep | text | `next_step` | Never built (aspirational) |
| expectedCloseDate | date | `expected_closure_date` | Was dead/unused → now exposed as **custom field** `expected_close_date` (M14) |
| closedAt | date · ext | `closed_date` | Real column is `closedDate`, was dead/unused → now exposed as **custom field** `closed_date` (M14) |
| openedAt | date | (ours) | When the communication created it |
| triggerInteractionId | uuid fk · ext | ours | The conversation that earned the opp |
| source | uuid fk · ext | `source` → CRM Lead Source | Carried from Lead |
| industry / territory | uuid fk · ext | `industry` / `territory` | Carried from Lead/Account |
| communicationStatus | uuid fk · ext | `communication_status` | Activity tracking |
| **SLA block** (ext) | | `sla`, `response_by`, `first_responded_on`, `sla_status` | Response tracking |
| lostReason | uuid fk · ext | `lost_reason` → CRM Lost Reason | Price · Timing · Competitor · No decision · No budget |
| lostNotes | text · ext | `lost_notes` | |
| campaignId / productLine | text · ext | ours | |
| weightedValue | numeric · derived | ours | probability × value |

---

## 5 · Opportunity ↔ Contact — join (`opportunity_contacts`)

Many-to-many with one primary. Frappe origin: **`crm_contacts`** child table (fields fetched from
the parent Contact).

| Field | Type | Frappe origin | Notes |
|---|---|---|---|
| opportunityId | uuid fk · req | (parent) | |
| contactId | uuid fk · req | `contact` → Contact | |
| isPrimary | boolean | `is_primary` | Exactly one true per opportunity |
| fullName / email | text · derived | `full_name` / `email` | Snapshot fetched from Contact |
| mobileNo / phone / gender | text · derived | `mobile_no` / `phone` / `gender` | Fetched from Contact |

---

## 6 · MSA — Opportunity-level contract (`msas`) · **new**

A signed master service agreement. **Its own object**, not a status of the money chain. No Frappe
CRM analogue (Frappe CRM has no contracts) — modelled *in the Frappe doctype style*.

| Field | Type | Frappe origin | Notes |
|---|---|---|---|
| opportunityId | uuid fk · req | new | Owning opportunity |
| accountId | uuid fk · derived | new | Denormalised from the opportunity for account-level views |
| documentNumber | text | new | Human ref, e.g. MSA-0001 |
| title | text | new | Agreement name |
| status | text · enum · req | new | Draft · Sent · Signed · Active · Expired · Terminated |
| effectiveDate | date | new | Start of the agreement |
| expiryDate | date | new | End / renewal date |
| termMonths | integer | new | Contract term |
| autoRenew | boolean | new | Evergreen flag |
| noticePeriodDays | integer · ext | new | Termination notice |
| governingLaw / jurisdiction | text · ext | new | |
| contractValue | numeric · ext | new | TCV over term (informational; money still single-sourced from the quote) |
| currency | uuid fk · ext | new | Mirrors the opportunity |
| signedByContactId | uuid fk · ext | new | Client signatory → Contact |
| signedByUserId | uuid fk · ext | new | Our signatory → User |
| signedAt | timestamp · ext | new | |
| documentUrl / pdfUrl | text (url) | new | Signed PDF in object storage |
| externalId | text · ext | new | E-sign envelope id (DocuSign etc.) |
| parentMsaId | uuid fk · ext | new | Amendment → original MSA |
| notes / terms | text · ext | new | |

---

## 7 · Commercial Document — Quote → Invoice → Receipt (`commercial_documents`)

Single status-driven record (`crm-plan.md` §5.5). Kept thin; a billing connector may own it later.

| Field | Type | Frappe origin | Notes |
|---|---|---|---|
| opportunityId | uuid fk · req | (ours) | One per opportunity (current assumption) |
| status | text · enum · req | ours | Quote · Invoice · Receipt |
| documentNumber | text | ours | QUO-0012 → INV-0012 |
| lineItems[] | child table | `products` → CRM Products | See §8 |
| subtotal | numeric · derived | `net_total` | Σ lineTotals — **feeds Opportunity.value** |
| tax (VAT) | numeric · derived | ours | Document only |
| total | numeric · derived | `total` | inc-VAT — document only |
| currency | uuid fk | `currency` | Mirrors the opportunity |
| issuedAt | date | ours | Quote sent date |
| paidAt | date | ours | Set when → Receipt |
| dueDate / validUntil | date · ext | ours | |
| pdfUrl / externalId | text · ext | ours | Billing-tool ref |
| paymentMethod / notes | text · ext | ours | |

---

## 8 · Line Item — on a document/opportunity (`line_items`)

Frappe origin: **`crm_products`** child table.

| Field | Type | Frappe origin | Notes |
|---|---|---|---|
| productId / sku | uuid fk · req | `product_code` → CRM Product | Catalog link |
| name / description | text (snapshot) | `product_name` | Copied at add-time so catalog edits don't rewrite history |
| quantity | numeric · req | `qty` | Seats, days, etc. |
| unitPrice | numeric | `rate` | Defaults from `listPrice`, overridable |
| discountPct | numeric % | `discount_percentage` | |
| discountAmt | numeric | `discount_amount` | |
| amount | numeric · derived | `amount` | qty × rate |
| lineTotal / netAmount | numeric · derived | `net_amount` | amount − discount |
| termMonths | integer · ext | ours | For recurring lines — drives ARR/TCV |

---

## 9 · Product — catalog / price book (`products`)

Frappe origin: **CRM Product** (referenced by `crm_products.product_code`) + `crm-plan.md` §5.7.

| Field | Type | Frappe origin | Notes |
|---|---|---|---|
| sku | text · unique · req | (CRM Product name) | Stable code, e.g. PRO-SEAT |
| name | text · req | product name | "Pro — per seat" |
| description | text | ours | Appears on the quote |
| listPrice | numeric · req | ours (`rate` default) | Default unit price |
| currency | uuid fk | ours | Or one price per currency |
| unit | text · enum | ours | per seat · per user · flat · per day |
| billingFrequency | text · enum | ours | one-off · monthly · annual |
| productLine | text · enum | ours | Pro · Kit · KIT · Insights · Services |
| active | boolean | ours | Retire without deleting history |

---

## 10 · Interaction — activity (`interactions`)

One object, `type` discriminator; attaches to a Lead (Outreach) or a Contact + optional Opportunity
(Deals). Frappe origin: CRM Task/Call Log/Note/Communication, unified (`crm-plan.md` §5.4). Already
built (`lib/db/schema.ts`).

| Field | Type | Frappe origin | Notes |
|---|---|---|---|
| type | text · enum · req | (unified) | call · meeting · email · note · engagement |
| leadId | uuid fk | ours | Set for Outreach-side activity |
| contactId | uuid fk | ours | Set once Deals-side |
| opportunityId | uuid fk | ours | Optional — set once it rolls up |
| userId | uuid fk | ours | Who logged / whose mailbox it synced from |
| direction | text · enum | ours | inbound · outbound |
| subject / title | text · req | ours | Short line |
| body | text | ours | Content / summary |
| occurredAt | timestamp · req | ours | When it happened (≠ createdAt) |
| **email-specific** | | | `gmailMessageId` (unique — dedup), `gmailThreadId`, `fromAddress`, `toAddresses[]`, `syncedFrom` (gmail · lemlist · manual · bcc) |
| **lemlist-specific** | | | `lemlistActivityId` (unique — idempotent ingest), `lemlistLeadId` |
| durationMins / outcome | numeric / text · ext | ours | Connected · No answer · Voicemail |
| attendees[] / location / attachments[] | json · ext | ours | |

---

## 11 · Task (`tasks`)

`crm-plan.md` §5.8. Frappe origin: CRM Task.

| Field | Type | Frappe origin | Notes |
|---|---|---|---|
| title | text · req | task subject | What to do |
| dueDate | date · req | `date` | Drives Today/Overdue/Upcoming |
| status | text · enum | `status` | open · done |
| assignedTo | uuid fk | `allocated_to` → User | Who owns it |
| leadId | uuid fk · ext | ours | Optional link (Outreach) |
| contactId | uuid fk · ext | ours | Optional link |
| opportunityId | uuid fk · ext | ours | Optional link |
| priority | text · enum · ext | `priority` | Low · Med · High |
| type | text · enum · ext | ours | Call · Email · Follow-up · Admin |
| lemlistTaskId | text · ext | ours | Call tasks pulled from Lemlist |
| reminderAt / completedAt / notes / recurrence | mixed · ext | ours | |

---

## 12 · User (`users`)

`crm-plan.md` §5.9; auth fields already built (migration `0003`).

| Field | Type | Notes |
|---|---|---|
| name | text · req | Display name |
| email | text · unique · req | Login + Gmail key |
| role | text · enum · req | Admin · Member · Read-only |
| passwordHash | text | bcrypt (email+password auth) |
| googleSub | text | Google SSO subject id |
| image | text (url) | Avatar |
| active | boolean | Deactivate without deleting history |
| gmailConnected | boolean | Mailbox linked for sync |
| lastLoginAt | timestamp | |

---

## 13 · Config tables — status/source/stage as data

Following Frappe, **statuses, sources and stages are rows, not enums** — each with `label`,
`color`, `position` so admins reorder/recolour without a code change (`lead-deal-architecture.md`
§4). Already partially built (`lead_statuses`, `lead_sources`, `opportunity_stages`).

**Lead Status** (`lead_statuses`) — Frappe `crm_lead_status`
| Field | Type | Notes |
|---|---|---|
| label | text · req | Seed: New · In sequence · Replied · Meeting booked · Unqualified · Junk |
| color | text | Badge colour |
| position | integer | Order |

**Opportunity Stage** (`opportunity_stages`) — Frappe `crm_deal_status`
| Field | Type | Notes |
|---|---|---|
| label | text · req | Seed: Demo Booked · Qualified · Proposal · Negotiation · Pending Payment · Closed Won · Closed Lost |
| color | text | |
| position | integer | |
| type | text · enum | Open · Won · Lost (Frappe `type`: Ongoing/Won/Lost) |
| defaultProbability | numeric % · ext | Per-stage default |

**Lead Source** (`lead_sources`) — Frappe `crm_lead_source`
| Field | Type | Notes |
|---|---|---|
| label | text · req | Seed: Lemlist sequence · Referral · Inbound · Event · Manual |
| position | integer | |

**Reference tables** (Frappe Link targets, thin lookups): **Industry** (`crm_industry`),
**Territory** (`crm_territory`), **Lost Reason** (`crm_lost_reason`), **Communication Status**
(`crm_communication_status`) — each `{ id, label, position }`.

---

## 14 · Status Change Log — audit child (`status_change_logs`)

Frappe origin: **`crm_status_change_log`**. Appended on every status transition (Lead + Opportunity).

| Field | Type | Frappe origin | Notes |
|---|---|---|---|
| parentType | text · req | (polymorphic) | lead · opportunity |
| parentId | uuid fk · req | (parent) | |
| fromStatus / toStatus | text | `from` / `to` | |
| changedBy | uuid fk | ours | → User |
| changedAt | timestamp | ours | |

---

## Appendix A · Frappe doctype → GTM Engine object

| Frappe CRM doctype | Our object / table |
|---|---|
| CRM Lead | Lead (`leads`) |
| CRM Organization | Account (`accounts`) |
| Contact (framework) | Contact (`contacts`) |
| CRM Deal | Opportunity (`opportunities`) |
| CRM Contacts (child) | `opportunity_contacts` (join) |
| CRM Products (child) | Line Item (`line_items`) |
| CRM Product | Product (`products`) |
| CRM Lead Status / Deal Status / Lead Source | config tables (§13) |
| CRM Status Change Log | `status_change_logs` (§14) |
| CRM Task / Call Log / Note / Communication | Interaction (`interactions`) + Task (`tasks`) |
| _(no analogue)_ | MSA (`msas`) — new · §6 |
| _(no analogue)_ | Commercial Document (`commercial_documents`) — §7 |

## Appendix B · Conversion field map (`LEAD_DEAL_FIELD_MAP`)

Applied by `convertLeadToOpportunity()` (`lib/db/convert.ts`, `lead-deal-architecture.md` §5).

| Lead field | → | Target | Notes |
|---|---|---|---|
| `customFields.organisation` / `customFields.website` | → | **Account.name / .domain** | De-dup by domain/name (M14: these read from Lead's JSONB, not typed columns) |
| `customFields.industry` / `customFields.no_of_employees` | → | **Account.customFields.sector / .employees** | M14: key *translation* — Lead's key differs from Account's |
| firstName / email | → | **Contact.firstName / .email** | De-dup by email; still real typed columns on both sides |
| `customFields.last_name` | → | **Contact.lastName** | M14: source moved to JSONB, but Contact.lastName itself is still a real column |
| `customFields.job_title` / `customFields.mobile ?? .phone` / `customFields.linkedin` | → | **Contact.customFields.{job_title,phone,linkedin}** | M14: same-key passthrough (Lead and Contact share these three custom-field keys) |
| verifiedEmail / verifiedPhone | → | **Contact.customFields.{verifiedEmail,phone}** | M35/M38: both now wired — backfills onto a matched existing Contact if it doesn't have one already, never clobbers one that does |
| leadOwnerId | → | Opportunity.ownerId | Frappe `LEAD_DEAL_FIELD_MAP` |
| netTotal | → | Opportunity.estimatedValue | Early figure if a quote isn't drafted yet |
| (self) | → | Opportunity.leadId | Back-link |
| — | → | Opportunity.stage = **Demo Booked** | Seam entry stage |
| — | → | Lead.converted = true, status = **Meeting booked** | + append `statusChangeLog` |

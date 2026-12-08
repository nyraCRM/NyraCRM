# Object Feature Notes — GTM Engine CRM

_Status: working doc for Prashanth to edit · last updated: 2026-07-20_

A per-object **feature/behaviour** companion to `docs/object-fields.md` (which is the exhaustive
field + Frappe-origin reference). For every object this gives: **Purpose**, **Where it surfaces**,
**Behaviours & rules** (what's actually built), a **Feature notes _(edit)_** area for you to expand,
and a **Fields** table with an editable **Notes** column.

> How to use: edit the **Feature notes _(edit)_** bullets and the **Notes** column freely — those are
> yours. The Purpose / Surfaces / Behaviours lines describe the current build; change them if you
> change the behaviour. Keep `object-fields.md` as the source of truth for the full field list.

**The tree** — `Lead ─convert→ Account → Contact → Opportunity → { MSA · Quote→Invoice→Receipt }`.
Convention fields on every object (`id`, `createdAt`, `updatedAt`, `createdBy`, `source`) are omitted
from the tables below.

---

## 1 · Lead — Outreach (`leads`)

**Purpose.** The denormalised home for a cold prospect (person + company as inline strings). The
*only* object in Outreach; no Account/Contact exists until conversion.

**Where it surfaces.** `/o/leads` (list) · `/o/enrichment` (CSV import) · `components/crm/NewLead.tsx`
(manual create modal) · the lemlist reply/call surface later.

**Behaviours & rules.**
- Created 3 ways: **manual** (NewLead modal → `createLead` → `lib/db/leads-write.ts`), **CSV import**
  (`lib/db/import-leads.ts`, de-duped by email), and **lemlist** (later).
- **Converts** via `convertLeadToOpportunity()` (`lib/db/convert.ts`) — the sole birth point of
  Account + Contact + Opportunity. Reuse-over-create: Account by domain→name, Contact by email.
- Never deleted on conversion — flagged `converted=true`, status → "Meeting booked", back-linked from
  the Opportunity.
- Status/source are **config tables** (not enums); `checkConvertible()` is the single gate (currently
  permissive — the "booked demo" precondition is written but off).

**Feature notes _(edit)_**
- _…_
- _…_

**Fields**

| Field | Type | Notes _(edit)_ |
|---|---|---|
| firstName · req / lastName / salutation / gender | text | |
| email | text | de-dup key on convert |
| mobileNo / phone | text | |
| organization | text | company **name string** (pre-Account) |
| website / companyDescription | text | |
| jobTitle | text | |
| industry / territory | text/ref | |
| noOfEmployees / annualRevenue | band / num | |
| linkedin / twitter / facebook | text | |
| statusId · req | ref → Lead Status | |
| sourceId | ref → Lead Source | |
| leadOwnerId | ref → User | |
| converted | bool | |
| convertedAccountId / convertedContactId | ref | set on conversion |
| verifiedEmail / verifiedPhone | text | from Prospeo |
| enrichmentStatus / enrichmentSource | enum | |
| lemlistLeadId / lemlistCampaignId | text | |
| outreachStatus | enum | Not started · In sequence · Replied · Meeting booked · Bounced |
| icpScore | int 0–10 | |

---

## 2 · Account — Deals · supreme parent (`accounts`)

**Purpose.** The company — the supreme parent of the Deals graph. Exists only in Deals.

**Where it surfaces.** `/d/accounts` (list, with people / open-opps / open-value rollups) · Add-account
create modal · referenced everywhere in Deals.

**Behaviours & rules.**
- Born at **conversion** (de-duped by domain/name) *or* manually via **Add account** (`createAccount`
  → `lib/db/deals-write.ts`).
- `lifecycleStatus` (Lead · Active · Customer · Churned) is company-level, **not** a deal stage.
- View layer `lib/data/deals.ts` computes people count + open opportunities/value.

**Feature notes _(edit)_**
- _…_
- _…_

**Fields**

| Field | Type | Notes _(edit)_ |
|---|---|---|
| name · req | text | |
| domain | text | natural key (dedup + email match) |
| website | text | |
| lifecycleStatus | enum | Lead · Active · Customer · Churned |
| sector / industry | text/ref | |
| territory | ref | |
| noOfEmployees / annualRevenue | band / num | |
| currency / exchangeRate | ref / num | |
| hq / addressId | text/ref | city + country |
| fitScore | int 1–10 | ICP fit |
| primaryContactId | ref → Contact | |
| ownerId | ref → User | |
| companyDescription / logo / socials | text | |
| originLeadId | ref → Lead | which lead created it |
| lastActivityAt / openOpportunityValue | derived | rollups |

---

## 3 · Contact — Deals · child of Account (`contacts`)

**Purpose.** A person at an Account.

**Where it surfaces.** `/d/contacts` (list) · Add-contact modal (requires an account) · Opportunity
record "Stakeholders" · `/o/contacts/[id]` (shared record).

**Behaviours & rules.**
- Born at **conversion** (de-duped by email) *or* manually via **Add contact** (`createContact`).
- Carries lemlist linkage across the seam so post-conversion replies still map to the right person.
- Associated to Opportunities many-to-many via `opportunity_contacts` (one primary).

**Feature notes _(edit)_**
- _…_

**Fields**

| Field | Type | Notes _(edit)_ |
|---|---|---|
| firstName · req / lastName / salutation / gender | text | |
| email | text | match key (Gmail sync later) |
| accountId · req | ref → Account | belongs to an Account |
| jobTitle | text | |
| role | enum | CEO · COO · CIO · CFO · … |
| mobileNo / phone | text | |
| linkedin | text | |
| ownerId | ref → User | |
| originLeadId | ref → Lead | |
| lastInteractionAt | derived | "last touch" |
| emailOptOut | bool | GDPR |
| verifiedEmail / verifiedPhone | text | carried from lead |
| decisionRole | enum | Champion · Decision-maker · Influencer · Blocker |

---

## 4 · Opportunity — Deals · child of Contact (`opportunities`)

**Purpose.** The deal. Many contacts (one primary); belongs to the Account; back-links to its Lead.

**Where it surfaces.** `/d/opportunities` (Board **+** List toggle) · `/d/opportunities/[id]` (record:
stakeholders, commercial + MSA, timeline) · `/d` dashboard (pipeline, forecast, closed-won) · New-
opportunity create modal.

**Behaviours & rules.**
- Created at **conversion** (stage "Demo Booked") *or* manually via **New opportunity**
  (`createOpportunity` — find-or-creates the stage so it works on an unseeded DB).
- **Stage** is a config table (7 stages: Demo Booked → Qualified → Proposal → Negotiation → Pending
  Payment → Closed Won → Closed Lost).
- `value` = primary quote **subtotal** if a Commercial Document exists, else `estimatedValue`.
- Dashboard forecast = Σ value × stage weight; win rate = ClosedWon / (ClosedWon+ClosedLost).
- Timeline currently derives from the opportunity's contacts (interactions has no `opportunityId`).

**Feature notes _(edit)_**
- _…_
- _…_

**Fields**

| Field | Type | Notes _(edit)_ |
|---|---|---|
| name · req | text | |
| accountId · req | ref → Account | |
| stageId · req | ref → Opportunity Stage | |
| primaryContactId | ref → Contact | starred |
| contacts[] | join | many, one `isPrimary` |
| leadId | ref → Lead | back-link to origin |
| estimatedValue | currency | pre-quote gut figure |
| value | derived | quote subtotal, else estimated |
| oneOffValue / expectedValue | currency | |
| probability | % | |
| currency / exchangeRate | ref / num | |
| expectedCloseDate / closedAt / openedAt | date | |
| ownerId | ref → User | |
| nextStep | text | "what happens next" |
| lostReason / lostNotes | ref / text | |
| source / industry / territory | ref | carried from lead |

---

## 5 · Opportunity ↔ Contact — join (`opportunity_contacts`)

**Purpose.** Many-to-many link between an Opportunity and its stakeholders, with exactly one primary.

**Behaviours & rules.** Created on conversion (primary = the converted contact) and when a primary is
set on manual opportunity create. Drives the "Stakeholders" panel + `primaryName` in list/board views.

**Feature notes _(edit)_** · _…_

**Fields**

| Field | Type | Notes _(edit)_ |
|---|---|---|
| opportunityId · req | ref | |
| contactId · req | ref | |
| isPrimary | bool | exactly one true per opp |

---

## 6 · MSA — Opportunity-level contract (`msas`)

**Purpose.** A signed master service agreement — its own object, **separate** from the money chain.

**Where it surfaces.** `/d/msas` (list, off the sidebar) · reached from the Opportunity record's
Commercial card · New-MSA create modal.

**Behaviours & rules.** Created via **New MSA** (`createMsa`), which denormalises the account from the
chosen opportunity. Status lifecycle: Draft → Sent → Signed → Active → Expired → Terminated. Not a
status of Quote/Invoice/Receipt.

**Feature notes _(edit)_**
- _… (renewal reminders? auto-renew handling? e-sign integration?)_

**Fields**

| Field | Type | Notes _(edit)_ |
|---|---|---|
| opportunityId · req | ref | |
| accountId | ref | denormalised from the opp |
| documentNumber / title | text | MSA-0001 |
| status | enum | Draft · Sent · Signed · Active · Expired · Terminated |
| effectiveDate / expiryDate | date | |
| termMonths / autoRenew / noticePeriodDays | num/bool | |
| governingLaw | text | |
| contractValue / currency | currency | TCV over term (informational) |
| signedByContactId / signedByUserId / signedAt | ref/date | |
| documentUrl / externalId | text | signed PDF · e-sign envelope |
| parentMsaId | ref | amendment → original |

---

## 7 · Commercial Document — Quote → Invoice → Receipt (`commercial_documents`)

**Purpose.** The money chain: one status-driven record per opportunity. Its **subtotal feeds
`Opportunity.value`**.

**Where it surfaces.** `/d/quote` (list, off the sidebar; renamed from "Documents") · reached from the
Opportunity record · New-quote create modal.

**Behaviours & rules.** Created via **New quote** (`createQuote`). `status` advances Quote → Invoice →
Receipt. `subtotal` (net, ex-VAT) is the single source of truth for deal value.

**Feature notes _(edit)_**
- _… (line-item editor to derive subtotal? Invoice/Receipt transitions? PDF generation?)_

**Fields**

| Field | Type | Notes _(edit)_ |
|---|---|---|
| opportunityId · req | ref | one per opp (current) |
| status · req | enum | Quote · Invoice · Receipt |
| documentNumber | text | QUO-0012 → INV-0012 |
| lineItems[] | child | see §8 |
| subtotal | derived | **feeds Opportunity.value** |
| tax / total | derived | document only |
| currency | ref | mirrors the opp |
| issuedAt / paidAt / dueDate / validUntil | date | |
| pdfUrl / externalId / paymentMethod / notes | text | |

---

## 8 · Line Item (`line_items`)

**Purpose.** A priced line on a Commercial Document, referencing a catalog Product.

**Behaviours & rules.** Name/price snapshotted at add-time (catalog edits don't rewrite history);
`lineTotal` = qty × unitPrice − discount. _(No editor UI yet — created via seed/API.)_

**Feature notes _(edit)_** · _…_

**Fields**

| Field | Type | Notes _(edit)_ |
|---|---|---|
| documentId · req | ref | |
| productId | ref → Product | |
| name | text (snapshot) | |
| quantity | num | |
| unitPrice | currency | defaults from listPrice |
| discountPct / discountAmt | num | |
| termMonths | int | recurring → ARR/TCV |
| lineTotal | derived | |

---

## 9 · Product — catalog / price book (`products`)

**Purpose.** The price book that line items reference.

**Where it surfaces.** `/d/products` (list) · Add-product create modal.

**Behaviours & rules.** Created via **Add product** (`createProduct`). `active=false` retires a SKU
without deleting history.

**Feature notes _(edit)_** · _…_

**Fields**

| Field | Type | Notes _(edit)_ |
|---|---|---|
| sku · unique · req | text | e.g. PRO-SEAT |
| name · req | text | |
| description | text | |
| listPrice | currency | |
| currency | ref | |
| unit | enum | per seat · per user · flat · per day |
| billingFrequency | enum | one-off · monthly · annual |
| productLine | enum | Pro · Kit · KIT · Insights · Services |
| active | bool | |

---

## 10 · Interaction — activity (`interactions`)

**Purpose.** The unified reply / call / engagement timeline for a person or deal.

**Where it surfaces.** Opportunity record timeline · (later) `/o/replies` + contact record.

**Behaviours & rules.** Inbound is **webhook-driven** from lemlist (`app/api/webhooks/lemlist`,
`lib/lemlist/*`), **idempotent on `lemlistActivityId`**. Gmail email interactions arrive later (see
`docs/gmail-sync.md`). Currently attaches to lead/contact/account — **no `opportunityId` column yet**
(opp timeline derives from the opp's contacts).

**Feature notes _(edit)_**
- _… (add opportunityId link? unify lemlist + Gmail streams?)_

**Fields**

| Field | Type | Notes _(edit)_ |
|---|---|---|
| leadId / contactId / accountId | ref | who |
| channel | enum | email · linkedin · call |
| direction | enum | inbound · outbound |
| kind | enum | reply · sent · opened · call · note · … |
| subject / body | text | |
| source | enum | lemlist · dialer · manual · gmail |
| lemlistActivityId | unique | idempotency key |
| messageId / meta | text/json | provider id · raw payload |
| occurredAt | datetime | activity time |

---

## 11 · Task (`tasks`)

**Purpose.** A to-do, optionally linked to a lead / contact / opportunity.

**Where it surfaces.** `/o/tasks` (Today / Overdue / Upcoming). _(Deals-side tasks share the model.)_

**Feature notes _(edit)_** · _…_

**Fields**

| Field | Type | Notes _(edit)_ |
|---|---|---|
| title · req | text | |
| dueDate · req | date | |
| status | enum | open · done |
| assignedTo | ref → User | |
| leadId / contactId / opportunityId | ref | optional links |
| priority / type | enum | |
| lemlistTaskId | text | call tasks pulled from lemlist |

---

## 12 · User (`users`)

**Purpose.** An authenticated team member; drives ownership + RBAC.

**Where it surfaces.** `/o/admin` (admin console) · login · account menu (footer).

**Behaviours & rules.** Email+password (bcrypt) + Google SSO (dormant until creds). Roles Admin >
Member > Read-only (assigned; enforcement beyond the admin console is on the roadmap). Lockout guards
protect the last active admin.

**Feature notes _(edit)_** · _…_

**Fields**

| Field | Type | Notes _(edit)_ |
|---|---|---|
| name · req | text | |
| email · unique · req | text | login + Gmail key |
| role · req | enum | Admin · Member · Read-only |
| passwordHash / googleSub / image | text | |
| active | bool | |
| gmailConnected | bool | |
| lastLoginAt | datetime | |

---

## 13 · Config tables — status/source/stage as data

**Purpose.** Statuses, sources and stages are **rows, not enums** — reorderable/recolourable by admins.

**Behaviours & rules.** Seeded from `lib/db/seed.ts`; Opportunity stages also set in prod via
`scripts/neon/deal_stages.sql`. Each row: `label`, `color`, `position`.

**Feature notes _(edit)_** · _… (admin UI to edit these?)_

| Table | Seed values |
|---|---|
| **Lead Status** | New · In sequence · Replied · Meeting booked · Unqualified · Junk |
| **Lead Source** | Lemlist sequence · Referral · Inbound · Event · Manual |
| **Opportunity Stage** | Demo Booked · Qualified · Proposal · Negotiation · Pending Payment · Closed Won · Closed Lost |
| _extra: `type`_ | Opportunity Stage rows carry Open · Won · Lost |

---

## 14 · Status Change Log — audit (`status_change_logs`)

**Purpose.** An append-only audit of status transitions (Lead + Opportunity).

**Feature notes _(edit)_** · _… (surface a history timeline on records?)_

**Fields**

| Field | Type | Notes _(edit)_ |
|---|---|---|
| parentType · req | enum | lead · opportunity |
| parentId · req | ref | |
| fromStatus / toStatus | text | |
| changedBy | ref → User | |
| changedAt | datetime | |

---

## Appendix · Not-yet-an-object (features to formalise)

- **Discovery framework (Demo mode).** The `/o/demo` live-discovery coach scores a transcript against a
  discovery checklist (`lib/demo/discovery.ts`). Currently a hardcoded array; a future **Discovery
  Framework** object (items + keywords, per team) would make it editable and nestable onto a record.
  _Notes (edit):_ _…_
- **Interaction ↔ Opportunity link.** Adding `interactions.opportunityId` would make the opp timeline
  a hard link rather than a contact-derived one. _Notes (edit):_ _…_

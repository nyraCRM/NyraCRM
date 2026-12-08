# GTM Engine — Plan & Data Model

_Status: design draft · owner: Prashanth · last updated: 2026-07-17_

This document is the source of truth for turning GTM Engine into a
relationship-and-deal-centric CRM with **two operating modes — Outreach and Deals**.
It captures the philosophy, the object model, recommended fields per object, the
money-flow rule, and the architectural shape. Nothing here is built yet — it is the
spec we build from.

**Phasing:** we ship in two releases — **V1 is Outreach only, V2 adds Deals** (see §1.6). The
model is specced whole so V2 is purely additive.

**Design:** UI follows the tokens in `app/globals.css` (colour, type, surfaces, components).

**Lead/Deal architecture:** the Lead and Deal object model + the conversion seam are now adopted
from **Frappe CRM** and specified in `docs/lead-deal-architecture.md`, which **refines this
document** — most notably it introduces a **first-class Lead entity** (superseding the earlier
"no separate Lead / Contact-as-lead" stance in §1 and §9). Read that doc alongside this one.

---

## 1 · Vision

We are shifting from a **campaign-first** prospecting tool to a **relationship-first CRM**.

- The centre of gravity moves from "a list of accounts I'm working" to a graph of
  **people → the companies they work at → the deals in flight → a timeline of every
  interaction**.
- **An opportunity is earned, not assumed.** Nothing becomes a deal until a real
  communication has taken place. Cold, untouched prospects live on the contact
  record — never on the pipeline board. This keeps the pipeline honest.

### Kept from the GTM Engine
- Accounts & Contacts data model (seeds the CRM directly).

### Provider choices
- **Enrichment: Prospeo** to start (verified email/phone), behind a swappable enrichment interface.
- **Outreach execution:** the marketplace supports a local CRM sequencer and provider-contributed sequencing agents. Lemlist is one optional integration. See the [marketplace brief](../PRODUCT.md#agent-catalog-and-execution) for sequencing, cold prospecting, research and connection options.

### Shelved but not deleted (modular, re-integrate later)
- AI messaging / research (Claude) → future action on the Contact record that logs an interaction.
- Clay enrichment → optional later provider behind the same enrichment interface.

---

## 1.5 · Two operating modes

The app opens on a **welcome screen** that asks which mode you're working in. Both modes sit
over the *same* Accounts and Contacts — they are two surfaces on one funnel, not two apps.

| | **Outreach mode** (SDR) | **Deals mode** (AE) |
|---|---|---|
| Stage of funnel | Pre-opportunity | Post-opportunity |
| Goal | Book the demo / land a qualified conversation | Move pipeline to Closed Won |
| Primary object | Lead (first-class; no Account/Contact yet) | Opportunity |
| Core surfaces | Leads, enrichment, sequences, call tasks, replies | Pipeline board, quotes, forecast |
| Headline KPIs | Emails sent, reply rate, meetings booked | Pipeline value, win rate, closed won |

**The bridge between them** is our locked rule: a **booked demo / positive reply in Outreach is
the communication that creates an Opportunity in Deals.** That handoff is the single seam where a
lead graduates from one mode to the other. The new Opportunity lands on the pipeline at
**Demo Booked** — its first stage — and advances to **Qualified** only once the demo has taken
place and the deal is genuinely worth pursuing.

### Outreach integrations

The workspace can run sequences locally or connect a sales tool. The selected executor owns the cadence. Replies, activities and call tasks belong on the associated CRM record.

Prospeo is an optional enrichment provider. Lemlist contributes campaign operations when connected. Other tools can supply leads through the inbound API, consume outbound webhooks or use CRM actions over MCP.

### Data-model additions for Outreach

On **Contact** (acting as a Lead in Outreach):
| Field | Type | Notes |
|---|---|---|
| verifiedEmail / verifiedPhone | text | From enrichment (Prospeo) |
| enrichmentStatus | enum | Not enriched · Enriching · Enriched · Failed |
| enrichmentSource | enum | Prospeo · Clay · manual |
| External record and campaign IDs | text | Optional links maintained by a connected provider |
| outreachStatus | enum | Not started · In sequence · Replied · Meeting booked · Bounced/Unsub |

Record the originating service on synced interactions. A synced call task can carry the external task ID used to report completion.

---

## 1.6 · Release phasing (V1 / V2)

We ship the funnel in two releases. **V1 is Outreach only; V2 adds Deals.** The data model below
is designed whole so V2 slots on without a migration, but only the Outreach surface is built first.

### V1 — Outreach (the SDR pipeline)
The first release is the **top of the funnel end-to-end**:
- **Leads** — Contacts worked as leads, with owner, status and last touch.
- **Enrichment** — resolve verified email/phone/LinkedIn + firmographics and an ICP score.
  Prospeo is the initial provider; a second vendor slots in behind the same interface _(name TBD)_.
- **Sequences** — run outreach locally or enroll leads through an optional integration.
- **Call tasks & replies** — review tasks and replies from local outreach and connected services.

- Underneath: the shared **Accounts** and **Contacts** model, plus **Interactions** and **Tasks**.

**What a booked demo does in V1:** it is captured as a **Meeting interaction** and sets the
Contact's `outreachStatus = Meeting booked`. The Opportunity-creation seam is **defined but
dormant** — there is no pipeline to promote into yet. These "meeting booked" contacts are the
backlog that V2's Deals pipeline picks up on day one.

**Not in V1:** Opportunities / pipeline board, Commercial Documents (quote/invoice/receipt),
Products, deal forecasting, the Deals-mode dashboard. The welcome screen leads with Outreach;
the Deals card is present but marked _coming in V2_.

### V2 — Deals (the pipeline)
V2 lights up the **post-opportunity** half:
- **Opportunities** on the pipeline board — stages Demo Booked → Qualified → Proposal →
  Negotiation → Pending Payment → Closed Won / Closed Lost.
- **Commercial Document** (Quote → Invoice → Receipt) built from Line Items → Products (SKUs);
  deal value derived from the quote.
- **Forecast** and the Deals-mode dashboard.
- **The seam goes live:** a booked demo / positive reply in Outreach now **creates an
  Opportunity** at Demo Booked — activating the handoff described in §1.5.

> Everything in §2–§6 (full object model, fields, money flow, Gmail sync) is specced now so V2 is
> additive. Fields that only matter to Deals simply go unused in V1.

---

## 2 · Object hierarchy

_Locked 2026-07-19._ Outreach holds **Leads only** — a Lead is the denormalised home for a
cold prospect (person + company *string* + enrichment/outreach state). **No Account or Contact
objects exist in Outreach.** Conversion (a booked demo / positive reply) is the single seam that
mints the entire Deals-side graph — see `docs/lead-deal-architecture.md` §5. Full field lists for
every object live in `docs/object-fields.md`.

```
OUTREACH                        DEALS  (born at conversion)
────────                        ─────────────────────────────
Lead  ──convert──▶  Account  (SUPREME PARENT · company)
                    └── Contact  (person · child of Account)
                        └── Opportunity  (created only after a communication)
                            ├── Contacts:     many, one flagged PRIMARY
                            ├── Interactions: call · meeting · email · note
                            ├── MSA           (signed contract — its own document)
                            └── Commercial Document (single record, status-driven):
                                   Quote ──closed──▶ Invoice ──marked paid──▶ Receipt
                                   built from Line Items → referencing Products (SKUs)
```

**Structural notes**
- **Account is the supreme parent** and exists **only in Deals**. It is born at conversion
  (de-duped by domain/name), never spawned by a cold Outreach lead — this is what keeps the
  Account/Contact graph free of junk.
- `Account → Contact → Opportunity` is the tree. An Opportunity displays nested under its
  **primary contact**, but because it references **multiple Contacts** (many-to-many, one
  primary) it structurally belongs to the **Account**.
- **Interactions** attach to a Lead (Outreach) or to a Contact + optionally an Opportunity
  (Deals) — same shape either way, so rolling one up is trivial.
- **MSA** is a signed contract that sits under the Opportunity as **its own document**, separate
  from the money chain (it is *not* a Quote/Invoice/Receipt status).
- **Commercial documents** (Quote → Invoice → Receipt) and MSAs never exist at the contact
  level — only under an Opportunity.

---

## 3 · Tenancy & users

**Single-tenant, multi-user.** One shared instance for GTM Engine; several people use it.

- **No tenant partitioning** — one shared database, no `orgId` on every row, no tenants table.
- **Auth required** — real login, sessions, identity behind every action.
- **Ownership & attribution are first-class** — `ownerId` / `assignedTo` / `createdBy`
  appear across the core objects.
- **Storage conclusion:** DB-backed from the start (single shared database + auth
  layer). The clickable prototype may stay on localStorage; the real build does not.

### Roles (recommended — minimal)
| Role | Can do |
|---|---|
| **Admin** | Manage users, product catalog, settings; full data access. |
| **Member** | Full CRUD on CRM records; cannot manage users/catalog. |
| **Read-only** _(optional)_ | View pipeline and records; no edits. |

_No granular per-field/record permissions until the pain is real._

### Visibility (recommended)
**Shared with "mine" filters** — everyone sees all records; ownership drives filtering
and accountability ("My pipeline", "My tasks"), not access walls. The dashboard's
"Needs you today" scopes to the logged-in user; nothing is hidden.

---

## 4 · Money flow rule

**Money has a single source of truth: the quote.** No double-entry; the forecast can
never drift from what was actually quoted.

Because an opportunity is born from a conversation *before* a formal quote exists,
value is **estimated first, then derived**:

```
No quote yet   →  value = estimatedValue   (manual gut-figure, set on creation)
Quote exists   →  value = quote subtotal   (derived, read-only, source of truth)
```

- The field that feeds `Opportunity.value` is the quote's **subtotal (net, ex-VAT)** —
  VAT and gross total stay on the document only. We forecast revenue we keep, not VAT.
- `currency` inherits from the quote once it exists.
- Optional `valueOverride` flag: an escape hatch to hold a pipeline figure that differs
  from the quote (e.g. mid-renegotiation). Off by default.

```
estimatedValue (manual)
      │  quote drafted
      ▼
Quote.subtotal  ──►  Opportunity.value   (now read-only, derived)
      │  deal closes → Invoice (same figures)
      │  marked paid → Receipt
      ▼
Closed-won value = the final document subtotal
```

### SaaS convention (recommended)
Subscriptions make a single "value" ambiguous. Recommended headline is **ARR**, with
one-off/services tracked separately:

```
Opportunity.value (ARR)  = Σ recurring lines, annualised
Opportunity.oneOffValue  = Σ one-off lines (setup, services)
```

---

## 5 · Fields per object

Convention present on **every** object (not repeated below): `id`, `createdAt`,
`updatedAt`, `createdBy` → User, `source` (manual / gmail / import / enrichment).
Legend: **req** = required, _derived_ = computed, _ext_ = extended/optional.

### 5.1 · Account (Company)
| Field | Type | Notes |
|---|---|---|
| name | text · req | Legal/trading name |
| domain | text | Natural key for dedup + email matching |
| sector | enum | Legal, Finance, Construction, Healthcare, Professional Services, Manufacturing, Retail, Insurance, Banking, Technology |
| lifecycleStatus | enum | Lead · Active · Customer · Churned (company-level; NOT deal stage) |
| hq / location | text | City + country |
| employeeCount | number/band | Size band usually enough |
| fitScore | number 1–10 | ICP fit |
| primaryContactId | ref → Contact | Main relationship |
| ownerId | ref → User | Who runs this relationship |
| _ext_ | | country/region, currency, phone, linkedInUrl, annualRevenue, tags[], description, parentAccountId, lastActivityAt _(rollup)_, openOpportunityValue _(rollup)_, customFields (JSON) |

### 5.2 · Contact (Person)
| Field | Type | Notes |
|---|---|---|
| firstName / lastName | text · req | Store split, not one "name" |
| email | text · req | Match key for Gmail sync (consider emails[]) |
| accountId | ref → Account · req | Their company |
| jobTitle | text | Free text |
| role | enum | CEO, COO, CIO, CFO, Head of Ops/Growth/Transformation/Innovation, Director, VP, Other |
| phone | text | Mobile/direct |
| linkedInUrl | text | Key channel |
| ownerId | ref → User | |
| lastInteractionAt | datetime · _derived_ | Powers "last touch" |
| emailOptOut | bool | GDPR consent — core given UK/EU |
| _ext_ | | seniority, decisionRole (Champion/Decision-maker/Influencer/Blocker), timezone, preferredChannel, tags[], notes, customFields (JSON) |

### 5.3 · Opportunity (Deal)
| Field | Type | Notes |
|---|---|---|
| name | text · req | e.g. "Cognitive OS rollout" |
| accountId | ref → Account · req | Owning company |
| stage | enum · req | Demo Booked · Qualified · Proposal · Negotiation · Pending Payment · Closed Won · Closed Lost |
| estimatedValue | currency · manual | Early figure, before any quote |
| value | currency · _derived_ | = primary quote subtotal if it exists, else estimatedValue (headline = ARR) |
| oneOffValue | currency · _derived_ | Σ one-off lines |
| valueOverride | bool · _ext_ | Stop deriving; hold a manual figure |
| currency | enum · _derived_ | Inherits from quote (manual before) |
| contactIds | ref[] → Contact · req | Multi-stakeholder |
| primaryContactId | ref → Contact · req | The starred one |
| ownerId | ref → User · req | The deal's rep |
| expectedCloseDate | date | Drives forecasting |
| openedAt | date | When the communication created it |
| triggerInteractionId | ref → Interaction | The conversation that earned the opportunity |
| nextStep | text | **Core** — the single most-used field: "what happens next" |
| _ext_ | | probability (%), lostReason (Price/Timing/Competitor/No decision/No budget), closedAt, productLine, campaignId, weightedValue _(rollup)_, customFields (JSON) |

### 5.4 · Interaction (Activity: call · meeting · email · note)
One object, `type` discriminator, attachable to a Contact and optionally an Opportunity.
| Field | Type | Notes |
|---|---|---|
| type | enum · req | call · meeting · email · note |
| contactId | ref → Contact · req | Always tied to a person |
| opportunityId | ref → Opportunity | Optional — set once it rolls up |
| userId | ref → User | Who logged it / whose mailbox it synced from |
| direction | enum | inbound · outbound |
| subject / title | text · req | Short line |
| body | rich text | Content / summary |
| occurredAt | datetime · req | When it happened (≠ createdAt) |
| **email-specific** | | gmailMessageId (unique — dedup), gmailThreadId, fromAddress, toAddresses[], syncedFrom (gmail/manual/bcc) |
| _ext_ | | durationMins, outcome (Connected/No answer/Voicemail), attendees[], location/link, attachments[] |

### 5.5 · Commercial Document (Quote → Invoice → Receipt)
Single record, status-driven; will later be owned by a billing connector — keep it thin.
An **MSA** (master service agreement) is a *separate* Opportunity-level contract document — **not**
a status of this money chain. Its fields live in `docs/object-fields.md`.
| Field | Type | Notes |
|---|---|---|
| opportunityId | ref → Opportunity · req | One per opp (current assumption) |
| status | enum · req | Quote · Invoice · Receipt |
| documentNumber | text | Human ref (QUO-0012 → INV-0012) |
| lineItems[] | array | See Line Item below |
| subtotal | currency · _derived_ | Σ lineTotals — **feeds Opportunity.value** |
| tax (VAT) | currency · _derived_ | Document only |
| total | currency · _derived_ | inc-VAT — document only |
| currency | enum | Mirrors the opportunity |
| issuedAt | date | Quote sent date |
| paidAt | date | Set when → Receipt |
| _ext_ | | dueDate, validUntil, pdfUrl, externalId (billing tool), paymentMethod, notes/terms |

### 5.6 · Line Item (on a Commercial Document)
| Field | Type | Notes |
|---|---|---|
| productId / sku | ref → Product · req | Catalog link |
| name / description | text (snapshot) | Copied at add-time so catalog edits don't rewrite history |
| quantity | number · req | Seats, days, etc. |
| unitPrice | currency | Defaults from listPrice, overridable |
| discountPct / discountAmt | number | Per-line discount |
| term | number (months) | For recurring lines — drives ARR/TCV |
| lineTotal | currency · _derived_ | qty × unitPrice − discount |

### 5.7 · Product (Catalog / Price Book)
| Field | Type | Notes |
|---|---|---|
| sku | text · unique · req | Stable code, e.g. PRO-SEAT |
| name | text · req | "Pro — per seat" |
| description | text | Appears on the quote |
| listPrice | currency · req | Default unit price |
| currency | enum | Or one price per currency |
| unit | enum | per seat / per user / flat / per day |
| billingFrequency | enum | one-off · monthly · annual |
| productLine | enum | Pro / Kit / KIT / Insights / Services |
| active | bool | Retire without deleting history |

### 5.8 · Task
| Field | Type | Notes |
|---|---|---|
| title | text · req | What to do |
| dueDate | date · req | Drives Today/Overdue/Upcoming |
| status | enum | open · done |
| assignedTo | ref → User | Who owns it |
| contactId | ref → Contact | Optional link |
| opportunityId | ref → Opportunity | Optional link |
| _ext_ | | priority (Low/Med/High), type (Call/Email/Follow-up/Admin), reminderAt, completedAt, notes, recurrence |

### 5.9 · User
| Field | Type | Notes |
|---|---|---|
| name | text · req | Display name |
| email | text · unique · req | Login + key for Gmail connection |
| role | enum · req | Admin · Member · Read-only |
| avatar / initials | text | UI |
| gmailConnected | bool | Mailbox linked for sync |
| active | bool | Deactivate without deleting history |

---

## 6 · Email sync (Gmail)

Goal: each synced email becomes a **permanent** email Interaction that survives
independently of Gmail (snapshot, not a live reference).

- **Approach:** Gmail API + per-user OAuth (each user connects their own mailbox).
  Start with polling / "Sync now"; add push (watch + Pub/Sub) later.
- **Matching:** message from/to address ↔ `Contact.email`. Matched → email Interaction
  on that Contact; if the contact is on an Opportunity, it surfaces there too.
  Unmatched senders → skipped (optionally offer to create a contact).
- **Permanent:** snapshot subject/body/from/to/timestamp onto the record; dedup by
  `gmailMessageId`; keep `gmailThreadId` for conversation grouping.
- **Optional fallback:** BCC/forwarding address for one-off logging.

---

## 7 · Proposed app structure (restructure)

Break the current 3,161-line `page.tsx` into a routed app with a persistent dark rail, gated by
a **welcome / mode-select screen**. Shared shell; the nav and dashboard reconfigure per mode.
```
/                        → Welcome — choose Outreach or Deals mode

OUTREACH MODE (SDR · pre-opportunity)
/o                       → Outreach dashboard (emails, reply rate, meetings booked, tasks)
/o/leads                 → Leads (enrichment status, sequence step, outreach status)
/o/outreach              → Native sequences
/o/replies               → Replies to action (convert → Opportunity)
/o/accounts              → Target accounts

DEALS MODE (AE · post-opportunity)
/d                       → Deals dashboard (pipeline value, forecast, activity feed)
/d/pipeline              → Opportunity Kanban board (+ list toggle)
/d/opportunities/[id]
/d/accounts  ·  /d/accounts/[id]
/d/contacts  ·  /d/contacts/[id]   → contact-first record ★
/d/documents             → Quote/Invoice/Receipt records
/d/products              → Catalog (Admin)

SHARED
/tasks                   → Today / Overdue / Upcoming (both modes)
/settings                → Users, optional service connections, catalog
```

---

## 8 · Open decisions (to confirm)

Recommendations in **bold**; these are the last items before the model is fully locked.

1. Pipeline value shown **net (ex-VAT)** vs gross.
2. Pre-quote window: **estimated-then-derived** vs value blank until a quote exists.
3. Line items: **small Product Catalog** vs free-text.
4. Headline deal value: **ARR (one-off tracked separately)** vs single TCV/total.
5. Roles: **Admin / Member (+ optional Read-only)** — enough?
6. Visibility: **shared with "mine" filters** vs private-by-owner.
7. When should deal-side mailbox sync ship?
8. How should sequence activity and one-to-one deal correspondence appear together?


---

## 9 · Locked so far

- Relationship-first; opportunity earned by a communication.
- **Hierarchy (locked 2026-07-19):** Account (supreme parent, **Deals only**) → Contact →
  Opportunity → (interactions + MSA + single commercial document). **Outreach holds Leads only**;
  Account + Contact + Opportunity are all born at conversion (see `docs/lead-deal-architecture.md`).
- Opportunity ↔ Contacts many-to-many with a primary; belongs to the Account.
- Commercial document is one status-driven record: Quote → Invoice → Receipt.
- **MSA** is a separate Opportunity-level contract document, distinct from the money chain.
- Quote built from Line Items referencing a Product catalog (SKUs).
- Money single-sourced from the quote subtotal (net); estimated before a quote exists.
- Single-tenant, multi-user → DB-backed, auth, ownership everywhere.
- **Two operating modes over one funnel** — Outreach (SDR, pre-opportunity) and Deals (AE,
  post-opportunity); a welcome screen selects mode; a booked demo is the seam that creates an Opportunity.
- **Pipeline stages:** Demo Booked → Qualified → Proposal → Negotiation → Pending Payment → Closed Won / Closed Lost. Deals enter
  at **Demo Booked** (the seam) and are qualified after the demo actually happens.
- **Outreach:** the workspace can use native sequences or connect its preferred sales tools.
- **Release phasing: V1 = Outreach only; V2 = Deals.** V1 ships the SDR pipeline (leads,
  enrichment, sequences, call tasks, replies); a booked demo is captured as a meeting and
  the opportunity seam stays dormant. V2 adds the pipeline, quotes and forecast and activates the
  seam. Model is specced whole so V2 is additive (§1.6).

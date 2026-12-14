# Lead & Deal Architecture (adopted from Frappe CRM)

_Status: architecture decision · owner: Team · last updated: 2026-07-19_

We are adopting the **lead → deal architecture of [Frappe CRM](https://github.com/frappe/crm)**
as the blueprint for Nyra's Leads now, and for Deals later. We take the **model and
logic**, not the framework — Frappe is Python + MariaDB + its own doctype runtime; we
re-implement the same shape on our portable stack (Next.js + Postgres + Drizzle, per
`docs/portability.md`).

This doc is the source of truth for the Lead/Deal object model and the conversion seam. It
**refines `docs/crm-plan.md`** — see §7 (Reconciliation) for what changes.

---

## 1 · Why Frappe CRM's model

Frappe CRM has a mature, battle-tested separation:

- **Lead** is a first-class record holding *denormalised* person + company fields inline — a
  lead can exist with just a name, email and an organisation *string*, before any linked
  Contact or Account exists.
- **Status is data, not a hardcoded enum** — a configurable, ordered, coloured status table.
- **Conversion is the seam**: a lead is *converted* into a **Contact + Organization + Deal** in
  one operation, with de-duplication and field mapping. This is precisely our "a booked demo /
  positive reply creates an opportunity" rule, made concrete.
- **Deal** references an Organization + many Contacts (one primary), links back to the
  originating Lead, and derives value from line-item totals.

That maps cleanly onto our funnel and lets Deals (V2) be built from the same conversion logic.

---

## 2 · Naming map (Frappe CRM → Nyra)

| Frappe CRM doctype | Nyra entity | Notes |
|---|---|---|
| CRM Lead | **Lead** | First-class, denormalised. New. |
| CRM Organization | **Account** | Our existing "Account". |
| Contact | **Contact** | Our existing "Contact". |
| CRM Deal | **Opportunity** | Our existing "Opportunity" / Deals-mode card. |
| CRM Lead Status | **Lead Status** | Configurable status table. |
| CRM Deal Status | **Opportunity Stage** | Our pipeline stages. |
| CRM Lead Source | **Lead Source** | Configurable source table. |
| CRM Task / Call Log / Note / Communication | **Task / Interaction** | Our shared activity model. |
| CRM Service Level Agreement | **SLA** (later) | Response-time tracking. |
| CRM Products / line items | **Line Items → Products** | Feeds `net_total` → Opportunity value. |

We keep our own vocabulary (Account, Opportunity) in the UI and code; the *shape* is Frappe's.

---

## 3 · The Lead entity

A Lead carries denormalised identity + firmographics (from Frappe) **plus** our Outreach
enrichment/execution fields.

**From Frappe CRM Lead:**
| Field | Type | Notes |
|---|---|---|
| firstName · req | text | Person. `leadName` derived. |
| lastName / middleName / salutation / gender | text | |
| email / mobileNo / phone | text | Match keys for de-dup on convert |
| status · req | ref → Lead Status | Configurable (see §4) |
| leadOwner | ref → User | Assignment / "my leads" |
| converted | bool | Set true on conversion |
| organization | text | Company **name string** (not a link yet) |
| website / companyDescription / noOfEmployees / annualRevenue | text/num | Firmographics |
| jobTitle | text | |
| industry / territory / source | ref → config tables | |
| linkedin / twitter / facebook | text | Social |
| products[] + total + netTotal | table + currency | Optional early quote figure |
| lostReason / lostNotes | ref / text | Junk / lost handling |
| statusChangeLog[] | table | Audit of status transitions |
| SLA block: sla, responseBy, firstRespondedOn, firstResponseTime, communicationStatus | mixed | Response tracking (later) |

**Nyra additions (Outreach):**
| Field | Type | Notes |
|---|---|---|
| verifiedEmail / verifiedPhone | text | From enrichment (Prospeo) |
| enrichmentStatus | enum | Not enriched · Enriching · Enriched · Failed |
| enrichmentSource | enum | Prospeo · Vendor 2 · manual |
| lemlistLeadId / lemlistCampaignId | text | Lemlist linkage |
| outreachStatus | enum | Not started · In sequence · Replied · Meeting booked · Bounced/Unsub |
| icpScore | number 0–10 | Fit + priority |

---

## 4 · Status & sources as data (not enums)

Following Frappe, statuses and sources are **rows in config tables**, each with `label`,
`colour`, `position`, so admins reorder/recolour without a code change.

- **Lead Status** — seed: `New · In sequence · Replied · Meeting booked · Unqualified · Junk`
  (Frappe defaults are New/Contacted/Nurture/Qualified/Unqualified/Junk; we tune labels to the
  outreach funnel).
- **Opportunity Stage** — seed: `Demo Booked · Qualified · Proposal · Negotiation · Pending Payment · Closed Won · Closed Lost`
  (our locked pipeline).
- **Lead Source** — seed: `Lemlist sequence · Referral · Inbound · Event · Manual`.

---

## 5 · The conversion seam — `convertToOpportunity()`

Direct port of Frappe's `convert_to_deal()`. Triggered by the Outreach handoff (a booked demo
or positive reply). **This is the *sole* birth point of the Account and Contact objects** —
Outreach holds Leads only, so nothing upstream creates them (locked 2026-07-19, §7). Within one
transaction:

1. **Permission check** — writer on the Lead.
2. **De-dup + create Account** from `lead.organization` (match by name/domain; if it exists,
   link it and copy any enrichment).
3. **De-dup + create Contact** from the lead's person fields (match by `email`; else create).
4. **Create Opportunity** (`create_deal` equivalent):
   - Field map (Frappe `LEAD_DEAL_FIELD_MAP`): `leadOwner → ownerId`, firmographics carried,
     compatible custom fields copied by label+type.
   - `opportunity.accountId = Account`, primary contact = the created Contact (many-to-many
     contacts table, one `primary`).
   - `opportunity.leadId = Lead` (**back-link**, so a deal always traces to its lead).
   - `stage = "Demo Booked"` (our seam entry stage), `estimatedValue` from `lead.netTotal`
     if present.
   - Carry SLA / first-response data if present.
5. **Flag the Lead**: `converted = true`, `status = "Meeting booked"` (Frappe sets "Qualified"),
   append to `statusChangeLog`.

The Lead is never deleted — it stays as the origin record, linked from the Opportunity.

```
Lead ──convertToOpportunity()──▶ Account (dedup) + Contact (dedup) + Opportunity
  │                                                         │
  └──────────────── opportunity.leadId (back-link) ◀────────┘
```

---

## 6 · The Opportunity (Deal) entity — for V2

Built from Frappe CRM Deal, using our vocabulary:

| Field | Type | Notes |
|---|---|---|
| status/stage · req | ref → Opportunity Stage | Demo Booked → … → Won/Lost |
| accountId | ref → Account | "organization" in Frappe |
| contacts[] | table (many, one `primary`) | Frappe CRM Contacts child table |
| leadId | ref → Lead | Back-link to origin |
| estimatedValue / value | currency | value derived from `netTotal` once a quote exists |
| expectedValue | currency | Frappe `expected_deal_value` |
| probability | percent | |
| expectedCloseDate / closedDate | date | |
| ownerId | ref → User | Frappe `deal_owner` |
| products[] + total + netTotal | table + currency | `netTotal` (ex-VAT) feeds `value` — matches money-flow rule |
| communicationStatus / sla | mixed | Activity + response tracking |

This is additive: V1 builds Lead + conversion; V2 lights up the Opportunity/pipeline using the
`leadId` back-link and the same status-as-data pattern.

---

## 7 · Reconciliation with `crm-plan.md`

**What changes:** `crm-plan.md` §1/§9 locked *"no separate Lead object — cold prospects live on
the Contact."* Adopting Frappe means a **first-class Lead entity** that is *converted* into
Contact + Account + Opportunity. This supersedes the "Contact-as-lead" stance.

**Why it's still consistent with the philosophy:** the spec's core rule — *an opportunity is
earned by a communication; cold prospects never sit on the pipeline* — is preserved and actually
strengthened. Cold prospects live as **Leads**; only conversion (a booked demo / positive reply)
promotes them onto the pipeline as an Opportunity. The Lead *is* the "cold prospect" home; it is
just its own table rather than an overloaded Contact.

**What stays unchanged:** Account → Contact → Opportunity hierarchy; Opportunity ↔ Contacts
many-to-many with a primary; money single-sourced from the quote/line-item `netTotal`;
single-tenant multi-user with ownership; pipeline stages; Outreach via Prospeo + Lemlist.

### 7.1 · Locked refinements (2026-07-19)

Three decisions taken this session sharpen the model. They **confirm** §5 (create-all-three at
conversion) and reject the alternative below:

1. **Outreach holds Leads only.** No Account or Contact objects exist in Outreach — a Lead is the
   denormalised home for a cold prospect (person + company *string* + enrichment/outreach state).
   The Account and Contact are born **only** at conversion (§5). *Considered and rejected:*
   eager-creating an Account + Contact at lead-creation time — it pollutes the graph with cold,
   unverified, and junk records at the noisiest point of the funnel.
2. **Account is the supreme parent** (`Account → Contact → Opportunity`) and lives only in Deals.
   De-duped by domain/name at conversion; `lifecycleStatus` (Lead · Active · Customer · Churned)
   keeps early-stage accounts filterable from customers.
3. **MSA is a new, first-class Opportunity-level object** — a signed contract, **separate** from
   the Quote → Invoice → Receipt money chain (it is not one of its statuses). See
   `docs/object-fields.md` for its fields.

### 7.2 · Locked refinement (2026-12-14)

An opportunity is a child of a contact. This supersedes the opportunity leg of §7.1.2. Account stays the parent of Contact.

- A successful lead still becomes a contact and an opportunity. That contact is the opportunity's primary contact.
- An opportunity can list several contacts. Exactly one is primary.
- Creating an opportunity from a contact makes that contact primary. The opportunity's account is copied from that contact at creation and does not follow a later primary change.

**Field reference:** every object's full field list now lives in `docs/object-fields.md`
(grounded in the Frappe CRM doctypes named in §9 below), replacing the scattered per-object tables.

---

## 8 · Mapping onto our stack (Drizzle / Postgres)

Honours `docs/portability.md` — standard Postgres via `DATABASE_URL`, Drizzle migrations, no
`@vercel/*`. Illustrative Lead table:

```ts
export const leads = pgTable("leads", {
  id: uuid("id").primaryKey().defaultRandom(),
  firstName: text("first_name").notNull(),
  lastName: text("last_name"),
  email: text("email"),
  mobileNo: text("mobile_no"),
  organization: text("organization"),        // company name string, pre-Account
  jobTitle: text("job_title"),
  statusId: uuid("status_id").references(() => leadStatuses.id).notNull(),
  sourceId: uuid("source_id").references(() => leadSources.id),
  leadOwnerId: uuid("lead_owner_id").references(() => users.id),
  converted: boolean("converted").default(false),
  // outreach additions
  enrichmentStatus: text("enrichment_status"),
  enrichmentSource: text("enrichment_source"),
  lemlistCampaignId: text("lemlist_campaign_id"),
  outreachStatus: text("outreach_status"),
  icpScore: integer("icp_score"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
```

`convertToOpportunity()` becomes a **Server Action / transaction** (Node runtime), not a
Frappe controller method.

---

## 9 · Implementation phases

1. **Lead + status/source config tables** in Drizzle; seed from `lib/crm-data.ts`.
2. Wire the Leads page and contact/lead records to the DB (replace hardcoded imports).
3. Implement `convertToOpportunity()` (dedup Account + Contact, create Opportunity, back-link,
   flag Lead) — dormant target until V2, but the seam exists.
4. **V2:** Opportunity / pipeline / products / SLA, reusing the `leadId` back-link.

Frappe reference files (for fidelity): `crm/fcrm/doctype/crm_lead/crm_lead.{json,py}`,
`crm/fcrm/doctype/crm_deal/crm_deal.json`, `crm_lead_status`, `crm_deal_status`.

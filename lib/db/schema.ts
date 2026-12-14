/* Drizzle schema — Lead/Deal model adopted from Frappe CRM.
   See docs/lead-deal-architecture.md. Standard Postgres (portable per docs/portability.md). */
import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  date,
  jsonb,
  primaryKey,
  index,
  uniqueIndex,
  doublePrecision,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { LegacyDynamicLogic, ConditionGroup } from "../logic/condition-tree";
import type { LayoutEntry, RecordLayoutEntity } from "../record-layout/types";

/* ---- config tables (status / source as data, not enums) ---- */
export const leadStatuses = pgTable(
  "lead_statuses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    label: text("label").notNull().unique(),
    color: text("color"),
    position: integer("position").notNull().default(0),
    // Decouples automation from literal label text — e.g. leads-write.ts's auto-promotion-on-
    // activity looks up whichever status holds the "working" role rather than matching the string
    // "Working", so an admin can freely rename/recolor/reorder any status (Admin → Pipeline)
    // without breaking behavior. At most one status may hold a given role (enforced below).
    // lib/db/lead-statuses.ts is the single place that reads/writes this column.
    systemRole: text("system_role"), // open · working · demo_booked · pending_qualification · disqualified · null
  },
  (t) => [uniqueIndex("lead_statuses_system_role_idx").on(t.systemRole).where(sql`${t.systemRole} IS NOT NULL`)]
);

export const leadSources = pgTable("lead_sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  label: text("label").notNull().unique(),
  position: integer("position").notNull().default(0),
});

export const opportunityStages = pgTable("opportunity_stages", {
  id: uuid("id").primaryKey().defaultRandom(),
  label: text("label").notNull().unique(),
  color: text("color"),
  position: integer("position").notNull().default(0),
  // M159 — mirrors leadStatuses.systemRole (see that column's own schema comment): decouples the
  // board-drag adjacency rules (lib/pipeline/transitions.ts) and dashboard forecast weighting
  // from this row's human-editable label, so an admin can rename/reorder a stage without
  // desyncing either. Null = a plain custom stage with no special behavior attached.
  systemRole: text("system_role"),
  // M159 — per-stage forecast weight (0-100), replaces app/d/page.tsx's old hardcoded
  // STAGE_WEIGHT literal so admin-added/renamed stages get a real weight instead of silently
  // defaulting to 0. Null = not set, same 0-weight fallback the old map already had for an
  // unrecognized stage.
  probability: integer("probability"),
});

/* ---- users ---- */
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  role: text("role").notNull().default("Member"), // Admin · Manager · Member · Read-only
  active: boolean("active").notNull().default(true),
  // M170 — who this user reports to. The role hierarchy Sales Cloud gets from Roles, kept as a
  // plain self-FK instead of a separate roles tree: this org's hierarchy IS the reporting line,
  // and a second parallel structure to keep in sync earns nothing here.
  // Deliberately NOT a permission boundary — every read in this app is unscoped and stays that
  // way (see lib/auth/team.ts's header). It drives the "My team" owner filter on pipeline/
  // forecast views, so a manager can narrow to their own line without being walled off from the
  // rest. Nullable = top of the tree (or simply unset). Cycles are rejected on write
  // (updateUserManager) and, belt-and-braces, skipped by teamUserIds' visited set.
  managerId: uuid("manager_id").references((): AnyPgColumn => users.id),
  // auth: password login (bcrypt hash; null for SSO-only users) + Google SSO linkage
  passwordHash: text("password_hash"),
  googleSub: text("google_sub").unique(), // Google's stable subject id, set on first SSO login
  image: text("image"), // avatar URL (from Google)
  lastLoginAt: timestamp("last_login_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  // Per-user list-view column choices, keyed by entity: { leads: ["name","email",...], ... }.
  // Own preference, not admin-controlled — any signed-in user can set their own (see
  // lib/db/user-prefs-write.ts). Same loose JSONB-blob convention as customFields below rather
  // than a dedicated table, since this is just an ordered list of column keys per entity.
  listColumnPrefs: jsonb("list_column_prefs"),
  // Per-user record-detail-page card layout override, keyed by entity: { lead: [{cardId,span},...],
  // ... }. Own preference, same convention/shape as listColumnPrefs — see
  // lib/db/record-layout-prefs.ts. Falls back to the role-assigned named layout (M149,
  // lib/db/record-layouts.ts) then a hardcoded default (lib/record-layout/defaults.ts) when unset.
  cardLayoutPrefs: jsonb("card_layout_prefs"),
  // Per-user notification channel overrides, keyed by type: { owner_assigned: {inApp,email}, ... }.
  // Same loose JSONB-blob convention as the two prefs above — own preference, any signed-in user
  // sets their own (see lib/db/notification-prefs.ts). Only present when a user explicitly
  // overrides a type/channel away from the org-wide default (org_settings, same file); an absent
  // key means "inherit the org default", not "off".
  notificationPrefs: jsonb("notification_prefs"),
});

/* ---- disqualify reasons (M146) — admin console → Pipeline, second card ----
   The category/reason taxonomy a Disqualified lead is tagged with (leads.disqualifyCategory/
   disqualifyReason, plain text columns — this table is the admin-editable source of valid values,
   not an FK target). Replaces the fixed DISQUALIFY_REASONS array lib/leads/demo-outcome.ts used to
   hold — same "systemRole" idea leadStatuses already uses above: a reason's category/reason TEXT
   can be freely renamed, but two rows are looked up by a stable systemKey instead of their literal
   text (lib/db/disqualify-reasons.ts's getReasonByKey), so code never breaks if an admin renames
   them. */
export const disqualifyReasons = pgTable(
  "disqualify_reasons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    category: text("category").notNull(),
    reason: text("reason").notNull(),
    position: integer("position").notNull().default(0),
    // "competitor" (DemoOutcomeControl's "which competitor?" free-text sub-field) ·
    // "archived_cadence" (lib/lemlist/ingest.ts's disqualifyLeadsFromArchivedCampaigns) · null for
    // every admin-added reason. At most one row may hold a given key (enforced below).
    systemKey: text("system_key"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("disqualify_reasons_system_key_idx").on(t.systemKey).where(sql`${t.systemKey} IS NOT NULL`)]
);

/* ---- accounts (Frappe: CRM Organization) ---- */
export const accounts = pgTable("accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  domain: text("domain").unique(), // natural key for dedup + email matching
  lifecycleStatus: text("lifecycle_status").notNull().default("Lead"),
  ownerId: uuid("owner_id").references(() => users.id),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  customFields: jsonb("custom_fields"), // admin-defined fields, keyed by custom_field_defs.key
  // Soft delete (Admin-only, from the Accounts list view) — never hard-deleted: an Account can sit
  // under NOT NULL foreign keys (opportunities.accountId and everything hanging off those
  // opportunities — MSAs, commercial documents, line items), so a real delete would either throw
  // an FK violation or require cascading away real sales history. Set, never cleared (no restore UI
  // yet); every list/detail query filters `deletedAt IS NULL` — see lib/data/deals.ts.
  deletedAt: timestamp("deleted_at"),
});

/* ---- contacts (Frappe: Contact) ---- */
export const contacts = pgTable("contacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  firstName: text("first_name").notNull(),
  lastName: text("last_name"),
  email: text("email"), // dedup key on conversion
  accountId: uuid("account_id").references(() => accounts.id),
  // lemlist linkage carried across the lead→contact conversion, so post-conversion
  // replies still map to the right person (two-way sync spans the seam).
  lemlistLeadId: text("lemlist_lead_id"),
  lemlistCampaignId: text("lemlist_campaign_id"),
  ownerId: uuid("owner_id").references(() => users.id),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  customFields: jsonb("custom_fields"), // admin-defined fields, keyed by custom_field_defs.key
  // Soft delete — see accounts.deletedAt's own comment for why (opportunity_contacts.contactId is
  // NOT NULL, same FK-safety reasoning).
  deletedAt: timestamp("deleted_at"),
});

/* ---- leads (Frappe: CRM Lead) — first-class, denormalised ---- */
export const leads = pgTable("leads", {
  id: uuid("id").primaryKey().defaultRandom(),
  // identity (denormalised)
  firstName: text("first_name").notNull(),
  email: text("email"),
  // pipeline
  statusId: uuid("status_id").references(() => leadStatuses.id).notNull(),
  sourceId: uuid("source_id").references(() => leadSources.id),
  leadOwnerId: uuid("lead_owner_id").references(() => users.id),
  converted: boolean("converted").notNull().default(false),
  // outreach additions (Nyra)
  verifiedEmail: text("verified_email"),
  verifiedPhone: text("verified_phone"),
  enrichmentStatus: text("enrichment_status"), // Not enriched · Enriching · Enriched · Failed
  enrichmentSource: text("enrichment_source"), // Prospeo · Vendor 2 · manual
  lemlistLeadId: text("lemlist_lead_id"),
  lemlistCampaignId: text("lemlist_campaign_id"),
  // Gojiberry AI (signal-based lead detection + outreach) — best-effort natural key, opportunistic:
  // Gojiberry's real payload field names aren't confirmed (see docs/gojiberry-sync.md), so this is
  // only ever populated when a webhook payload happens to carry an id-shaped field. Not unique
  // (unlike lemlistLeadId's role in interactions.gojiberryEventId below) since email is the
  // definitive dedup key for this integration — this is for future reference only.
  gojiberryLeadId: text("gojiberry_lead_id"),
  outreachStatus: text("outreach_status"), // Not started · In sequence · Replied · Meeting booked · Bounced/Unsub
  icpScore: integer("icp_score"),
  // M52 — set automatically when a call is logged with disposition Connected + outcome "Do not
  // contact" (lib/db/leads-write.ts's markLeadDoNotContact()), and manually toggleable on the Edit
  // Lead form; either path also adds the lead's phone to phone_blacklist. See that function's own
  // comment for why unchecking this does NOT remove the number from the blacklist.
  doNotContact: boolean("do_not_contact").notNull().default(false),
  // demo-qualification workflow (Nyra)
  demoOutcome: text("demo_outcome"), // Qualified · Pending Qualification · Disqualified
  disqualifyCategory: text("disqualify_category"),
  disqualifyReason: text("disqualify_reason"),
  disqualifyCompetitor: text("disqualify_competitor"), // only meaningful when disqualifyReason = "Chose Competitor"
  // conversion linkage (opportunity back-link lives on opportunities.leadId)
  convertedAccountId: uuid("converted_account_id").references(() => accounts.id),
  convertedContactId: uuid("converted_contact_id").references(() => contacts.id),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  customFields: jsonb("custom_fields"), // admin-defined fields, keyed by custom_field_defs.key
  // Soft delete — see accounts.deletedAt's own comment for why (dial_queue_items.leadId is
  // NOT NULL, same FK-safety reasoning).
  deletedAt: timestamp("deleted_at"),
});

/* ---- opportunities (Frappe: CRM Deal) — for the seam + V2 ---- */
export const opportunities = pgTable("opportunities", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  accountId: uuid("account_id").references(() => accounts.id).notNull(),
  stageId: uuid("stage_id").references(() => opportunityStages.id).notNull(),
  leadId: uuid("lead_id").references(() => leads.id), // back-link to origin lead
  // M147 — reuses the same lead_sources table Lead already has (not a separate "opportunity
  // sources" table): "where did this revenue opportunity originate" is the same taxonomy whether
  // it arrived via a converted Lead or was opened directly in Deals mode. Set automatically from
  // the originating lead's own sourceId on conversion (lib/db/convert.ts); editable directly for
  // an opportunity created straight in Deals mode.
  sourceId: uuid("source_id").references(() => leadSources.id),
  estimatedValue: integer("estimated_value"),
  value: integer("value"),
  // M164 — drives sales forecasting (bucketed by month + stage probability). Nullable: every
  // opportunity that existed before this column shipped, and any new one until a rep sets it.
  expectedCloseDate: date("expected_close_date"),
  // M164 — captured on the Overview card once a deal reaches Closed Lost; feeds the Win Rate &
  // Loss Reasons report. One of OPPORTUNITY_LOSS_REASONS (lib/data/deals.ts) or null — a fixed
  // list, not an admin-editable table like disqualify_reasons, since nothing here needs Pipeline
  // admin's rename/reorder/systemKey machinery for what's meant to be a handful of stable buckets.
  lossReason: text("loss_reason"),
  // M169 — Sachin/Rakesh review item 8: real columns (not a custom field) so updateOpportunityOverview
  // can diff the old value on save and roll it into the Timeline as a note — a custom field's
  // generic save path has no clean per-field change hook. See lib/data/timeline.ts for the "Next
  // step completed: ..." entries this produces.
  nextStep: text("next_step"),
  nextStepDue: date("next_step_due"),
  ownerId: uuid("owner_id").references(() => users.id),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  customFields: jsonb("custom_fields"), // admin-defined fields, keyed by custom_field_defs.key
  // MEDDPICC qualification (M57) — real columns, not custom fields: Economic Buyer/Champion are
  // references to a real Contact (the custom-fields system has no "reference to another record"
  // field type and no per-record dynamic option lists — same limitation that drove M37's
  // demoOutcome-style dedicated columns), the rest are plain text.
  meddpiccMetrics: text("meddpicc_metrics"),
  meddpiccEconomicBuyerContactId: uuid("meddpicc_economic_buyer_contact_id").references(() => contacts.id),
  meddpiccDecisionCriteria: text("meddpicc_decision_criteria"),
  meddpiccDecisionProcess: text("meddpicc_decision_process"),
  meddpiccPaperProcess: text("meddpicc_paper_process"),
  meddpiccIdentifyPain: text("meddpicc_identify_pain"),
  meddpiccChampionContactId: uuid("meddpicc_champion_contact_id").references(() => contacts.id),
  meddpiccCompetition: text("meddpicc_competition"),
  // Soft delete — see accounts.deletedAt's own comment for why (opportunity_contacts/
  // commercial_documents/msas all reference opportunities.id with NOT NULL FKs).
  deletedAt: timestamp("deleted_at"),
});

/* ---- opportunity snapshots (M171) — forecast history ----
   One row per opportunity per day, written by app/api/cron/opportunity-snapshot. This is the
   table that makes "how did the forecast change since last week" answerable: opportunities
   themselves only ever hold their CURRENT value/stage/close date, so without a daily copy every
   slip, pull-in and re-forecast is invisible the moment it happens.

   Deliberately denormalised. stageRole and probability are copied in rather than read back
   through stageId, because both are admin-editable (Admin → Pipeline): re-deriving last month's
   weighted pipeline from today's probabilities would silently rewrite history, which is exactly
   what a snapshot exists to prevent. Same reasoning as lineItems snapshotting its product name.

   Closed opportunities are snapshotted too, not just open ones — an opportunity that vanishes
   between two snapshots would otherwise be indistinguishable from one that was won, lost, or
   deleted, and telling those apart IS the waterfall. */
export const opportunitySnapshots = pgTable(
  "opportunity_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    opportunityId: uuid("opportunity_id").references(() => opportunities.id).notNull(),
    snapshotDate: date("snapshot_date").notNull(),
    // Nullable like the source columns: a stage row deleted after the fact leaves the FK null,
    // but stageRole/probability below still describe what the deal looked like that day.
    stageId: uuid("stage_id").references(() => opportunityStages.id),
    stageRole: text("stage_role"), // systemRole at capture time — survives a rename or delete
    probability: integer("probability"), // 0-100 at capture time
    value: integer("value").notNull().default(0),
    expectedCloseDate: date("expected_close_date"),
    ownerId: uuid("owner_id").references(() => users.id), // inherited from the account, as everywhere
    capturedAt: timestamp("captured_at").notNull().defaultNow(),
  },
  (t) => [
    // One snapshot per opportunity per day — a re-run of the same day's cron updates in place
    // rather than double-counting (see captureSnapshots' onConflictDoUpdate).
    uniqueIndex("opportunity_snapshots_opp_date_idx").on(t.opportunityId, t.snapshotDate),
    index("opportunity_snapshots_date_idx").on(t.snapshotDate),
  ]
);

/* ---- opportunity ↔ contacts (many-to-many, one primary) ----
   The primary contact is the opportunity's parent. The partial unique index is the lock:
   an opportunity can list several contacts, and exactly one of them is primary. */
export const opportunityContacts = pgTable(
  "opportunity_contacts",
  {
    opportunityId: uuid("opportunity_id").references(() => opportunities.id).notNull(),
    contactId: uuid("contact_id").references(() => contacts.id).notNull(),
    isPrimary: boolean("is_primary").notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.opportunityId, t.contactId] }),
    uniqueIndex("opportunity_contacts_one_primary_idx").on(t.opportunityId).where(sql`${t.isPrimary} = true`),
  ]
);

/* ---- interactions (replies + calls + engagement) ----
   Local actions and events from connected services share one timeline. External event IDs
   deduplicate replayed deliveries and reconciliation polls. */
export const interactions = pgTable(
  "interactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // who — resolved from the lemlist lead id or email at ingest time (either may be null pre-match)
    leadId: uuid("lead_id").references(() => leads.id),
    contactId: uuid("contact_id").references(() => contacts.id),
    accountId: uuid("account_id").references(() => accounts.id),
    // set only when logged from a specific opportunity's own activity log — scopes the
    // interaction to that deal so it doesn't bleed onto a sibling opp sharing the same contact.
    // Null for contact/account-level and synced (lemlist/dialer) activity, which stays visible
    // on every opportunity linked to that contact.
    opportunityId: uuid("opportunity_id").references(() => opportunities.id),
    // what
    channel: text("channel").notNull(), // email · linkedin · call
    direction: text("direction").notNull(), // inbound · outbound
    kind: text("kind").notNull(), // reply · sent · opened · clicked · interested · connected · call_positive · unsubscribed · bounced · call · note
    subject: text("subject"),
    body: text("body"),
    // provenance / dedup
    source: text("source").notNull().default("manual"), // originating tool or manual entry
    lemlistActivityId: text("lemlist_activity_id").unique(), // inbound idempotency key
    lemlistCampaignId: text("lemlist_campaign_id"),
    lemlistLeadId: text("lemlist_lead_id"),
    // Gojiberry AI webhook idempotency key — see lib/gojiberry/ingest.ts. No stable event id is
    // confirmed in Gojiberry's payload yet, so ingest falls back to a content hash when one isn't
    // present; either way this column is what a replayed delivery de-dups against.
    gojiberryEventId: text("gojiberry_event_id").unique(),
    dialerCallSid: text("dialer_call_sid").unique(), // Twilio CallSid — dialer webhook idempotency key
    // Which backend placed a native-dialer call or sent a dialer text — "twilio" · "telnyx". Null
    // for every non-call/non-sms interaction and for any row logged before this column existed;
    // only ever set by a real (non-simulated) send/call, never invented. A rep picks the operator
    // per call/text from DialerDrawer's pickers (docs/telnyx-dialer.md).
    operator: text("operator"),
    // provider message id (email Message-ID / LinkedIn / dialer call id) — guards the sync loop:
    // an outbound reply we sent shouldn't be re-ingested as inbound.
    messageId: text("message_id"),
    twilioMessageSid: text("twilio_message_sid").unique(), // inbound SMS idempotency key (see app/api/twilio/sms)
    telnyxMessageId: text("telnyx_message_id").unique(), // inbound SMS idempotency key (see app/api/telnyx/webhook)
    // Outbound counterpart to the two columns above — the SID/id Twilio/Telnyx hand back from
    // sendDialerSms/sendTelnyxSms (app/o/leads/actions.ts) when *we* send a text, so a later
    // delivery-status webhook (app/api/twilio/sms-status, app/api/telnyx/webhook's
    // message.finalized branch) can find this exact row again. Null for inbound rows (those use
    // the columns above) and for every row logged before this existed.
    providerMessageId: text("provider_message_id").unique(),
    // queued · sent · delivered · undelivered · failed — set by the delivery-status webhooks
    // above; null until one lands (or forever, for a message sent before this existed, or a
    // provider/deployment with no status webhook configured — UI treats null as "unknown", not
    // an error).
    deliveryStatus: text("delivery_status"),
    meta: jsonb("meta"), // raw provider payload for audit / replay
    occurredAt: timestamp("occurred_at").notNull().defaultNow(), // activity time (from lemlist)
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("interactions_lead_idx").on(t.leadId),
    index("interactions_contact_idx").on(t.contactId),
    index("interactions_occurred_idx").on(t.occurredAt),
    index("interactions_opportunity_idx").on(t.opportunityId),
  ]
);

/* ---- phone blacklist (native dialer — see docs/twilio-dialer.md) ----
   A number-level Do Not Call list, checked by the /api/twilio/voice TwiML webhook before ever
   dialing out. Deliberately keyed by phone, not lead/contact id — a wrong number or "do not
   contact" outcome should block that number for everyone, not just whichever lead happened to
   own it when the call was logged. Mirrors S9N-Dialer-CompanyAcct's Sync Map "blacklist". */
export const phoneBlacklist = pgTable("phone_blacklist", {
  phone: text("phone").primaryKey(), // E.164
  reason: text("reason").notNull(), // wrong_number · not_in_service · do_not_contact
  createdBy: uuid("created_by").references(() => users.id),
  blacklistedAt: timestamp("blacklisted_at").notNull().defaultNow(),
});

/* ---- call transcripts (native dialer, live transcription — see docs/twilio-dialer.md) ----
   Accumulates Twilio's real-time transcription events for one in-progress or completed call,
   keyed by CallSid so /api/twilio/transcription (the webhook) and
   /api/twilio/transcription/[callSid] (DialerDrawer's poll target) agree on the same row. `lines`
   is an append-only jsonb array ({track, text, at}) rather than a normalized child table — a call
   is short-lived and the whole thing is read back in one shot (assembling the Notes prefill), so
   there's no query pattern that benefits from row-per-utterance. No recording is stored anywhere
   in this app — this table holds transcribed text only. */
export const callTranscripts = pgTable("call_transcripts", {
  callSid: text("call_sid").primaryKey(),
  leadId: uuid("lead_id").references(() => leads.id),
  lines: jsonb("lines").$type<{ track: string; text: string; at: string }[]>().notNull().default([]),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/* ---- dial auto-outcomes (native power-dial queue, M62 — see docs/twilio-dialer.md) ----
   The only way the browser's own leg learns *why* a PowerDial call it's sitting in ended before a
   human ever joined: app/api/twilio/voice-join (machine/fax detected) and app/api/twilio/amd-status
   (ring timeout / busy / failed / canceled — the REST-created outbound leg never connected at all)
   both end the parent (browser) call the same way, via the REST API — Twilio's own
   call.on('disconnect') on the browser side carries no reason. Both webhooks write one row here,
   keyed by the parent CallSid, before ending the call; components/crm/PowerDialQueue.tsx does one
   GET against it the instant 'disconnect' fires (app/api/twilio/dial-outcome/[callSid]) to tell
   "never reached a human, auto-disposition and move on" apart from "a real call just ended,
   needs the rep's own disposition." A row existing here is exactly the signal that no human was
   ever bridged in — nothing here ever runs once voice-join's human branch has bridged a call. */
export const dialAutoOutcomes = pgTable("dial_auto_outcomes", {
  callSid: text("call_sid").primaryKey(), // parent (browser) CallSid
  reason: text("reason").notNull(), // machine · no_answer · busy · failed · canceled
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/* ---- Telnyx parallel dial (N simultaneous PSTN legs, first confirmed human wins) ----
   Keyed by the agent's Call Control id (same string dial_auto_outcomes uses for Telnyx).
   `winner_leg_id` IS NULL is the race lock: the first AMD-human webhook to land an UPDATE
   ... WHERE winner_leg_id IS NULL wins; later humans hang up that PSTN leg only.
   `legs` is the sibling id list so the winner can kill the rest. Ephemeral — one row per
   in-flight parallel attempt, not a history table. */
export const dialParallelSessions = pgTable("dial_parallel_sessions", {
  parentId: text("parent_id").primaryKey(),
  ownerId: uuid("owner_id").references(() => users.id).notNull(),
  conferenceId: text("conference_id").notNull(),
  winnerLegId: text("winner_leg_id"),
  winnerLeadId: uuid("winner_lead_id").references(() => leads.id),
  legs: jsonb("legs").$type<{ id: string; leadId: string; status: "ringing" | "ended" }[]>().notNull().default([]),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/* ---- dial queue items (native power-dial queue — Phase 2, see docs/twilio-dialer.md) ----
   One active queue per rep = that rep's own `pending` rows ordered by `position`. Building a new
   queue (from a lemlist campaign selection) replaces the caller's existing `pending` rows —
   deliberately no separate `dial_queues` header table, matching how S9N's own dialer worked (one
   working queue per agent), confirmed via read access to its source (Sync List `contact_queue`)
   rather than guessed. `status` moves pending -> done | skipped as the rep works through it; never
   deleted afterward, so it doubles as a per-rep dial history. */
export const dialQueueItems = pgTable(
  "dial_queue_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id").references(() => leads.id).notNull(),
    ownerId: uuid("owner_id").references(() => users.id).notNull(),
    position: integer("position").notNull(),
    status: text("status").notNull().default("pending"), // pending · done · skipped
    // M65 — captured at queue-build time from lemlist's /tasks endpoint (lib/lemlist/client.ts's
    // listPhoneTasks()), null when this lead had no matching pending "phone" task there. Lets a
    // logged call (any disposition) mark the real lemlist task done — see PowerDialQueue.tsx.
    lemlistTaskId: text("lemlist_task_id"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("dial_queue_items_owner_status_position_idx").on(t.ownerId, t.status, t.position)]
);

/* ---- products (catalog / price book; Frappe: CRM Product) ----
   Money is stored as whole-unit integers to match the existing value columns. */
export const products = pgTable("products", {
  id: uuid("id").primaryKey().defaultRandom(),
  sku: text("sku").notNull().unique(), // stable code, e.g. PRO-SEAT
  name: text("name").notNull(),
  description: text("description"),
  listPrice: integer("list_price").notNull().default(0),
  currency: text("currency").notNull().default("USD"),
  unit: text("unit"), // per seat · per user · flat · per day
  billingFrequency: text("billing_frequency"), // one-off · monthly · annual
  productLine: text("product_line"), // Kit · Pro · Insights · Services
  active: boolean("active").notNull().default(true),
  customFields: jsonb("custom_fields"), // admin-defined fields, keyed by custom_field_defs.key
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/* ---- opportunity ↔ products (many-to-many, M169) ----
   Sachin/Rakesh review items 9-10: which catalog product(s) a deal is for — a tag set, not a
   priced line item (that's line_items + commercial_documents, the quote/MSA chain; this table
   deliberately carries no quantity/price/discount, unlike line_items — see that table's own
   comment). FK to products.id (not a copied label) so a rename doesn't break "how many
   CompanyBrain deals closed" reporting, and a multiselect custom field was ruled out for the same
   reason. Same composite-PK pattern as opportunityContacts above. */
export const opportunityProducts = pgTable(
  "opportunity_products",
  {
    opportunityId: uuid("opportunity_id").references(() => opportunities.id).notNull(),
    productId: uuid("product_id").references(() => products.id).notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.opportunityId, t.productId] })]
);

/* ---- commercial documents (Quote → Invoice → Receipt) ----
   One status-driven record per opportunity. `subtotal` (net) feeds Opportunity.value. */
export const commercialDocuments = pgTable("commercial_documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  opportunityId: uuid("opportunity_id").references(() => opportunities.id).notNull(),
  status: text("status").notNull().default("Quote"), // Quote · Invoice · Receipt
  documentNumber: text("document_number"), // QUO-0012 → INV-0012 → REC-0012
  subtotal: integer("subtotal").notNull().default(0), // Σ line net — feeds Opportunity.value
  tax: integer("tax").notNull().default(0), // VAT — document only
  total: integer("total").notNull().default(0), // inc-VAT — document only
  currency: text("currency").notNull().default("USD"),
  // Manual placeholder (direct ask) for a future live Stripe/Airwallex feed-in rate — no such
  // integration exists in this codebase yet; a rep fills this in by hand for now. Rate is
  // "1 <currency> = exchangeRate <org default currency>" — null means unset/not applicable
  // (e.g. the quote is already in the org's own default currency).
  exchangeRate: doublePrecision("exchange_rate"),
  issuedAt: date("issued_at"),
  paidAt: date("paid_at"),
  dueDate: date("due_date"),
  validUntil: date("valid_until"),
  pdfUrl: text("pdf_url"),
  externalId: text("external_id"), // billing-tool ref
  notes: text("notes"),
  customFields: jsonb("custom_fields"), // admin-defined fields, keyed by custom_field_defs.key
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/* ---- line items (on a commercial document; Frappe: CRM Products child) ---- */
export const lineItems = pgTable("line_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  documentId: uuid("document_id").references(() => commercialDocuments.id).notNull(),
  productId: uuid("product_id").references(() => products.id),
  name: text("name").notNull(), // snapshot at add-time (catalog edits don't rewrite history)
  quantity: integer("quantity").notNull().default(1),
  unitPrice: integer("unit_price").notNull().default(0),
  discountPct: integer("discount_pct"),
  discountAmt: integer("discount_amt"),
  termMonths: integer("term_months"), // recurring lines drive ARR/TCV
  lineTotal: integer("line_total").notNull().default(0),
  position: integer("position").notNull().default(0),
});

/* ---- MSA (master service agreement) — Opportunity-level contract, new.
   A signed contract, separate from the Quote→Invoice→Receipt money chain. */
export const msas = pgTable("msas", {
  id: uuid("id").primaryKey().defaultRandom(),
  opportunityId: uuid("opportunity_id").references(() => opportunities.id).notNull(),
  accountId: uuid("account_id").references(() => accounts.id), // denormalised for account views
  documentNumber: text("document_number"), // MSA-0001
  title: text("title"),
  status: text("status").notNull().default("Draft"), // Draft · Sent · Signed · Active · Expired · Terminated
  effectiveDate: date("effective_date"),
  expiryDate: date("expiry_date"),
  termMonths: integer("term_months"),
  autoRenew: boolean("auto_renew").notNull().default(false),
  noticePeriodDays: integer("notice_period_days"),
  governingLaw: text("governing_law"),
  contractValue: integer("contract_value"), // TCV over term (informational)
  currency: text("currency").notNull().default("USD"),
  signedByContactId: uuid("signed_by_contact_id").references(() => contacts.id),
  signedByUserId: uuid("signed_by_user_id").references(() => users.id),
  signedAt: timestamp("signed_at"),
  documentUrl: text("document_url"),
  externalId: text("external_id"), // e-sign envelope id
  parentMsaId: uuid("parent_msa_id"), // amendment → original (no FK to avoid self-ref cycle)
  notes: text("notes"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/* ---- attachments (Opportunity-scoped files & links) ----
   `kind` distinguishes a real uploaded file (stored in Vercel Blob — `url` is the blob's public
   URL) from a plain hyperlink (e.g. a Notion page, Google Doc — `url` is whatever the rep pasted).
   fileType/fileSize are file-only metadata (null for links), used for icon selection and display —
   not validated against the actual blob. */
export const attachments = pgTable("attachments", {
  id: uuid("id").primaryKey().defaultRandom(),
  opportunityId: uuid("opportunity_id").references(() => opportunities.id).notNull(),
  kind: text("kind").notNull(), // "file" | "link"
  name: text("name").notNull(), // display title — original filename, or the rep's own label for a link
  url: text("url").notNull(),
  fileType: text("file_type"), // MIME type, file kind only
  fileSize: integer("file_size"), // bytes, file kind only
  // M169 — Sachin/Rakesh review item 13: MSA and order form as two distinct attachable documents
  // at the opportunity level. Nullable — "msa" | "order_form" | null (an ordinary attachment,
  // most rows). Not an admin-editable table like lead_statuses: a fixed, tiny set with no
  // rename/reorder need.
  category: text("category"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/* ---- notifications (in-app bell) ----
   v1 scope: ownership (re)assignment only — the one moment with a clean "specific recipient,
   specific instant" shape (see lib/db/notifications.ts's own header for why this beat a generic
   event-bus). `entityId` is left as plain text rather than an FK — this is deliberately
   polymorphic (a lead, account, contact, or opportunity id depending on `entityType`), and
   Postgres has no cross-table FK; the id is never joined on, only used to build a link. */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    recipientId: uuid("recipient_id").references(() => users.id).notNull(),
    actorId: uuid("actor_id").references(() => users.id), // who triggered it; null = system
    type: text("type").notNull(), // "owner_assigned" (only type so far)
    entityType: text("entity_type").notNull(), // lead · account · contact · opportunity
    entityId: text("entity_id").notNull(),
    title: text("title").notNull(),
    href: text("href").notNull(),
    read: boolean("read").notNull().default(false),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("notifications_recipient_read_idx").on(t.recipientId, t.read, t.createdAt)]
);

/* ---- generic web-to-lead webhook tokens (admin console → Webhooks) ----
   Generalizes the Lemlist/Gojiberry webhook pattern (app/api/webhooks/{lemlist,gojiberry}/
   route.ts) — those are single-vendor integrations gated by one shared secret in an env var, so
   adding a new source needs a code deploy. This is the opposite: any external tool (a Webflow
   form, Zapier, Typeform, a bespoke script) gets its own admin-issued token with no code change.
   `tokenHash` stores a sha256 of the real token — the real value is shown exactly once at
   creation (see lib/webhooks/tokens.ts) and never persisted or re-displayable, same practice this
   app's own password storage follows. */
export const webhookTokens = pgTable("webhook_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(), // e.g. "Webflow contact form"
  tokenHash: text("token_hash").notNull().unique(),
  sourceLabel: text("source_label").notNull(), // becomes the lead's Source when the payload doesn't specify its own
  active: boolean("active").notNull().default(true),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at"),
});

/* ---- outbound webhooks (Admin → Integrations → Webhooks → Outbound) ----
   The mirror of webhookTokens above: that one lets anything POST a lead *in*, this one POSTs
   record changes *out* — so an external system (a Notion CRM database behind a Notion automation
   webhook, Make/Zapier/n8n, a bespoke receiver) stays in sync without polling.

   `secret` is stored in PLAINTEXT, unlike webhookTokens.tokenHash/mcpKeys.keyHash — not an
   oversight: those two only ever *verify* a value someone else presents, so a hash is enough,
   while this one has to *produce* an HMAC on every delivery and therefore needs the key itself.
   Same practice as Stripe/GitHub webhook signing secrets.

   `events` is a text[] of "<entity>.<created|updated>" names (see EVENT_NAMES in
   lib/webhooks/outbound.ts); an empty array means "every event", so a subscription created
   without thinking about it is useful rather than silent. `lastStatus`/`lastError`/`lastFiredAt`
   are the whole delivery log — there is no retry queue and no per-delivery history table, so a
   receiver that was down simply misses that change (see emitWebhook's own comment). */
export const outboundWebhooks = pgTable("outbound_webhooks", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(), // e.g. "Notion CRM"
  targetUrl: text("target_url").notNull(),
  secret: text("secret").notNull(), // signs the X-Gtm-Signature header
  events: text("events").array().notNull().default(sql`'{}'::text[]`), // empty = all events
  active: boolean("active").notNull().default(true),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  lastFiredAt: timestamp("last_fired_at"),
  lastStatus: integer("last_status"), // HTTP status of the most recent delivery, null if it never got one
  lastError: text("last_error"),
});

/* ---- MCP agent keys (Admin → Agents) ----
   API keys for the remote MCP endpoint (app/api/mcp/route.ts), which lets external agents — Notion
   Agent, Codex, Cursor, another Claude — drive the same lead/workflow tools the local stdio server
   exposes. Deliberately a sibling of webhookTokens rather than a reuse of it: same sha256-only
   storage reasoning (see lib/mcp/keys.ts), but the two carry different payloads — a webhook token
   resolves to a lead `sourceLabel`, an agent key resolves to a user and a privilege scope — and
   folding both into one table would make each column nullable and the meaning ambiguous.

   `userId` is NOT NULL on purpose. Every write through this endpoint is attributed to a real user:
   createLeadRecord treats a null `createdBy` as "system-created" and locks the record from inline
   editing (lib/db/leads-write.ts), so a key with no user behind it would quietly produce
   uneditable leads. `scope` defaults to "read" so a key created without an explicit decision is
   the harmless kind — a read key never has the write tools registered at all
   (lib/mcp/tools.ts), so an agent configured to run tools without approval cannot reach them. */
export const mcpKeys = pgTable("mcp_keys", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(), // e.g. "Notion Agent", "Codex CLI"
  keyHash: text("key_hash").notNull().unique(),
  // The user this key acts as — drives createdBy / status_change_logs.changed_by on every write.
  userId: uuid("user_id").references(() => users.id).notNull(),
  scope: text("scope").notNull().default("read"), // "read" · "write"
  active: boolean("active").notNull().default(true),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at"),
});

/* ---- workflow rules (admin console → Workflows) ----
   No-code "when [entity] reaches [status], notify the owner with [message]" rules — v1 scope is
   deliberately this one trigger/action pair, not a general condition-builder or action picker.
   See lib/db/workflow-rules.ts's own header for why (loop-safety + engineering-cost reasoning). */
export const workflowRules = pgTable("workflow_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  entityType: text("entity_type").notNull(), // "lead" | "opportunity" (the two with a real status/stage pipeline + statusChangeLogs)
  // M134: nullable — only meaningful for triggerType="status_reached". A "no_activity" rule (see
  // triggerType below) has no target status at all; NULL here plus the explicit
  // triggerType="status_reached" check in runWorkflowRules' match query is what keeps a
  // no_activity rule from ever matching a status-reached call (a SQL `= NULL` comparison is
  // never true anyway, but the explicit check documents the intent instead of relying on that).
  toStatus: text("to_status"), // fires when the record reaches this exact status/stage label
  message: text("message").notNull(), // notification body sent to the record's owner
  enabled: boolean("enabled").notNull().default(true),
  // --- M129: v2 schema groundwork (trigger/condition/action generalization). Every existing row
  // gets triggerType="status_reached"/actionType="notify_owner" (column defaults below), which is
  // exactly today's only trigger/action pair — so runWorkflowRules's dispatch by these columns is
  // a no-op for every rule that exists before this migration.
  // M134 adds a second triggerType, "no_activity" — triggerConfig then holds {days: number}, and
  // is evaluated by a daily cron (app/api/cron/workflow-check/route.ts), not by either of the
  // status-reached call sites. See lib/db/workflow-rules.ts's header for the loop-safety reasoning
  // every trigger/action combination here has to keep respecting.
  triggerType: text("trigger_type").notNull().default("status_reached"),
  triggerConfig: jsonb("trigger_config"),
  conditions: jsonb("conditions"),
  actionType: text("action_type").notNull().default("notify_owner"),
  actionConfig: jsonb("action_config"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/* ---- workflow rule firings (M134 idempotency) ----
   A "no_activity" rule's cron poll runs daily and would otherwise re-fire on the same still-idle
   record every single day. One row per (rule, entity) pair recording the record's own
   last-activity timestamp *as of the firing that just happened* — the next poll only re-fires
   once that timestamp has genuinely advanced (real new activity happened), not merely because
   another day passed. See lib/db/workflow-rules.ts's runTimeBasedWorkflowRules for the read/
   upsert logic. */
export const workflowRuleFirings = pgTable(
  "workflow_rule_firings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ruleId: uuid("rule_id").notNull().references(() => workflowRules.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id").notNull(),
    lastActivityAt: timestamp("last_activity_at").notNull(),
    firedAt: timestamp("fired_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("workflow_rule_firings_rule_entity_idx").on(t.ruleId, t.entityId)]
);

/* ---- approval processes (M172, admin console → Approvals) ----
   Replaces the hardcoded "only a Manager or Admin can mark a deal Closed Won" gate that
   app/d/actions.ts's updateOpportunityStage carried since M168. That check was a permission wall
   pretending to be an approval: a rep couldn't REQUEST the close, they just got refused, and a
   manager had to go do it themselves. A real approval is a submit → decide round trip with a
   record lock and a history, which is what these two tables are.

   `toStageRole` keys off opportunityStages.systemRole rather than the admin-renameable label,
   same rename-safety reasoning as every other stage check in this codebase. Null means "any
   transition", leaving `conditions` (the same lib/logic/condition-tree.ts engine Dynamic Logic,
   Workflow rules and Validation rules already share — fourth reuse, no new evaluator) as the
   only gate. */
export const approvalProcesses = pgTable("approval_processes", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // Only "opportunity" for now. Commercial documents were considered and deferred — that chain is
  // a bare status field with no line-item detail behind it yet, so there's nothing to judge.
  entityType: text("entity_type").notNull().default("opportunity"),
  toStageRole: text("to_stage_role"), // e.g. "closed_won"; null = any transition, conditions only
  conditions: jsonb("conditions").$type<ConditionGroup | null>(),
  enabled: boolean("enabled").notNull().default(true),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/* ---- approval requests (M172) ----
   One row per submission. `targetStageId` is what the submitter is asking to move TO — captured
   at submit time so approving can apply exactly the transition that was reviewed, not whatever
   the record drifted to since. At most one pending request per record (partial unique index
   below), which is also what makes "is this record locked?" a single cheap lookup. */
export const approvalRequests = pgTable(
  "approval_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    processId: uuid("process_id").references(() => approvalProcesses.id),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    // pending · approved · rejected · recalled
    status: text("status").notNull().default("pending"),
    targetStageId: uuid("target_stage_id").references(() => opportunityStages.id),
    submittedBy: uuid("submitted_by").references(() => users.id),
    submittedAt: timestamp("submitted_at").notNull().defaultNow(),
    note: text("note"), // submitter's justification
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at"),
    decisionNote: text("decision_note"), // approver's comment, especially on a rejection
  },
  (t) => [
    // Partial unique: a record can hold many settled requests over its life but only one open
    // one. Decided rows are exempt, so the history accumulates rather than being overwritten.
    uniqueIndex("approval_requests_one_pending_idx")
      .on(t.entityType, t.entityId)
      .where(sql`${t.status} = 'pending'`),
    index("approval_requests_entity_idx").on(t.entityType, t.entityId),
  ]
);

/* ---- validation rules (admin console → Validation) ----
   M144: blocks a save with a custom error message when a condition tree does NOT hold — the
   inverse of workflowRules' conditions column semantically (that one fires an action when a
   tree DOES hold), same lib/logic/condition-tree.ts engine reused a third time (after Dynamic
   Logic and Workflow conditions). "Must hold to be valid" was chosen deliberately over
   Salesforce's own "formula returns TRUE = error" convention — see lib/db/validation-rules.ts's
   own header. No attachToField in v1 — an error just joins the same generic errors:string[]
   list every bubble's save action already surfaces from parseCustomFields. */
export const validationRules = pgTable("validation_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  entityType: text("entity_type").notNull(), // lead · account · contact · opportunity
  conditions: jsonb("conditions").$type<ConditionGroup | null>(),
  message: text("message").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/* ---- tasks (follow-ups; manual or auto-created off a hot lemlist signal) ---- */
export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    leadId: uuid("lead_id").references(() => leads.id),
    contactId: uuid("contact_id").references(() => contacts.id),
    opportunityId: uuid("opportunity_id").references(() => opportunities.id),
    dueAt: timestamp("due_at"),
    done: boolean("done").notNull().default(false),
    source: text("source").notNull().default("manual"), // manual · auto
    ownerId: uuid("owner_id").references(() => users.id),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("tasks_owner_idx").on(t.ownerId),
    index("tasks_lead_idx").on(t.leadId),
  ]
);

/* ---- status change log (audit; Lead + Opportunity transitions) ---- */
export const statusChangeLogs = pgTable(
  "status_change_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    parentType: text("parent_type").notNull(), // lead · opportunity
    parentId: uuid("parent_id").notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    changedBy: uuid("changed_by").references(() => users.id),
    changedAt: timestamp("changed_at").notNull().defaultNow(),
  },
  (t) => [index("status_log_parent_idx").on(t.parentType, t.parentId)]
);

/* ---- audit log (all record activity + admin actions) ---- */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: uuid("actor_id").references(() => users.id), // null = system
    action: text("action").notNull(), // e.g. account.created · opportunity.owner_changed · user.role_changed
    entityType: text("entity_type"), // lead · account · contact · opportunity · product · document · msa · user
    entityId: uuid("entity_id"),
    summary: text("summary"), // human-readable one-liner
    meta: jsonb("meta"), // structured detail (before/after, ids)
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("audit_created_idx").on(t.createdAt),
    index("audit_entity_idx").on(t.entityType, t.entityId),
  ]
);

/* ---- org-wide settings (admin console → Settings) ----
   Generic key/value store, one row per setting, so future org-wide config doesn't need its own
   migration each time. First (only, for now) key: "default_currency" — see lib/db/org-settings.ts.
   Absent key = fall back to this app's original hardcoded behavior (GBP), so a workspace that's
   never touched Settings sees no change at all. */
export const orgSettings = pgTable("org_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  updatedBy: uuid("updated_by").references(() => users.id),
});

/* ---- custom field definitions (admin console → Fields tab) ----
   A field is defined once and can apply to any combination of objects (entityTypes); its VALUES
   are independent per record, stored in that record's own `customFields` JSONB column keyed by
   this def's `key`. Deleting/renaming a def leaves old keys inert in existing records' JSONB
   rather than cascading a cleanup — harmless clutter, not a correctness issue at this scale. */
export const customFieldDefs = pgTable("custom_field_defs", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull().unique(), // slug derived from label, e.g. "budget"
  label: text("label").notNull(),
  fieldType: text("field_type").notNull(), // text · number · checkbox · select · date · percent · phone · email · datetime · time · ...
  options: jsonb("options").$type<string[] | null>(), // only for fieldType "select"
  // maxLength: text/textarea. min/max: number/currency/percent. decimalPlaces: percent's display
  // rounding (M157).
  validation: jsonb("validation").$type<{ maxLength?: number; min?: number; max?: number; decimalPlaces?: number } | null>(),
  // Only meaningful for fieldType "lookup" (M157 Phase 6) — which object type it points at.
  lookupConfig: jsonb("lookup_config").$type<{ entityType: RecordLayoutEntity } | null>(),
  // Only meaningful for fieldType "select"/"multiselect" (M157 Phase 7) — a controlling sibling
  // field's value filters which of this field's own `options` are offered. See
  // lib/db/custom-fields.ts's parseCustomFields for the server-side enforcement.
  dependsOn: jsonb("depends_on").$type<{ controllingKey: string; valueMap: Record<string, string[]> } | null>(),
  required: boolean("required").notNull().default(false),
  entityTypes: text("entity_types").array().notNull(), // subset of lead · account · contact · opportunity · product · document
  // Which detail-page card this field renders in — a canonical slug like "lead.contact_details"
  // (see lib/db/custom-fields.ts's SECTIONS_BY_ENTITY) or null for the catch-all "Additional
  // details" card every object has. Only meaningful when entityTypes has exactly one entry — a
  // field shared across objects always falls back to null/Additional details, since a bubble name
  // like "Contact details" means something different per object.
  section: text("section"),
  position: integer("position").notNull().default(0), // order within its section (was: global order)
  // Dynamic Logic (EspoCRM-style): this field only shows (and, if `required` is set, is only
  // required) while a condition over sibling field defs holds. Every `field` referenced anywhere
  // in the tree is another custom_field_defs.key on the SAME single entity type — only meaningful
  // when entityTypes has exactly one entry, same restriction `section` already has and for the
  // same reason (a shared field has no single sibling field to condition on). See
  // lib/db/custom-fields.ts's parseCustomFields for the server-side enforcement (source of truth,
  // not just a client hide).
  // M131: widened from the original single {controllingKey, equals} pair to lib/logic/condition-
  // tree.ts's full ConditionGroup (multiple rules, AND/OR) — TS-only change, jsonb is untyped at
  // the SQL level so no migration. LegacyDynamicLogic is normalized to an implicit single-rule
  // group by normalizeDynamicLogic wherever this column is read, so every field def saved before
  // this change keeps evaluating identically.
  dynamicLogic: jsonb("dynamic_logic").$type<LegacyDynamicLogic | ConditionGroup | null>(),
  // Field-level permission (M128): the minimum Role (see lib/auth/rbac.ts's RANK ordering) that
  // may view or edit this field. Null = visible to everyone, the backward-compatible default for
  // every field defined before this column existed. Visibility implies edit — a role that can't
  // see a field has no reason to submit a value for it — so this is the one gate, not two. See
  // lib/db/custom-fields.ts's canSeeField for the shared check, applied both at each detail page's
  // fieldDefs chokepoint (client-visible hide) and inside parseCustomFields (server-side source of
  // truth, mirroring dynamicLogic's own client-hide + server-enforce split).
  minRole: text("min_role"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type Lead = typeof leads.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type Contact = typeof contacts.$inferSelect;
export type Opportunity = typeof opportunities.$inferSelect;
export type Interaction = typeof interactions.$inferSelect;
export type NewInteraction = typeof interactions.$inferInsert;
export type Product = typeof products.$inferSelect;
export type CommercialDocument = typeof commercialDocuments.$inferSelect;
export type LineItem = typeof lineItems.$inferSelect;
export type Msa = typeof msas.$inferSelect;
export type AuditLog = typeof auditLogs.$inferSelect;
export type CustomFieldDef = typeof customFieldDefs.$inferSelect;
export type Task = typeof tasks.$inferSelect;

export const CUSTOM_FIELD_ENTITY_TYPES = ["lead", "account", "contact", "opportunity", "product", "document"] as const;
export type CustomFieldEntityType = (typeof CUSTOM_FIELD_ENTITY_TYPES)[number];

/* ---- record-detail-page "configurator mode" layout library (M149) ----
   Named layouts an admin builds and assigns as the default per role, replacing M148's single flat
   org-wide default (lib/db/record-layout-settings.ts, retired). Field assignment for custom bubbles
   reuses customFieldDefs.section above with a new "custom:<bubble id>" value namespace instead of a
   dedicated column — see lib/record-layout/*, lib/db/record-layouts.ts,
   lib/db/record-layout-bubbles.ts. */
export const recordLayouts = pgTable("record_layouts", {
  id: uuid("id").primaryKey().defaultRandom(),
  entityType: text("entity_type").notNull(), // lead · account · contact · opportunity
  name: text("name").notNull(),
  layout: jsonb("layout").notNull().$type<LayoutEntry[]>(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Which named layout is the default for a given role, per entity — absence of a row means that
// (entityType, role) has no explicit assignment and falls through to the hardcoded fallback
// (lib/record-layout/defaults.ts). No cascade on delete — see deleteRecordLayout's own comment for
// why a still-assigned layout must be reassigned first, not silently dropped.
export const recordLayoutRoleAssignments = pgTable(
  "record_layout_role_assignments",
  {
    entityType: text("entity_type").notNull(),
    role: text("role").notNull(), // one of lib/auth/constants.ts's ROLES
    layoutId: uuid("layout_id").notNull().references(() => recordLayouts.id),
  },
  (t) => [primaryKey({ columns: [t.entityType, t.role] })]
);

// An admin-created bubble on a record detail page — pure field-container, no bespoke rendering
// logic of its own (unlike the fixed system cards, e.g. Contact details' DialerDrawer). Its field
// list isn't a column here; it's every customFieldDefs row whose section equals "custom:"+this id.
export const recordLayoutBubbles = pgTable("record_layout_bubbles", {
  id: uuid("id").primaryKey().defaultRandom(),
  entityType: text("entity_type").notNull(),
  title: text("title").notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/* ---- saved views (M158) — named filter+column combos on a list page (Leads/Accounts/Contacts/
   Opportunities), reusing lib/logic/condition-tree.ts's ConditionGroup a fourth time (after Dynamic
   Logic, Workflow conditions, Validation conditions). `shared=false` means private to createdBy;
   `shared=true` is visible to every user on that entity's list (see lib/db/saved-views.ts for the
   ownership/edit-delete gating — not enforced at the schema level). No role-assignment join table
   like recordLayoutRoleAssignments — selection is per-user via a URL param, not a per-role default. */
export const savedViews = pgTable("saved_views", {
  id: uuid("id").primaryKey().defaultRandom(),
  entityType: text("entity_type").notNull(), // lead · account · contact · opportunity
  name: text("name").notNull(),
  conditions: jsonb("conditions").$type<ConditionGroup | null>(),
  columns: jsonb("columns").notNull().$type<string[]>(),
  shared: boolean("shared").notNull().default(false),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/* ---- outreach engine (docs/outreach-engine.md) ----
   Sequences run by this app itself — the standalone replacement for a sequencing tool. Inert until
   someone connects a mailbox and activates a sequence: nothing here is read by existing flows. */

/** One connected Gmail / Microsoft 365 account. The refresh token is AES-256-GCM encrypted with
 *  MAILBOX_TOKEN_KEY (lib/outreach/crypto.ts) and never leaves the server. `syncCursor` is the
 *  provider's incremental-read position (Gmail historyId / Graph deltaLink). A mailbox whose token
 *  stops working goes to status "error" and its enrolments wait instead of failing. */
export const mailboxes = pgTable(
  "mailboxes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id).notNull(),
    provider: text("provider").notNull(), // google · microsoft
    email: text("email").notNull(),
    displayName: text("display_name"),
    refreshTokenEnc: text("refresh_token_enc").notNull(),
    status: text("status").notNull().default("connected"), // connected · error · disconnected
    lastError: text("last_error"),
    dailyLimit: integer("daily_limit").notNull().default(50),
    minGapSeconds: integer("min_gap_seconds").notNull().default(120),
    signatureHtml: text("signature_html"),
    pausedReason: text("paused_reason"), // set by bounce auto-pause: no sends, but replies are still read
    ramp: boolean("ramp").notNull().default(false), // new cold inbox: 5 → 10 → 20/day before dailyLimit
    syncCursor: text("sync_cursor"),
    lastSyncAt: timestamp("last_sync_at"),
    lastSentAt: timestamp("last_sent_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("mailboxes_email_idx").on(t.email)]
);

/* Engine → Content (lib/engine/content.ts): a member's LinkedIn connection for posting. LinkedIn
   gives ordinary apps a 60-day access token and no refresh token, so it's reconnected when it lapses. */
export const linkedinAccounts = pgTable("linkedin_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => users.id).notNull().unique(),
  personUrn: text("person_urn").notNull(), // urn:li:person:…
  name: text("name"),
  accessTokenEnc: text("access_token_enc").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const contentPosts = pgTable(
  "content_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    authorId: uuid("author_id").references(() => users.id).notNull(),
    body: text("body").notNull(),
    status: text("status").notNull().default("draft"), // draft · scheduled · publishing · posted · failed
    scheduledAt: timestamp("scheduled_at"),
    postedAt: timestamp("posted_at"),
    postUrl: text("post_url"),
    lastError: text("last_error"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [index("content_posts_due_idx").on(t.status, t.scheduledAt)]
);

export const sequences = pgTable("sequences", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  status: text("status").notNull().default("draft"), // draft · active · paused · archived
  timezone: text("timezone").notNull().default("Europe/London"),
  windowStart: text("window_start").notNull().default("09:00"), // HH:mm in `timezone`
  windowEnd: text("window_end").notNull().default("17:00"),
  sendDays: integer("send_days").array().notNull().default(sql`'{1,2,3,4,5}'::integer[]`), // 1 = Mon … 7 = Sun
  stopOnReply: boolean("stop_on_reply").notNull().default(true),
  trackOpens: boolean("track_opens").notNull().default(false),
  trackClicks: boolean("track_clicks").notNull().default(false),
  maxSends: integer("max_sends"), // hard ceiling on messages sent; reaching it pauses the sequence
  maxNewPerDay: integer("max_new_per_day"), // first touches per rolling 24h
  pausedReason: text("paused_reason"), // why the engine paused it (send ceiling, bounce rate)
  ownerId: uuid("owner_id").references(() => users.id),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const sequenceSteps = pgTable(
  "sequence_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sequenceId: uuid("sequence_id").references(() => sequences.id, { onDelete: "cascade" }).notNull(),
    position: integer("position").notNull(), // 1-based order
    type: text("type").notNull(), // email · sms · whatsapp · call · task · linkedin
    delayDays: integer("delay_days").notNull().default(0), // after the previous step
    subject: text("subject"),
    body: text("body"), // email: plain text with {{variables}}; sms/whatsapp: text; task/call/linkedin: instructions
    subjectB: text("subject_b"), // optional A/B variant (email)
    bodyB: text("body_b"),
    replyInThread: boolean("reply_in_thread").notNull().default(true), // email: send as a reply to the previous email
    taskTitle: text("task_title"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("sequence_steps_seq_idx").on(t.sequenceId, t.position)]
);

export const sequenceMailboxes = pgTable(
  "sequence_mailboxes",
  {
    sequenceId: uuid("sequence_id").references(() => sequences.id, { onDelete: "cascade" }).notNull(),
    mailboxId: uuid("mailbox_id").references(() => mailboxes.id, { onDelete: "cascade" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.sequenceId, t.mailboxId] })]
);

/** A lead in a sequence. `nextRunAt` + `leaseUntil` drive the scheduler: a tick claims due rows by
 *  setting `leaseUntil` (FOR UPDATE SKIP LOCKED), so overlapping ticks never take the same row.
 *  At most one active/paused enrolment per lead per sequence (partial unique index). */
export const enrollments = pgTable(
  "enrollments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sequenceId: uuid("sequence_id").references(() => sequences.id, { onDelete: "cascade" }).notNull(),
    leadId: uuid("lead_id").references(() => leads.id).notNull(),
    mailboxId: uuid("mailbox_id").references(() => mailboxes.id),
    variant: text("variant").notNull().default("A"), // A · B
    status: text("status").notNull().default("active"), // active · paused · completed · replied · bounced · unsubscribed · stopped · failed
    nextPosition: integer("next_position").notNull().default(1),
    nextRunAt: timestamp("next_run_at"),
    leaseUntil: timestamp("lease_until"),
    attempts: integer("attempts").notNull().default(0), // consecutive transient failures on the current step
    threadId: text("thread_id"), // provider thread/conversation of the sequence's emails
    lastMessageId: text("last_message_id"), // RFC Message-ID of the last email sent (In-Reply-To)
    lastSubject: text("last_subject"),
    stopReason: text("stop_reason"),
    enrolledBy: uuid("enrolled_by").references(() => users.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    finishedAt: timestamp("finished_at"),
  },
  (t) => [
    uniqueIndex("enrollments_live_idx").on(t.sequenceId, t.leadId).where(sql`${t.status} IN ('active','paused')`),
    index("enrollments_due_idx").on(t.status, t.nextRunAt),
    index("enrollments_lead_idx").on(t.leadId),
  ]
);

/** Every message the engine sent (or tried to). Unique (enrollment, step): the row is inserted as
 *  "sending" before the provider is called, so a step can't go out twice. */
export const outreachMessages = pgTable(
  "outreach_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    enrollmentId: uuid("enrollment_id").references(() => enrollments.id, { onDelete: "cascade" }).notNull(),
    stepId: uuid("step_id").references(() => sequenceSteps.id, { onDelete: "cascade" }).notNull(),
    leadId: uuid("lead_id").references(() => leads.id).notNull(),
    mailboxId: uuid("mailbox_id").references(() => mailboxes.id),
    channel: text("channel").notNull(), // email · sms · whatsapp · task
    status: text("status").notNull().default("sending"), // sending · sent · failed · bounced
    toAddress: text("to_address"),
    subject: text("subject"),
    providerMessageId: text("provider_message_id"),
    rfcMessageId: text("rfc_message_id"),
    threadId: text("thread_id"),
    trackingToken: text("tracking_token").notNull().unique(),
    error: text("error"),
    sentAt: timestamp("sent_at"),
    openedAt: timestamp("opened_at"),
    openCount: integer("open_count").notNull().default(0),
    clickedAt: timestamp("clicked_at"),
    clickCount: integer("click_count").notNull().default(0),
    repliedAt: timestamp("replied_at"),
    bouncedAt: timestamp("bounced_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("outreach_messages_step_idx").on(t.enrollmentId, t.stepId),
    index("outreach_messages_rfc_idx").on(t.rfcMessageId),
    index("outreach_messages_thread_idx").on(t.threadId),
    index("outreach_messages_mailbox_sent_idx").on(t.mailboxId, t.sentAt),
  ]
);

/** Addresses and domains the engine must never contact (unsubscribe link, bounces, manual). */
export const suppressions = pgTable(
  "suppressions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    value: text("value").notNull(), // lower-cased email or domain
    kind: text("kind").notNull(), // email · domain
    reason: text("reason").notNull(), // unsubscribed · bounced · manual · complaint
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("suppressions_value_idx").on(t.value)]
);

export type Mailbox = typeof mailboxes.$inferSelect;
export type Sequence = typeof sequences.$inferSelect;
export type SequenceStep = typeof sequenceSteps.$inferSelect;
export type Enrollment = typeof enrollments.$inferSelect;
export type OutreachMessage = typeof outreachMessages.$inferSelect;

/** Workspace integration credentials; values are encrypted before they reach Postgres. */
export const integrationCredentials = pgTable("integration_credentials", {
  name: text("name").primaryKey(),
  valueEncrypted: text("value_encrypted").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** Admin approval is workspace-wide; credentials belong to individual users. */
export const integrationApprovals = pgTable("integration_approvals", {
  provider: text("provider").primaryKey(),
  approved: boolean("approved").notNull().default(false),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
export const userIntegrationConnections = pgTable("user_integration_connections", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  credentialEncrypted: text("credential_encrypted").notNull(),
  verifiedAt: timestamp("verified_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.provider] })]);

export const customObjects = pgTable("custom_objects", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull().unique(),
  singularLabel: text("singular_label").notNull(),
  pluralLabel: text("plural_label").notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const customObjectRecords = pgTable("custom_object_records", {
  id: uuid("id").primaryKey().defaultRandom(),
  objectId: uuid("object_id").notNull().references(() => customObjects.id),
  name: text("name").notNull(),
  customFields: jsonb("custom_fields").$type<Record<string, unknown>>().notNull().default({}),
  ownerId: uuid("owner_id").references(() => users.id),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  deletedAt: timestamp("deleted_at"),
}, (t) => [index("custom_object_records_object_id_idx").on(t.objectId)]);

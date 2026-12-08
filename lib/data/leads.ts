/* Lead list view — DB-backed when DATABASE_URL is set, otherwise mapped from the demo
   dataset so the app works with no database connected. One shape for the Leads table. */
import { eq, asc, desc, inArray, and, or, isNull } from "drizzle-orm";
import { hasDb, getDb } from "@/lib/db/client";
import { leads as leadsTbl, accounts, enrollments, sequences, leadStatuses, leadSources, interactions, opportunities, statusChangeLogs } from "@/lib/db/schema";
import { lemlistConfigured, listCampaigns } from "@/lib/lemlist/client";
import { fmtDate, timeAgo } from "@/lib/format-date";
import { userNameById } from "@/lib/auth/users";
import { type TimelineItem, demoTimelineItem, mapInteractionToTimelineItem } from "@/lib/data/timeline";
import { deriveMessageThread, type MessageThreadItem } from "@/lib/data/messages";
import { buildFunnelStages, buildArrTrendPoints, type FunnelData, type FunnelOppRow, type ArrTrend } from "@/lib/data/deals";
import {
  leads as demoLeads,
  leadPerson,
  coById,
  pById,
  seqById,
  interactions as demoInteractions,
  leadStatusColor,
  LEAD_STATUSES,
} from "@/lib/crm-data";

type CampaignInfo = { name: string; status: string };

// Demo mode's crm-data.ts leads always use these literal default labels (no admin renaming is
// possible without a real database) — safe to map by label here only, unlike the DB-backed path.
const DEMO_STATUS_ROLE_BY_LABEL: Record<string, string> = {
  Open: "open",
  Working: "working",
  "Demo Booked": "demo_booked",
  "Pending Qualification": "pending_qualification",
  Disqualified: "disqualified",
};

/** Real lemlist campaign id → {name, status}, for resolving a DB lead's `lemlistCampaignId` to a
 *  display name (and, since this also feeds the "Campaign Status" field, whether that campaign is
 *  still active). The demo `sequences` array (s1/s2/s3) only ever matches demo data — a real
 *  campaign id (cam_...) never matches it, which is why imported leads showed no campaign name at
 *  all before M36. `status` comes straight off listCampaigns() (lib/lemlist/client.ts) as a raw
 *  string — its exact vocabulary ("running"/"paused"/"ended" or similar) isn't confirmed against a
 *  live account, same caveat as the rest of this integration; displayed as-is rather than mapped
 *  onto a guessed enum. */
async function campaignInfoById(): Promise<Map<string, CampaignInfo>> {
  if (!lemlistConfigured()) return new Map();
  try {
    const campaigns = await listCampaigns();
    return new Map(campaigns.map((c) => [c.id, { name: c.name, status: c.status }]));
  } catch {
    return new Map();
  }
}

export type LeadView = {
  key: string;
  name: string;
  role: string;
  account: string;
  email: string | null;
  phone: string | null;
  sequence: string | null;
  step: number;
  total: number;
  enrich: string;
  status: string; // outreach progress (lemlist) — NOT the true lead status, see statusLabel below
  last: string; // time since the most recent logged interaction — "—" if none yet
  contactId: string | null; // demo-mode contact link
  avatarSeed: number;
  statusId: string | null; // true lead status (leadStatuses) — null in demo mode, statuses aren't DB rows there
  statusLabel: string; // e.g. Open / Working / Demo Booked / Pending Qualification / Disqualified — admin-renamable, don't match on this
  statusColor: string;
  /** open · working · demo_booked · pending_qualification · disqualified · null — decoupled from
   *  statusLabel (M136/M137) so automation/KPIs survive an admin renaming a status. Match on this,
   *  never on statusLabel, when the intent is "this lead's true pipeline stage is X." */
  statusRole: string | null;
  /** A converted lead's `statusId`/`statusLabel` above stay frozen at whatever they were right
   *  before conversion (convertLeadToOpportunity only ever sets `converted`, never touches
   *  statusId) — these two let a consumer (the Board, M90) treat it as its own synthetic terminal
   *  state instead of leaving it stranded in whatever column it happened to be in when qualified. */
  converted: boolean;
  convertedOpportunityId: string | null;
  /** Raw custom-field values, read by ColumnPicker-selected optional list columns
   *  (components/crm/ColumnPicker.tsx) — everything else on this type is already a named,
   *  mapped-out field, this is the one escape hatch for "any custom field as a column". */
  customFields: Record<string, unknown> | null;
  /** null in demo mode (no real users) — drives the list's "My records" scope toggle. */
  ownerId: string | null;
  /** M147 — where this lead came from (lead_sources, admin-editable via Admin → Sources). Was
   *  fetched for the detail page (LeadDetail below) long before this milestone but never surfaced
   *  on the list; now on both. Null in demo mode and for any lead with no source set. */
  sourceLabel: string | null;
  /** Null in demo mode and for any system-created lead (webhook/lemlist/dialer — see
   *  leads-write.ts's createdBy doc comment) — an automated creation honestly has no person to
   *  attribute. */
  createdByName: string | null;
  /** Mirrors LeadDetail.doNotContact (below) — surfaced on the list/board too so the phone_blacklist
   *  entry markLeadDoNotContact() writes (lib/db/leads-write.ts) is visible without opening the
   *  lead. Always false in demo mode, same as LeadDetail's own demo default. */
  doNotContact: boolean;
};

function fromDemo(): LeadView[] {
  return demoLeads.map((l, i) => {
    const p = leadPerson(l);
    const account = l.contact ? coById(pById(l.contact).company).name : l.companyName!;
    const seq = seqById(l.seq);
    return {
      key: l.contact ?? `demo-${i}`,
      name: p.name,
      role: p.role,
      account,
      email: l.contact ? pById(l.contact).email : null,
      phone: null, // demo dataset has no phone data
      sequence: seq?.name ?? null,
      step: l.step,
      total: seq?.steps.length ?? 0,
      enrich: l.enrich,
      status: l.status,
      last: l.last,
      contactId: l.contact ?? null,
      avatarSeed: i,
      statusId: null,
      statusLabel: l.leadStatus,
      statusColor: leadStatusColor[l.leadStatus] ?? "#969696",
      statusRole: DEMO_STATUS_ROLE_BY_LABEL[l.leadStatus] ?? null,
      // Demo mode never marks a lead converted (see getLeadConversionTrend's own comment below) —
      // there's no demo Opportunity a lead could point back to either.
      converted: false,
      convertedOpportunityId: null,
      customFields: null, // demo dataset has no DB-backed custom fields
      ownerId: null,
      sourceLabel: null, // demo dataset has no lead_sources equivalent
      createdByName: null,
      doNotContact: false,
    };
  });
}

/** Most recent interaction timestamp per lead, for the "Last Activity" column — distinct from
 *  leads.updatedAt, which also bumps on any plain field edit and isn't specific to actual
 *  activity. Mirrors latestStageChangeByOpp's pattern in lib/data/deals.ts. */
async function latestActivityByLead(db: ReturnType<typeof getDb>, leadIds: string[]): Promise<Record<string, Date>> {
  if (leadIds.length === 0) return {};
  const rows = await db
    .select({ leadId: interactions.leadId, occurredAt: interactions.occurredAt })
    .from(interactions)
    .where(inArray(interactions.leadId, leadIds))
    .orderBy(desc(interactions.occurredAt));
  const out: Record<string, Date> = {};
  for (const r of rows) if (r.leadId && !out[r.leadId]) out[r.leadId] = r.occurredAt;
  return out;
}

async function localSequencesByLead(db: ReturnType<typeof getDb>, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await db.select({ leadId: enrollments.leadId, name: sequences.name })
    .from(enrollments).innerJoin(sequences, eq(sequences.id, enrollments.sequenceId))
    .where(and(inArray(enrollments.leadId, ids), inArray(enrollments.status, ["active", "paused"])))
    .orderBy(asc(enrollments.createdAt));
  return new Map(rows.map((row) => [row.leadId, row.name]));
}

async function fromDb(): Promise<LeadView[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: leadsTbl.id,
      firstName: leadsTbl.firstName,
      email: leadsTbl.email,
      verifiedPhone: leadsTbl.verifiedPhone,
      customFields: leadsTbl.customFields,
      accountName: accounts.name,
      enrichmentStatus: leadsTbl.enrichmentStatus,
      outreachStatus: leadsTbl.outreachStatus,
      statusId: leadsTbl.statusId,
      statusLabel: leadStatuses.label,
      statusColor: leadStatuses.color,
      statusRole: leadStatuses.systemRole,
      lemlistCampaignId: leadsTbl.lemlistCampaignId,
      convertedContactId: leadsTbl.convertedContactId,
      converted: leadsTbl.converted,
      updatedAt: leadsTbl.updatedAt,
      ownerId: leadsTbl.leadOwnerId,
      sourceLabel: leadSources.label,
      createdBy: leadsTbl.createdBy,
      doNotContact: leadsTbl.doNotContact,
    })
    .from(leadsTbl)
    .leftJoin(accounts, eq(leadsTbl.convertedAccountId, accounts.id))
    .leftJoin(leadStatuses, eq(leadsTbl.statusId, leadStatuses.id))
    .leftJoin(leadSources, eq(leadsTbl.sourceId, leadSources.id))
    .where(isNull(leadsTbl.deletedAt))
    .orderBy(desc(leadsTbl.createdAt))
    .limit(500);

  const ids = rows.map((r) => r.id);
  const convertedIds = rows.filter((r) => r.converted).map((r) => r.id);
  const [localSequences, campaignInfo, lastActivity, oppRows, userNames] = await Promise.all([
    localSequencesByLead(db, ids),
    rows.some((row) => row.lemlistCampaignId) ? campaignInfoById() : new Map<string, CampaignInfo>(),
    latestActivityByLead(db, ids),
    convertedIds.length
      ? db.select({ id: opportunities.id, leadId: opportunities.leadId }).from(opportunities).where(inArray(opportunities.leadId, convertedIds))
      : Promise.resolve([]),
    userNameById(db),
  ]);
  const oppIdByLeadId = new Map(oppRows.filter((o) => o.leadId).map((o) => [o.leadId as string, o.id]));

  return rows.map((r, i) => {
    const cf = (r.customFields as { last_name?: string; job_title?: string; organisation?: string; phone?: string; mobile?: string } | null) ?? {};
    const activityAt = lastActivity[r.id];
    return {
      key: r.id,
      name: [r.firstName, cf.last_name].filter(Boolean).join(" "),
      role: cf.job_title ?? "—",
      account: r.accountName ?? cf.organisation ?? "—",
      email: r.email,
      phone: r.verifiedPhone ?? cf.mobile ?? cf.phone ?? null,
      sequence: localSequences.get(r.id) ?? (r.lemlistCampaignId && campaignInfo.get(r.lemlistCampaignId)?.name) ?? null,
      step: 0,
      total: 0, // real campaign step-count isn't available from listCampaigns(); step is always 0 too, so this never renders (see LeadsTable's step>0 && total>0 gate)
      enrich: r.enrichmentStatus ?? "Not enriched",
      status: r.outreachStatus ?? r.statusLabel ?? "Open",
      last: activityAt ? timeAgo(activityAt) : "—",
      contactId: r.convertedContactId ?? null,
      avatarSeed: i,
      statusId: r.statusId,
      statusLabel: r.statusLabel ?? "Open",
      statusColor: r.statusColor ?? leadStatusColor[r.statusLabel ?? "Open"] ?? "#969696",
      statusRole: r.statusRole,
      converted: r.converted,
      convertedOpportunityId: r.converted ? (oppIdByLeadId.get(r.id) ?? null) : null,
      customFields: (r.customFields as Record<string, unknown> | null) ?? null,
      ownerId: r.ownerId,
      sourceLabel: r.sourceLabel ?? null,
      createdByName: (r.createdBy && userNames.get(r.createdBy)) ?? null,
      doNotContact: r.doNotContact,
    };
  });
}

export async function listLeadViews(): Promise<LeadView[]> {
  return hasDb() ? fromDb() : fromDemo();
}

export type LeadStatusOption = { id: string; label: string; color: string; position: number; role: string | null };

/** Lead status options for the board's columns and the Demo Outcome control — mirrors
 *  listStages() in lib/data/deals.ts. Demo mode uses the label as the id (statuses aren't DB
 *  rows there), same trick listStages() already uses. */
export async function listLeadStatuses(): Promise<LeadStatusOption[]> {
  if (!hasDb()) {
    return LEAD_STATUSES.map((label, i) => ({
      id: label,
      label,
      color: leadStatusColor[label] ?? "#969696",
      position: i,
      role: DEMO_STATUS_ROLE_BY_LABEL[label] ?? null,
    }));
  }
  const db = getDb();
  const rows = await db.select().from(leadStatuses).orderBy(leadStatuses.position);
  return rows.map((r) => ({ id: r.id, label: r.label, color: r.color ?? "#969696", position: r.position, role: r.systemRole }));
}

/* ============================ Lead funnel ============================ */
// A lead's own funnel labels (buildFunnelStages(), lib/data/deals.ts): "Disqualified" is the
// dropped outcome (mirrors Closed Lost), "Converted" is the funnel's terminal stage (mirrors
// Closed Won) — but unlike Closed Won, there's no leadStatuses row for it: a lead becoming an
// Opportunity is tracked by leads.converted (a boolean), never a status transition. This synthetic
// stage is appended onto the real statuses at funnel-build time so buildFunnelStages() can treat
// it exactly like any other terminal stage.
const LEAD_FUNNEL_LABELS = { droppedLabel: "Disqualified", terminalLabel: "Converted" };
const CONVERTED_COLOR = "#3DD680"; // mint — same choice Closed Won uses on the Deals funnel

async function disqualifiedFromStatusByLeadId(
  db: ReturnType<typeof getDb>,
  disqualifiedLeadIds: string[],
  disqualifiedLabel: string
): Promise<Map<string, string>> {
  if (disqualifiedLeadIds.length === 0) return new Map();
  const rows = await db
    .select({ parentId: statusChangeLogs.parentId, fromStatus: statusChangeLogs.fromStatus, changedAt: statusChangeLogs.changedAt })
    .from(statusChangeLogs)
    .where(and(eq(statusChangeLogs.parentType, "lead"), inArray(statusChangeLogs.parentId, disqualifiedLeadIds), eq(statusChangeLogs.toStatus, disqualifiedLabel)))
    .orderBy(desc(statusChangeLogs.changedAt));
  const out = new Map<string, string>();
  for (const r of rows) {
    // Skips a self-loop "Disqualified -> Disqualified" row (a re-save of the same outcome, before
    // setDemoOutcome's own guard against writing one — app/o/leads/actions.ts) so an already-bad
    // historical row doesn't mask the real, earlier "dropped from Y" transition underneath it: since
    // rows are newest-first, without this the self-loop would win outright, and "Disqualified" isn't
    // a stage buildFunnelStages() recognizes, so the lead would be silently dropped from every count.
    if (!out.has(r.parentId) && r.fromStatus && r.fromStatus !== disqualifiedLabel) out.set(r.parentId, r.fromStatus);
  }
  return out;
}

/** Stage-wise funnel for the Outreach dashboard — mirrors getDealsFunnel() exactly (same pure
 *  buildFunnelStages(), just fed lead statuses/rows and the Disqualified/Converted labels instead
 *  of Closed Lost/Closed Won). `value` is always 1 per lead (leads carry no monetary value the way
 *  opportunities do) — the funnel still works in "count" mode, it just has no meaningful "value"
 *  mode, which is why the UI only ever shows it in count mode (see components/deals/RevenueFunnel
 *  .tsx's `valueToggle` prop). */
export async function getLeadsFunnel(): Promise<FunnelData> {
  const statusOptions = await listLeadStatuses();
  // Matched by role, not the literal label — an admin renaming "Disqualified" (Admin → Pipeline)
  // must still be excluded from the open pipeline and treated as the funnel's dropped bucket.
  const disqualifiedLabel = statusOptions.find((s) => s.role === "disqualified")?.label ?? LEAD_FUNNEL_LABELS.droppedLabel;
  const openStatuses = statusOptions.filter((s) => s.role !== "disqualified").sort((a, b) => a.position - b.position);
  if (openStatuses.length === 0) return { stages: [] };
  const firstStatusLabel = openStatuses[0].label;
  const funnelStages = [
    ...openStatuses,
    { id: "converted", label: "Converted", color: CONVERTED_COLOR, position: openStatuses[openStatuses.length - 1].position + 1 },
  ];

  let rows: FunnelOppRow[];
  let dropFromByLeadId: Map<string, string>;

  if (!hasDb()) {
    rows = demoLeads.map((l, i) => ({ id: l.contact ?? `demo-${i}`, stage: l.leadStatus, value: 1 }));
    // Demo mode has no statusChangeLogs equivalent — every demo Disqualified lead is shown as
    // having dropped from the first stage, same deliberate simplification getDealsFunnel() makes
    // for its own demo-mode Closed Lost rows.
    dropFromByLeadId = new Map(rows.filter((r) => r.stage === disqualifiedLabel).map((r) => [r.id, firstStatusLabel]));
  } else {
    const db = getDb();
    const dbRows = await db
      .select({ id: leadsTbl.id, statusLabel: leadStatuses.label, converted: leadsTbl.converted })
      .from(leadsTbl)
      .leftJoin(leadStatuses, eq(leadsTbl.statusId, leadStatuses.id));
    rows = dbRows.map((r) => ({ id: r.id, stage: r.converted ? "Converted" : (r.statusLabel ?? firstStatusLabel), value: 1 }));
    const disqualifiedIds = rows.filter((r) => r.stage === disqualifiedLabel).map((r) => r.id);
    dropFromByLeadId = await disqualifiedFromStatusByLeadId(db, disqualifiedIds, disqualifiedLabel);
  }

  return { stages: buildFunnelStages(funnelStages, rows, dropFromByLeadId, { ...LEAD_FUNNEL_LABELS, droppedLabel: disqualifiedLabel }) };
}

/* ============================ Lead conversion trend ============================ */
/** Every converted lead's conversion date — leads has no convertedAt column, but converting a
 *  lead creates exactly one Opportunity in the same transaction with `leadId` pointing back
 *  (lib/db/convert.ts) — that Opportunity's own createdAt IS the conversion moment, a real
 *  timestamp rather than a guess. A converted lead whose Opportunity can't be found (deleted, or
 *  predates leadId being recorded) has no discoverable date — same graceful fallback
 *  buildArrTrendPoints() already handles for a Closed Won deal with no logged transition. */
async function convertedAtByLeadId(db: ReturnType<typeof getDb>, convertedLeadIds: string[]): Promise<Map<string, Date>> {
  if (convertedLeadIds.length === 0) return new Map();
  const rows = await db
    .select({ leadId: opportunities.leadId, createdAt: opportunities.createdAt })
    .from(opportunities)
    .where(inArray(opportunities.leadId, convertedLeadIds));
  const out = new Map<string, Date>();
  for (const r of rows) if (r.leadId && !out.has(r.leadId)) out.set(r.leadId, r.createdAt);
  return out;
}

/** Leads converted by week, trailing `weeks` weeks — the Outreach dashboard's stats panel
 *  equivalent of getClosedWonArrTrend(). Each converted lead counts as `value: 1` (a plain
 *  conversion count, not a dollar amount) so buildArrTrendPoints() — already fully generic over
 *  what "value" means — needs no changes to be reused here. */
export async function getLeadConversionTrend(weeks = 25): Promise<ArrTrend> {
  const now = new Date();
  if (!hasDb()) {
    // Demo mode has no statusChangeLogs/opportunity link to derive a real conversion date from —
    // none of the demo leads are marked converted, so this is always an honest zero rather than a
    // fabricated history.
    return buildArrTrendPoints([], weeks, now);
  }
  const db = getDb();
  const convertedRows = await db.select({ id: leadsTbl.id }).from(leadsTbl).where(eq(leadsTbl.converted, true));
  const dateByLead = await convertedAtByLeadId(db, convertedRows.map((r) => r.id));
  const deals = convertedRows.map((r) => ({ value: 1, closedAt: dateByLead.get(r.id) ?? null }));
  return buildArrTrendPoints(deals, weeks, now);
}

/* ============================ Lead detail ============================ */
export type LeadDetail = LeadView & {
  lemlistCampaignId: string | null;
  email: string | null;
  phone: string | null;
  linkedin: string | null;
  opened: string;
  converted: boolean;
  convertedOpportunityId: string | null;
  customFields: Record<string, unknown> | null;
  /** M52 — set automatically off a "Connected + Do not contact" call disposition, or manually via
   *  Edit Lead; either path also blacklists the phone (lib/db/leads-write.ts's
   *  markLeadDoNotContact()). */
  doNotContact: boolean;
  timeline: TimelineItem[];
  /** Raw fields for the edit form (as opposed to the merged/formatted display values above). */
  firstNameRaw: string;
  verifiedEmail: string | null;
  statusLabelRaw: string | null;
  // sourceLabel now comes from LeadView (M147) — was declared here on its own before the list
  // view had any concept of it.
  createdAt: Date | null;
  createdByName: string | null;
  /** True when `createdBy` is null — no signed-in actor was involved in creating this lead (a
   *  lemlist webhook, a dialer sync, a CSV import run with no session). Drives the inline-editing
   *  lock: everyone but an Admin loses every EditableCard's edit affordance on a record like this.
   *  Always false in demo mode — there's no such concept there, and locking demo data would just
   *  make the sandbox experience worse for no reason. */
  systemCreated: boolean;
  demoOutcome: string | null;
  disqualifyCategory: string | null;
  disqualifyReason: string | null;
  disqualifyCompetitor: string | null;
  /** Earliest logged call or email (M46 — narrowed from "any interaction", see M44) — distinct
   *  from `timeline`'s newest-first, capped list, which drops anything past the 50 most recent
   *  rows. Powers "First Activity" in the Lead Progression bubble on the Lead detail page. Null
   *  until the first qualifying interaction lands. */
  firstActivityAt: Date | null;
  /** Every past call on this lead (M51, broadened after an initial version only covered the old
   *  S9N Power Dialer's structured disposition/sentiment data, source `"dialer"` — that left it
   *  silently empty for any lead whose calls all went through the native DialerDrawer instead,
   *  which logs `source: "manual"` with no structured sentiment, just free-text notes). Now
   *  channel-scoped (`channel === "call"`) so both kinds show: dialer-sourced rows carry a real
   *  disposition/sentiment label, manual/native rows fall back to their subject + a notes excerpt.
   *  Derived from the same capped-50, newest-first `tl` query as `timeline` below rather than a
   *  second query. Shown in DialerDrawer right after logging a new call. */
  callSentimentHistory: { id: string; occurredAt: Date; label: string; notes: string | null; disposition: string | null; sentiment: string | null }[];
  /** Real SMS history for DialerDrawer's Text tab (bug fix — it used to render nothing but the
   *  current session's own sends). Same capped-50, newest-first `tl` query as callSentimentHistory
   *  above, just filtered/reversed by deriveMessageThread() instead of a second query. */
  messageThread: MessageThreadItem[];
};

function leadDetailFromDemo(key: string): LeadDetail | null {
  const idx = demoLeads.findIndex((l, i) => (l.contact ?? `demo-${i}`) === key);
  if (idx === -1) return null;
  const l = demoLeads[idx];
  const base = fromDemo()[idx];
  const p = l.contact ? pById(l.contact) : null;
  return {
    ...base,
    email: p?.email ?? null,
    phone: null,
    linkedin: null,
    opened: "—",
    converted: false,
    convertedOpportunityId: null,
    lemlistCampaignId: null,
    customFields: null,
    firstNameRaw: base.name,
    verifiedEmail: null,
    statusLabelRaw: null,
    sourceLabel: null,
    createdAt: null,
    createdByName: null,
    systemCreated: false,
    demoOutcome: null,
    disqualifyCategory: null,
    disqualifyReason: null,
    disqualifyCompetitor: null,
    firstActivityAt: null,
    doNotContact: false,
    callSentimentHistory: [], // demo dataset has no call-interaction history
    messageThread: [], // demo dataset has no SMS history
    timeline: l.contact
      ? demoInteractions
          .filter((i) => i.contact === l.contact)
          .map((i) => demoTimelineItem(i, p!.name))
      : [],
  };
}

async function leadDetailFromDb(id: string): Promise<LeadDetail | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: leadsTbl.id,
      firstName: leadsTbl.firstName,
      email: leadsTbl.email,
      verifiedEmail: leadsTbl.verifiedEmail,
      verifiedPhone: leadsTbl.verifiedPhone,
      customFields: leadsTbl.customFields,
      accountName: accounts.name,
      enrichmentStatus: leadsTbl.enrichmentStatus,
      outreachStatus: leadsTbl.outreachStatus,
      statusId: leadsTbl.statusId,
      statusLabel: leadStatuses.label,
      statusColor: leadStatuses.color,
      statusRole: leadStatuses.systemRole,
      sourceLabel: leadSources.label,
      demoOutcome: leadsTbl.demoOutcome,
      disqualifyCategory: leadsTbl.disqualifyCategory,
      disqualifyReason: leadsTbl.disqualifyReason,
      disqualifyCompetitor: leadsTbl.disqualifyCompetitor,
      doNotContact: leadsTbl.doNotContact,
      lemlistCampaignId: leadsTbl.lemlistCampaignId,
      convertedContactId: leadsTbl.convertedContactId,
      converted: leadsTbl.converted,
      createdAt: leadsTbl.createdAt,
      createdBy: leadsTbl.createdBy,
      updatedAt: leadsTbl.updatedAt,
      ownerId: leadsTbl.leadOwnerId,
    })
    .from(leadsTbl)
    .leftJoin(accounts, eq(leadsTbl.convertedAccountId, accounts.id))
    .leftJoin(leadStatuses, eq(leadsTbl.statusId, leadStatuses.id))
    .leftJoin(leadSources, eq(leadsTbl.sourceId, leadSources.id))
    .where(and(eq(leadsTbl.id, id), isNull(leadsTbl.deletedAt)))
    .limit(1);
  if (!row) return null;

  const [opp] = row.converted
    ? await db.select({ id: opportunities.id }).from(opportunities).where(eq(opportunities.leadId, id)).limit(1)
    : [];

  const [tl, localSequences, campaignInfo, firstActivity, userNames] = await Promise.all([
    db
      .select()
      .from(interactions)
      .where(eq(interactions.leadId, id))
      .orderBy(desc(interactions.occurredAt))
      .limit(50),
    localSequencesByLead(db, [id]),
    row.lemlistCampaignId ? campaignInfoById() : new Map<string, CampaignInfo>(),
    // Separate ascending/limit-1 query rather than reading off `tl`'s tail — `tl` is capped at
    // 50 rows (newest-first), so a lead with more activity than that would silently report its
    // 50th-most-recent row as "first". Scoped to call/email (M46) — "first activity" means the
    // first real outreach touch, not any interaction (an SMS, a synced LinkedIn event, etc.).
    db
      .select({ occurredAt: interactions.occurredAt })
      .from(interactions)
      .where(and(eq(interactions.leadId, id), or(eq(interactions.channel, "call"), eq(interactions.channel, "email"))))
      .orderBy(asc(interactions.occurredAt))
      .limit(1),
    userNameById(db),
  ]);

  const cf = (row.customFields as { last_name?: string; job_title?: string; organisation?: string; phone?: string; mobile?: string; linkedin?: string; lemlist_campaign?: string; lemlist_campaign_status?: string } | null) ?? {};
  const campaign = row.lemlistCampaignId ? (campaignInfo.get(row.lemlistCampaignId) ?? null) : null;
  const campaignName = campaign?.name ?? null;
  // "Lemlist Campaign" / "Campaign Status" are display-only derived fields (M45 / this addition) —
  // the real source of truth stays `leads.lemlistCampaignId`; this just makes the resolved name +
  // the campaign's current active/paused state visible in the Additional Details grid, instead of
  // only as a chip under Contact details. Never overwrites a genuinely stored value under either
  // key (there shouldn't be one — nothing writes to them — but fill-only-if-missing matches every
  // other derived-field pattern in this codebase).
  const derivedCampaignFields = {
    ...(campaignName && !cf.lemlist_campaign ? { lemlist_campaign: campaignName } : {}),
    ...(campaign?.status && !cf.lemlist_campaign_status ? { lemlist_campaign_status: campaign.status } : {}),
  };
  const customFieldsWithCampaign = Object.keys(derivedCampaignFields).length
    ? { ...(row.customFields as Record<string, unknown> | null), ...derivedCampaignFields }
    : (row.customFields as Record<string, unknown> | null);

  return {
    key: row.id,
    name: [row.firstName, cf.last_name].filter(Boolean).join(" "),
    role: cf.job_title ?? "—",
    account: row.accountName ?? cf.organisation ?? "—",
    sequence: localSequences.get(id) ?? campaignName,
    lemlistCampaignId: row.lemlistCampaignId ?? null,
    step: 0,
    total: 0,
    enrich: row.enrichmentStatus ?? "Not enriched",
    status: row.outreachStatus ?? row.statusLabel ?? "Open",
    last: row.updatedAt ? timeAgo(row.updatedAt) : "—",
    contactId: row.convertedContactId ?? null,
    avatarSeed: 0,
    statusId: row.statusId,
    statusLabel: row.statusLabel ?? "Open",
    statusColor: row.statusColor ?? leadStatusColor[row.statusLabel ?? "Open"] ?? "#969696",
    statusRole: row.statusRole,
    email: row.email,
    phone: row.verifiedPhone ?? cf.mobile ?? cf.phone ?? null,
    linkedin: cf.linkedin ?? null,
    opened: fmtDate(row.createdAt),
    converted: row.converted,
    convertedOpportunityId: opp?.id ?? null,
    customFields: customFieldsWithCampaign,
    ownerId: row.ownerId,
    doNotContact: row.doNotContact,
    firstNameRaw: row.firstName,
    verifiedEmail: row.verifiedEmail,
    statusLabelRaw: row.statusLabel ?? null,
    sourceLabel: row.sourceLabel ?? null,
    demoOutcome: row.demoOutcome ?? null,
    disqualifyCategory: row.disqualifyCategory ?? null,
    disqualifyReason: row.disqualifyReason ?? null,
    disqualifyCompetitor: row.disqualifyCompetitor ?? null,
    createdAt: row.createdAt,
    createdByName: (row.createdBy && userNames.get(row.createdBy)) ?? null,
    systemCreated: row.createdBy === null,
    firstActivityAt: firstActivity[0]?.occurredAt ?? null,
    callSentimentHistory: tl
      .filter((i) => i.channel === "call")
      .map((i) => {
        const meta = (i.meta as { disposition?: string; sentiment?: string } | null) ?? {};
        const notes = i.body?.trim() || null;
        return {
          id: i.id,
          occurredAt: i.occurredAt,
          label: i.subject ?? "Call logged",
          notes: notes && notes.length > 140 ? notes.slice(0, 140).trimEnd() + "…" : notes,
          disposition: meta.disposition ?? null,
          sentiment: meta.sentiment ?? null,
        };
      }),
    messageThread: deriveMessageThread(tl),
    timeline: tl.map((i) => mapInteractionToTimelineItem(i, "")),
  };
}

export async function getLeadDetail(id: string): Promise<LeadDetail | null> {
  return hasDb() ? leadDetailFromDb(id) : leadDetailFromDemo(id);
}

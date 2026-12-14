/* Deals-side view layer — DB-backed when DATABASE_URL is set, otherwise mapped from the
   demo dataset so the app works with no database connected. Mirrors lib/data/leads.ts.
   One shape per surface; pages consume these, never the schema or demo data directly. */
import { eq, inArray, desc, and, or, isNull, isNotNull } from "drizzle-orm";
import { hasDb, getDb } from "@/lib/db/client";
import {
  opportunities,
  accounts,
  contacts,
  opportunityStages,
  opportunityContacts,
  commercialDocuments,
  msas,
  products,
  interactions,
  statusChangeLogs,
  users,
  leadSources,
  leads,
} from "@/lib/db/schema";
import * as demo from "@/lib/crm-data";
import { fmtDate, timeAgo } from "@/lib/format-date";
import { userNameById } from "@/lib/auth/users";
import { type TimelineItem, demoTimelineItem, mapInteractionToTimelineItem } from "@/lib/data/timeline";
import { deriveMessageThread, type MessageThreadItem } from "@/lib/data/messages";

/* ---------- view types ---------- */
export type OppView = {
  id: string;
  name: string;
  accountId: string;
  account: string;
  stage: string;
  stageId: string | null; // null in demo mode (stages aren't DB rows there)
  value: number;
  estimated: boolean;
  docStatus: string | null;
  docNo: string | null;
  opened: string;
  fromOutreach: boolean;
  primaryName: string | null;
  daysInStage: number | null; // null in demo mode — no statusChangeLogs to derive it from
  /** M166 — days since the most recent logged interaction (same MAX(interactions.occurredAt)
   *  fallback-to-updatedAt basis as `last`/no_activity workflow trigger), just as a number instead
   *  of a timeAgo string. Drives the redefined "stagnant" signal (was days-in-stage; a deal can sit
   *  in one stage for weeks of real, logged back-and-forth and isn't actually stuck) — see
   *  STAGNANT_DAYS below. Null in demo mode. */
  daysSinceActivity: number | null;
  /** Raw custom-field values for ColumnPicker-selected optional list columns. */
  customFields: Record<string, unknown> | null;
  /** Inherited from the parent account (opportunities have no owner column of their own — see
   *  oppDetailFromDb's own comment). null in demo mode. */
  ownerId: string | null;
  /** M147 — where this opportunity came from: carried over from the originating lead's own source
   *  on conversion (lib/db/convert.ts), or set directly for a deal opened straight in Deals mode.
   *  Same lead_sources table Lead uses. Null in demo mode and for any opportunity with no source. */
  sourceLabel: string | null;
  /** Time since the most recent logged interaction on this opportunity — "—" if none yet. Same
   *  MAX(interactions.occurredAt)-with-updatedAt-fallback definition lib/db/workflow-rules.ts's
   *  no_activity trigger uses, so what's shown here always agrees with what a "no activity for N
   *  days" workflow rule judges. */
  last: string;
  /** Null in demo mode and for any system-created opportunity. */
  createdByName: string | null;
  /** M164 — drives sales forecasting. "YYYY-MM-DD" (drizzle's `date` mode), null until a rep sets
   *  it. Always null in demo mode (no synthetic dates seeded). */
  expectedCloseDate: string | null;
  /** M164 — one of OPPORTUNITY_LOSS_REASONS or null; only meaningful once stage is Closed Lost.
   *  Feeds the Win Rate & Loss Reasons report (/d/reports). Always null in demo mode. */
  lossReason: string | null;
  /** M169 — item 8: free text + date, rep-set. Editing it rolls the OLD value into an interactions
   *  note (see app/d/actions.ts's updateOpportunityOverview) — the Timeline card IS the rolling
   *  history, not a second table. Always null in demo mode. */
  nextStep: string | null;
  nextStepDue: string | null;
};

/** M164 — a fixed picklist (not an admin-editable table like disqualify_reasons) for why a Closed
 *  Lost opportunity was lost. Shown on the Overview card only once a deal reaches Closed Lost. */
export const OPPORTUNITY_LOSS_REASONS = [
  "Price",
  "Timing / budget",
  "Chose a competitor",
  "No decision / went dark",
  "Not a fit",
  "Lost champion",
  "Other",
] as const;

export type StageOption = {
  id: string;
  label: string;
  color: string;
  position: number;
  /** M159 — opportunity-only (undefined for the lead-status funnel's reuse of this same type via
   *  buildFunnelStages — see lib/data/leads.ts). Null in demo mode and for a plain custom stage.
   *  Lets a caller (KanbanBoard's drag dimming, the dashboard's forecast weighting) tell a
   *  terminal/system stage apart from an ordinary one without hardcoding a label — see
   *  lib/db/opportunity-stages.ts's isTerminalRole. */
  systemRole?: string | null;
  /** M159 — opportunity-only, same reasoning as systemRole above. 0-100 forecast weight, null if
   *  unset. Replaces app/d/page.tsx's old hardcoded STAGE_WEIGHT literal. */
  probability?: number | null;
};

export type OppDetail = OppView & {
  contacts: { id: string; name: string; role: string; isPrimary: boolean }[];
  msa: { docNo: string; status: string } | null;
  timeline: TimelineItem[];
  customFields: Record<string, unknown> | null;
  /** Raw fields for the edit form. */
  estimatedValueRaw: number | null;
  createdAt: Date | null;
  createdByName: string | null;
  /** True when createdBy is null — see LeadDetail's systemCreated (lib/data/leads.ts) for the
   *  full reasoning; same inline-editing-lock signal, mirrored across every object type. */
  systemCreated: boolean;
  /** Opportunities have no owner of their own — this is the parent account's owner, shown on the
   *  deal so a rep can see at a glance whose book it's in without navigating to the account. */
  ownerId: string | null;
  ownerName: string | null;
  /** MEDDPICC qualification (M57). Economic Buyer / Champion are real Contact references — the
   *  raw id (for the edit form's select) plus the resolved display name (for the read-only card),
   *  since the selected contact isn't necessarily one of `contacts` (Stakeholders) above. */
  meddpiccMetrics: string | null;
  meddpiccEconomicBuyerContactId: string | null;
  meddpiccEconomicBuyerName: string | null;
  meddpiccDecisionCriteria: string | null;
  meddpiccDecisionProcess: string | null;
  meddpiccPaperProcess: string | null;
  meddpiccIdentifyPain: string | null;
  meddpiccChampionContactId: string | null;
  meddpiccChampionName: string | null;
  meddpiccCompetition: string | null;
  /** Every contact on this opportunity's account — the candidate pool for the Economic Buyer /
   *  Champion selects (deliberately broader than just the Stakeholders list above, since either
   *  role might not have been added as a stakeholder yet). */
  accountContacts: { id: string; name: string }[];
};

export type AccountView = {
  id: string; name: string; sector: string; hq: string;
  status: string; score: number; people: number; openOpps: number; openValue: number;
  ownerId: string | null; ownerName: string | null;
  /** Raw custom-field values for ColumnPicker-selected optional list columns. */
  customFields: Record<string, unknown> | null;
  /** Same definition as OppView.last — see that field's own comment. */
  last: string;
  /** Null in demo mode and for any system-created account. */
  createdByName: string | null;
};
export type AccountDetail = AccountView & {
  domain: string | null;
  customFields: Record<string, unknown> | null;
  createdAt: Date | null;
  createdByName: string | null;
  systemCreated: boolean;
  contacts: { id: string; name: string; role: string }[];
  opportunities: { id: string; name: string; stage: string; value: number }[];
  timeline: TimelineItem[];
};
export type ContactRowView = {
  id: string; name: string; role: string; account: string; oppCount: number;
  /** Time since the most recent logged interaction — same definition as OppView.last (was
   *  previously just this contact's updatedAt, which also bumps on a plain field edit and isn't
   *  specific to real activity — made consistent with the other three objects). */
  last: string;
  /** Raw custom-field values for ColumnPicker-selected optional list columns. */
  customFields: Record<string, unknown> | null;
  /** null in demo mode — drives the list's "My records" scope toggle. */
  ownerId: string | null;
  /** Null in demo mode and for any system-created contact. */
  createdByName: string | null;
};
export type ContactDetail = ContactRowView & {
  firstName: string;
  lastName: string | null;
  email: string | null;
  accountId: string | null;
  /** Read live off the linked Account's own `sector` custom field, not copied onto the Contact —
   *  so it can never go stale the way a copy-on-create value would if the Account's sector later
   *  changes. */
  accountSector: string | null;
  ownerId: string | null;
  ownerName: string | null;
  createdAt: Date | null;
  createdByName: string | null;
  systemCreated: boolean;
  customFields: Record<string, unknown> | null;
  opportunities: { id: string; name: string; stage: string; value: number; isPrimary: boolean }[];
  timeline: TimelineItem[];
  /** No typed column on contacts (unlike leads.verifiedPhone) — resolved from customFields the
   *  same mobile-then-phone precedence lib/data/leads.ts's LeadDetail.phone uses, so a contact
   *  synced in under either key still surfaces here. Drives the click-to-call DialerDrawer on the
   *  Contact detail page. */
  phone: string | null;
  /** Same derivation as LeadDetail.callSentimentHistory — off the same capped timeline query, not
   *  a second one. Shown in DialerDrawer right after logging a new call. */
  callSentimentHistory: { id: string; occurredAt: Date; label: string; notes: string | null; disposition: string | null; sentiment: string | null }[];
  /** Same derivation as LeadDetail.messageThread — off the same capped timeline query. Real SMS
   *  history for DialerDrawer's Text tab, opened from a Contact's own page. */
  messageThread: MessageThreadItem[];
};
export type DocView = { id: string; oppId: string; oppName: string; account: string; status: string; docNo: string; value: number; currency: string; opened: string };
export type ProductView = { id: string; sku: string; name: string; line: string; unit: string; freq: string; price: number; currency: string; active: boolean };
export type MsaView = {
  id: string; docNo: string; account: string; oppId: string; oppName: string;
  status: string; term: number; value: number; currency: string; effective: string; expiry: string; autoRenew: boolean;
  daysToExpiry: number | null; // null in demo mode — expiry is a display string there, not a real date
};

/* ---------- helpers ---------- */
const isOpen = (stage: string) => stage !== "Closed Won" && stage !== "Closed Lost";

/** M166 — "stagnant" threshold, redefined from Sachin/Rakesh's 2026-08-28 review: was 14 days
 *  since the last stage change, which produced false positives around holidays (a deal can be
 *  quiet in the calendar but still moving in real conversations). Now 4 weeks since the last
 *  logged interaction — see OppView.daysSinceActivity. Single export, replacing three separate
 *  `STAGNANT_DAYS = 14` copies (app/d/page.tsx, app/d/opportunities/page.tsx,
 *  app/d/opportunities/[id]/page.tsx). */
export const STAGNANT_DAYS = 28;

/** Most recent statusChangeLogs row per opportunity — "days in stage" is the age of that row
 *  (or of the opportunity itself, when it's never changed stage). Underpins the stagnant-deal
 *  alert and the detail page's "time in current stage" badge. */
async function latestStageChangeByOpp(
  db: ReturnType<typeof getDb>,
  oppIds: string[]
): Promise<Record<string, Date>> {
  if (oppIds.length === 0) return {};
  const rows = await db
    .select({ parentId: statusChangeLogs.parentId, changedAt: statusChangeLogs.changedAt })
    .from(statusChangeLogs)
    .where(inArray(statusChangeLogs.parentId, oppIds))
    .orderBy(desc(statusChangeLogs.changedAt));
  const out: Record<string, Date> = {};
  for (const r of rows) if (!out[r.parentId]) out[r.parentId] = r.changedAt;
  return out;
}

function daysSince(d: Date): number {
  return Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000);
}

/** Stage options for the opportunity detail page's stage-change control, and the board's columns. */
export async function listStages(): Promise<StageOption[]> {
  if (!hasDb()) {
    return demo.STAGES.map((label, i) => ({
      id: label,
      label,
      color: demo.stageColor[label] ?? "#969696",
      position: i,
      systemRole: demo.STAGE_SYSTEM_ROLES[label] ?? null,
      probability: demo.STAGE_PROBABILITY[label] ?? null,
    }));
  }
  const db = getDb();
  const rows = await db.select().from(opportunityStages).orderBy(opportunityStages.position);
  return rows.map((r) => ({ id: r.id, label: r.label, color: r.color ?? "#969696", position: r.position, systemRole: r.systemRole, probability: r.probability }));
}

/* ============================ Revenue funnel ============================ */
export type FunnelBucket = { count: number; value: number };
export type FunnelStage = {
  label: string;
  color: string;
  position: number;
  /** Cumulative — every opportunity that reached this stage or later, whether it's still open,
   *  went on to a later stage, or has since dropped. Drives the tapering funnel-body width, same
   *  as a classic conversion funnel. */
  count: number;
  value: number;
  /** Currently sitting at exactly this stage, still open — null (not zero) when there's nothing
   *  to show, so a caller can tell "no ribbon" apart from "a real zero" at a glance. */
  pending: FunnelBucket | null;
  /** Reached this stage, then moved to Closed Lost from here specifically (not from a later
   *  stage) — null on the terminal Closed Won stage, which has nothing to drop from by
   *  definition. */
  dropped: FunnelBucket | null;
};
export type FunnelData = { stages: FunnelStage[] };

/** For every currently-Closed-Lost opportunity, which stage it was at right before the loss —
 *  i.e. the `fromStatus` on its most recent statusChangeLogs row transitioning `toStatus:
 *  "Closed Lost"`. An opportunity lost with no such row on file (created lost directly, or a
 *  logging gap predating this feature) has no way to know its real drop point — callers should
 *  fall back to the funnel's first stage for those rather than dropping them from the funnel
 *  entirely, so the total lost count still reconciles. */
async function droppedFromStageByOppId(db: ReturnType<typeof getDb>, lostOppIds: string[]): Promise<Map<string, string>> {
  if (lostOppIds.length === 0) return new Map();
  const rows = await db
    .select({ parentId: statusChangeLogs.parentId, fromStatus: statusChangeLogs.fromStatus, changedAt: statusChangeLogs.changedAt })
    .from(statusChangeLogs)
    .where(and(inArray(statusChangeLogs.parentId, lostOppIds), eq(statusChangeLogs.toStatus, "Closed Lost")))
    .orderBy(desc(statusChangeLogs.changedAt));
  const out = new Map<string, string>();
  for (const r of rows) {
    // Same defensive skip disqualifiedFromStatusByLeadId (lib/data/leads.ts) applies for leads —
    // updateOpportunityStage already refuses to write a "Closed Lost -> Closed Lost" self-loop, but
    // this guards against any that predate that check or slip in some other way, since "Closed Lost"
    // isn't a stage buildFunnelStages() recognizes and would otherwise drop the opp from every count.
    if (!out.has(r.parentId) && r.fromStatus && r.fromStatus !== "Closed Lost") out.set(r.parentId, r.fromStatus);
  }
  return out;
}

export type FunnelOppRow = { id: string; stage: string | null; value: number };
export type FunnelLabels = { droppedLabel: string; terminalLabel: string };
const DEALS_FUNNEL_LABELS: FunnelLabels = { droppedLabel: "Closed Lost", terminalLabel: "Closed Won" };

/** Pure aggregation — no DB/demo-data awareness at all, so it's directly unit-testable with
 *  synthetic input (see scripts/db-selftest.ts's Scenario for this). Takes the funnel's ordered
 *  stages (the dropped-outcome status already excluded by the caller — e.g. "Closed Lost" for
 *  deals, "Disqualified" for leads), every record's current stage/value, and a precomputed "which
 *  stage did this dropped record actually drop from" map, and produces each stage's cumulative
 *  reach plus its own pending/dropped breakdown. Generic over what the dropped/terminal status is
 *  actually called (`labels`, defaulting to the Deals funnel's own Closed Lost/Closed Won) so
 *  lib/data/leads.ts's Outreach funnel (Disqualified/Converted) can reuse this unchanged rather
 *  than duplicating the whole aggregation. */
export function buildFunnelStages(funnelStages: StageOption[], rows: FunnelOppRow[], dropFromByOppId: Map<string, string>, labels: FunnelLabels = DEALS_FUNNEL_LABELS): FunnelStage[] {
  if (funnelStages.length === 0) return [];
  const { droppedLabel, terminalLabel } = labels;
  const ordered = [...funnelStages].sort((a, b) => a.position - b.position);
  const firstStageLabel = ordered[0].label;
  const positionByLabel = new Map(ordered.map((s) => [s.label, s.position]));
  const acc = new Map(ordered.map((s) => [s.label, { count: 0, value: 0, pendingCount: 0, pendingValue: 0, droppedCount: 0, droppedValue: 0 }]));

  for (const r of rows) {
    if (!r.stage) continue; // shouldn't happen (stageId is NOT NULL), guard anyway
    const isDropped = r.stage === droppedLabel;
    const effectiveStage = isDropped ? (dropFromByOppId.get(r.id) ?? firstStageLabel) : r.stage;
    const pos = positionByLabel.get(effectiveStage);
    if (pos == null) continue; // stage renamed/removed since this record last moved — nothing to attribute it to

    // Cumulative reach: this record counts toward every stage up to and including the furthest
    // one it actually got to (its current stage if still open/terminal, or its drop point if
    // dropped) — this is what tapers the funnel body, same as any conversion funnel.
    for (const s of ordered) {
      if (s.position > pos) break;
      const a = acc.get(s.label)!;
      a.count++;
      a.value += r.value;
    }

    if (isDropped) {
      const a = acc.get(effectiveStage)!;
      a.droppedCount++;
      a.droppedValue += r.value;
    } else if (r.stage !== terminalLabel) {
      const a = acc.get(r.stage)!;
      a.pendingCount++;
      a.pendingValue += r.value;
    }
  }

  return ordered.map((s) => {
    const a = acc.get(s.label)!;
    const isTerminal = s.label === terminalLabel;
    return {
      label: s.label,
      color: s.color,
      position: s.position,
      count: a.count,
      value: a.value,
      pending: !isTerminal && a.pendingCount > 0 ? { count: a.pendingCount, value: a.pendingValue } : null,
      dropped: !isTerminal && a.droppedCount > 0 ? { count: a.droppedCount, value: a.droppedValue } : null,
    };
  });
}

/** Stage-wise revenue funnel for the Deals dashboard — every open stage (Demo Booked through
 *  Pending Payment) split into what's still pending there vs. what dropped out from there, with
 *  Closed Won as the funnel's clean terminal stage (no pending/dropped breakdown of its own).
 *  Closed Lost isn't a funnel stage in its own right — it's the outcome every "dropped" bucket
 *  points back to the real stage it happened at. */
export async function getDealsFunnel(): Promise<FunnelData> {
  const stageOptions = await listStages();
  const funnelStages = stageOptions.filter((s) => s.label !== "Closed Lost");
  if (funnelStages.length === 0) return { stages: [] };
  const firstStageLabel = [...funnelStages].sort((a, b) => a.position - b.position)[0].label;

  let rows: FunnelOppRow[];
  let dropFromByOppId: Map<string, string>;

  if (!hasDb()) {
    rows = demo.opps.map((o) => ({ id: o.id, stage: o.stage, value: o.value }));
    // Demo mode has no statusChangeLogs equivalent to derive a real drop point from — every
    // demo Closed Lost deal is shown as having dropped from the first stage, a deliberate
    // simplification (never wrong in a misleading way, just less specific) since this path only
    // ever backs local dev with no DATABASE_URL set, never real data.
    dropFromByOppId = new Map(rows.filter((r) => r.stage === "Closed Lost").map((r) => [r.id, firstStageLabel]));
  } else {
    const db = getDb();
    const dbRows = await db
      .select({
        id: opportunities.id,
        stage: opportunityStages.label,
        value: opportunities.value,
        estimatedValue: opportunities.estimatedValue,
      })
      .from(opportunities)
      .leftJoin(opportunityStages, eq(opportunities.stageId, opportunityStages.id));
    rows = dbRows.map((r) => ({ id: r.id, stage: r.stage, value: r.value ?? r.estimatedValue ?? 0 }));
    const lostIds = rows.filter((r) => r.stage === "Closed Lost").map((r) => r.id);
    dropFromByOppId = await droppedFromStageByOppId(db, lostIds);
  }

  return { stages: buildFunnelStages(funnelStages, rows, dropFromByOppId) };
}

/* ============================ Closed-Won ARR trend ============================ */
export type ArrTrendPoint = { weekStart: string; value: number }; // weekStart: ISO date (Monday)
export type ArrTrend = { points: ArrTrendPoint[]; total: number; dealCount: number };

function mondayOf(d: Date): Date {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  t.setUTCDate(t.getUTCDate() + diff);
  return t;
}

/** Pure — bucket a set of (closedAt, value) pairs into consecutive Monday-start weeks covering
 *  the trailing `weeks` weeks up to `now`, zero-filling any week with no closes so the chart's
 *  x-axis stays continuous instead of skipping gaps. A deal with no discoverable close date
 *  (`closedAt: null` — no matching statusChangeLogs row) is still counted in `total`/`dealCount`
 *  but can't be placed on the timeline, so it's left out of `points`. Exported for db:selftest. */
export function buildArrTrendPoints(deals: { value: number; closedAt: Date | null }[], weeks: number, now: Date): ArrTrend {
  const total = deals.reduce((s, d) => s + d.value, 0);
  const start = mondayOf(new Date(now.getTime() - (weeks - 1) * 7 * 86_400_000));
  const buckets = new Map<string, number>();
  for (let i = 0; i < weeks; i++) {
    const wk = new Date(start.getTime() + i * 7 * 86_400_000);
    buckets.set(wk.toISOString().slice(0, 10), 0);
  }
  for (const d of deals) {
    if (!d.closedAt) continue;
    const key = mondayOf(d.closedAt).toISOString().slice(0, 10);
    if (buckets.has(key)) buckets.set(key, (buckets.get(key) ?? 0) + d.value);
  }
  const points = [...buckets.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([weekStart, value]) => ({ weekStart, value }));
  return { points, total, dealCount: deals.length };
}

/** For every Closed Won opportunity, its close date — the `changedAt` on its most recent
 *  statusChangeLogs row transitioning `toStatus: "Closed Won"`. Mirrors droppedFromStageByOppId's
 *  approach (same table, same "most recent row wins" tie-break), just reading changedAt instead
 *  of fromStatus. */
export async function closedAtByOppId(db: ReturnType<typeof getDb>, wonOppIds: string[]): Promise<Map<string, Date>> {
  if (wonOppIds.length === 0) return new Map();
  const rows = await db
    .select({ parentId: statusChangeLogs.parentId, changedAt: statusChangeLogs.changedAt })
    .from(statusChangeLogs)
    .where(and(inArray(statusChangeLogs.parentId, wonOppIds), eq(statusChangeLogs.toStatus, "Closed Won")))
    .orderBy(desc(statusChangeLogs.changedAt));
  const out = new Map<string, Date>();
  for (const r of rows) if (!out.has(r.parentId)) out.set(r.parentId, r.changedAt);
  return out;
}

/** Every Closed-Won opportunity's value + close date (null when no logged transition) — shared by
 *  getClosedWonArrTrend and M167's getClosedArrSummary so both read the exact same "what counts as
 *  won, and when did it close" definition off one query. Matches by systemRole, not the
 *  admin-renameable label, so renaming the Closed Won stage (Admin -> Pipeline) can't silently
 *  zero either dashboard. */
async function closedWonDeals(db: ReturnType<typeof getDb>): Promise<{ value: number; closedAt: Date | null }[]> {
  const wonRows = await db
    .select({ id: opportunities.id, value: opportunities.value, estimatedValue: opportunities.estimatedValue })
    .from(opportunities)
    .leftJoin(opportunityStages, eq(opportunities.stageId, opportunityStages.id))
    .where(eq(opportunityStages.systemRole, "closed_won"));
  const dateByOpp = await closedAtByOppId(db, wonRows.map((r) => r.id));
  return wonRows.map((r) => ({ value: r.value ?? r.estimatedValue ?? 0, closedAt: dateByOpp.get(r.id) ?? null }));
}

/** Closed-Won ARR by close week, trailing `weeks` weeks (default ~6 months) — the Deals
 *  dashboard's stats panel. A won deal with no logged transition (predates this feature) still
 *  counts toward the total, just can't be placed on the week-by-week line. */
export async function getClosedWonArrTrend(weeks = 25): Promise<ArrTrend> {
  const now = new Date();
  if (!hasDb()) {
    // Demo mode has no statusChangeLogs to derive a real close date from — bucket every demo
    // Closed Won deal under "this week" rather than fabricating a spread-out history.
    const deals = demo.opps.filter((o) => o.stage === "Closed Won").map((o) => ({ value: o.value, closedAt: now }));
    return buildArrTrendPoints(deals, weeks, now);
  }
  const deals = await closedWonDeals(getDb());
  return buildArrTrendPoints(deals, weeks, now);
}

/* ============================ QTD / FYTD Closed ARR (M167) ============================ */
export type ClosedArrSummary = { qtd: number; qtdCount: number; fytd: number; fytdCount: number };

/** Pure — the start of the fiscal quarter and fiscal year containing `now`, given the org's
 *  fiscal-year start month (1-12, Jan = 1). Quarters are FY-anchored (Q1 begins at fyStart), not
 *  calendar-quarter-anchored, so e.g. an April-start FY's Q1 is Apr-Jun regardless of the calendar
 *  quarter. Exported for db:selftest. */
export function fiscalPeriodStarts(now: Date, fyStartMonth: number): { fyStart: Date; qStart: Date } {
  const m = now.getMonth(); // 0-11
  const startM = fyStartMonth - 1; // 0-11
  const fyYear = m < startM ? now.getFullYear() - 1 : now.getFullYear();
  const monthsSinceFyStart = (m - startM + 12) % 12;
  const qIndex = Math.floor(monthsSinceFyStart / 3);
  return {
    fyStart: new Date(fyYear, startM, 1),
    qStart: new Date(fyYear, startM + qIndex * 3, 1),
  };
}

/** Closed-Won ARR quarter-to-date and fiscal-year-to-date, per Sachin/Rakesh's 2026-08-28 review
 *  (item 1 — Closed ARR needs both views, not just the trailing-25-week trend). Same
 *  no-logged-transition caveat as getClosedWonArrTrend: a won deal with no statusChangeLogs row
 *  can't be placed in time, so it counts toward neither bucket rather than being guessed into one. */
export async function getClosedArrSummary(fyStartMonth: number): Promise<ClosedArrSummary> {
  const now = new Date();
  const { fyStart, qStart } = fiscalPeriodStarts(now, fyStartMonth);
  if (!hasDb()) {
    // Demo mode has no real close dates — every demo Closed Won deal is "closed now" (same
    // convention as getClosedWonArrTrend's demo branch), so it counts toward both buckets.
    const deals = demo.opps.filter((o) => o.stage === "Closed Won");
    const total = deals.reduce((s, o) => s + o.value, 0);
    return { qtd: total, qtdCount: deals.length, fytd: total, fytdCount: deals.length };
  }
  const deals = await closedWonDeals(getDb());
  let qtd = 0, qtdCount = 0, fytd = 0, fytdCount = 0;
  for (const d of deals) {
    if (!d.closedAt) continue;
    if (d.closedAt >= fyStart) { fytd += d.value; fytdCount++; }
    if (d.closedAt >= qStart) { qtd += d.value; qtdCount++; }
  }
  return { qtd, qtdCount, fytd, fytdCount };
}

/* ============================ Opportunities ============================ */
function oppsFromDemo(): OppView[] {
  return demo.opps.map((o) => ({
    id: o.id,
    name: o.name,
    accountId: o.company,
    account: demo.coById(o.company).name,
    stage: o.stage,
    stageId: null,
    value: o.value,
    estimated: !!o.estimated,
    docStatus: o.doc,
    docNo: o.docNo,
    opened: o.opened,
    fromOutreach: !!o.fromOutreach,
    primaryName: o.primary ? demo.pById(o.primary).name : null,
    daysInStage: null,
    daysSinceActivity: null,
    customFields: null,
    ownerId: null,
    sourceLabel: null,
    last: "—", // demo dataset has no interactions to derive this from
    createdByName: null,
    expectedCloseDate: null, // demo dataset has no synthetic dates seeded
    lossReason: null,
    nextStep: null,
    nextStepDue: null,
  }));
}

async function primaryNameByOpp(db: ReturnType<typeof getDb>, oppIds: string[]): Promise<Record<string, string>> {
  if (oppIds.length === 0) return {};
  const rows = await db
    .select({
      opportunityId: opportunityContacts.opportunityId,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
    })
    .from(opportunityContacts)
    .leftJoin(contacts, eq(opportunityContacts.contactId, contacts.id))
    .where(inArray(opportunityContacts.opportunityId, oppIds));
  const primaries = await db
    .select({ opportunityId: opportunityContacts.opportunityId, contactId: opportunityContacts.contactId })
    .from(opportunityContacts)
    .where(inArray(opportunityContacts.opportunityId, oppIds));
  const primaryContactId = new Map<string, string>();
  for (const p of primaries) primaryContactId.set(p.opportunityId, p.contactId);
  const out: Record<string, string> = {};
  for (const r of rows) {
    if (!r.opportunityId) continue;
    out[r.opportunityId] = [r.firstName, r.lastName].filter(Boolean).join(" ");
  }
  return out;
}

async function docByOpp(db: ReturnType<typeof getDb>, oppIds: string[]): Promise<Record<string, { status: string; docNo: string | null }>> {
  if (oppIds.length === 0) return {};
  const rows = await db
    .select({
      opportunityId: commercialDocuments.opportunityId,
      status: commercialDocuments.status,
      documentNumber: commercialDocuments.documentNumber,
      createdAt: commercialDocuments.createdAt,
    })
    .from(commercialDocuments)
    .where(inArray(commercialDocuments.opportunityId, oppIds))
    .orderBy(desc(commercialDocuments.createdAt));
  const out: Record<string, { status: string; docNo: string | null }> = {};
  for (const r of rows) if (!out[r.opportunityId]) out[r.opportunityId] = { status: r.status, docNo: r.documentNumber };
  return out;
}

/** Most recent interaction timestamp per opportunity, falling back to updatedAt when it has none —
 *  same definition lib/db/workflow-rules.ts's no_activity trigger uses (scanIdleOpportunities), so
 *  what's shown in the "Last Activity" column always agrees with what a "no activity for N days"
 *  rule judges. Mirrors lib/data/leads.ts's latestActivityByLead. */
async function latestActivityByOpp(db: ReturnType<typeof getDb>, oppIds: string[]): Promise<Record<string, Date>> {
  if (oppIds.length === 0) return {};
  const rows = await db
    .select({ opportunityId: interactions.opportunityId, occurredAt: interactions.occurredAt })
    .from(interactions)
    .where(inArray(interactions.opportunityId, oppIds))
    .orderBy(desc(interactions.occurredAt));
  const out: Record<string, Date> = {};
  for (const r of rows) if (r.opportunityId && !out[r.opportunityId]) out[r.opportunityId] = r.occurredAt;
  return out;
}

async function oppsFromDb(): Promise<OppView[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: opportunities.id,
      name: opportunities.name,
      accountId: opportunities.accountId,
      account: accounts.name,
      stage: opportunityStages.label,
      stageId: opportunities.stageId,
      value: opportunities.value,
      estimatedValue: opportunities.estimatedValue,
      expectedCloseDate: opportunities.expectedCloseDate,
      lossReason: opportunities.lossReason,
      nextStep: opportunities.nextStep,
      nextStepDue: opportunities.nextStepDue,
      leadId: opportunities.leadId,
      createdAt: opportunities.createdAt,
      updatedAt: opportunities.updatedAt,
      customFields: opportunities.customFields,
      // Opportunities have no owner column of their own — inherited from the parent account, same
      // as oppDetailFromDb.
      ownerId: accounts.ownerId,
      sourceLabel: leadSources.label,
      createdBy: opportunities.createdBy,
    })
    .from(opportunities)
    .leftJoin(accounts, eq(opportunities.accountId, accounts.id))
    .leftJoin(opportunityStages, eq(opportunities.stageId, opportunityStages.id))
    .leftJoin(leadSources, eq(opportunities.sourceId, leadSources.id))
    .where(isNull(opportunities.deletedAt))
    .orderBy(desc(opportunities.createdAt))
    .limit(500);

  const ids = rows.map((r) => r.id);
  const [docs, primaries, stageChanges, lastActivity, userNames] = await Promise.all([
    docByOpp(db, ids),
    primaryNameByOpp(db, ids),
    latestStageChangeByOpp(db, ids),
    latestActivityByOpp(db, ids),
    userNameById(db),
  ]);

  return rows.map((r) => {
    const doc = docs[r.id];
    return {
      id: r.id,
      name: r.name,
      accountId: r.accountId,
      account: r.account ?? "—",
      stage: r.stage ?? "Demo Done",
      stageId: r.stageId,
      value: r.value ?? r.estimatedValue ?? 0,
      estimated: r.value == null,
      daysInStage: daysSince(stageChanges[r.id] ?? r.createdAt),
      daysSinceActivity: daysSince(lastActivity[r.id] ?? r.updatedAt),
      docStatus: doc?.status ?? null,
      docNo: doc?.docNo ?? null,
      opened: fmtDate(r.createdAt),
      fromOutreach: r.leadId != null,
      primaryName: primaries[r.id] ?? null,
      customFields: (r.customFields as Record<string, unknown> | null) ?? null,
      ownerId: r.ownerId,
      sourceLabel: r.sourceLabel ?? null,
      last: timeAgo(lastActivity[r.id] ?? r.updatedAt),
      createdByName: (r.createdBy && userNames.get(r.createdBy)) ?? null,
      expectedCloseDate: r.expectedCloseDate,
      lossReason: r.lossReason,
      nextStep: r.nextStep,
      nextStepDue: r.nextStepDue,
    };
  });
}

export async function listOpps(): Promise<OppView[]> {
  return hasDb() ? oppsFromDb() : oppsFromDemo();
}

/* ============================ Forecast ============================ */
// M164 — a stage's forecast category is derived from its own probability (admin-set, per stage,
// Admin -> Pipeline), not a separate per-opportunity field to hand-pick: Salesforce lets a rep
// override this manually, but that's a second workflow to build and maintain for a distinction
// this app doesn't have anywhere else. Thresholds land on the existing ROLE_DEFAULTS gaps
// (lib/db/opportunity-stages.ts) — Negotiation (75) and up is Commit, Technical Validation (45)
// and up is Best Case — so renaming/adding a custom stage never needs a matching code change.
const COMMIT_PROBABILITY = 75;
const BEST_CASE_PROBABILITY = 40;

export type ForecastBucketKey = "overdue" | "this_month" | "next_month" | "later" | "no_date";

export type ForecastBucket = {
  key: ForecastBucketKey;
  label: string;
  opps: OppView[];
  pipeline: number;
  weighted: number;
  commit: number;
  bestCase: number;
};

export type Forecast = {
  buckets: ForecastBucket[];
  closedWonThisMonth: number;
  closedWonCount: number;
};

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function bucketFor(expectedCloseDate: string | null, todayStr: string, thisMonthEndStr: string, nextMonthEndStr: string): ForecastBucketKey {
  if (!expectedCloseDate) return "no_date";
  if (expectedCloseDate < todayStr) return "overdue";
  if (expectedCloseDate <= thisMonthEndStr) return "this_month";
  if (expectedCloseDate <= nextMonthEndStr) return "next_month";
  return "later";
}

/** Open-pipeline forecast, bucketed by expectedCloseDate against today, then broken into
 *  Salesforce-style rollups (Commit / Best Case / Pipeline) by each opportunity's own stage
 *  probability. "Overdue" (past its expected close date, still open) is its own bucket rather
 *  than folded into "this month" — a deal that slipped is a different signal than one on track,
 *  and hiding that distinction would be exactly the kind of dashboard dishonesty this app avoids
 *  elsewhere. */
/** @param ownerIds M170 — restrict to opportunities owned by these users (an owner scope from
 *  lib/auth/team.ts: "mine", or a manager's whole reporting line). `null`/omitted means no
 *  filtering, the pre-hierarchy behaviour and still the default. An opportunity inherits its
 *  owner from the parent account (see oppsFromDb), so an ownerless account's deals drop out of
 *  any narrowed scope — correct: they belong to nobody's line. */
export async function getForecast(ownerIds?: Set<string> | null): Promise<Forecast> {
  const [allOpps, stages] = await Promise.all([listOpps(), listStages()]);
  const opps = ownerIds ? allOpps.filter((o) => o.ownerId != null && ownerIds.has(o.ownerId)) : allOpps;
  const stageMeta = new Map(stages.map((s) => [s.label, s]));

  const now = new Date();
  const todayStr = ymd(now);
  const thisMonthEndStr = ymd(new Date(now.getFullYear(), now.getMonth() + 1, 0));
  const nextMonthEndStr = ymd(new Date(now.getFullYear(), now.getMonth() + 2, 0));

  const open = opps.filter((o) => {
    const role = stageMeta.get(o.stage)?.systemRole;
    return role !== "closed_won" && role !== "closed_lost";
  });

  const bucketDefs: { key: ForecastBucketKey; label: string }[] = [
    { key: "overdue", label: "Overdue" },
    { key: "this_month", label: "This month" },
    { key: "next_month", label: "Next month" },
    { key: "later", label: "Later" },
    { key: "no_date", label: "No close date set" },
  ];
  const buckets: ForecastBucket[] = bucketDefs.map((d) => ({ ...d, opps: [], pipeline: 0, weighted: 0, commit: 0, bestCase: 0 }));
  const bucketByKey = new Map(buckets.map((b) => [b.key, b]));

  for (const o of open) {
    const key = bucketFor(o.expectedCloseDate, todayStr, thisMonthEndStr, nextMonthEndStr);
    const bucket = bucketByKey.get(key)!;
    const probability = (stageMeta.get(o.stage)?.probability ?? 0) / 100;
    bucket.opps.push(o);
    bucket.pipeline += o.value;
    bucket.weighted += o.value * probability;
    if (probability * 100 >= BEST_CASE_PROBABILITY) bucket.bestCase += o.value;
    if (probability * 100 >= COMMIT_PROBABILITY) bucket.commit += o.value;
  }

  let closedWonThisMonth = 0;
  let closedWonCount = 0;
  const wonThisMonth = opps.filter((o) => stageMeta.get(o.stage)?.systemRole === "closed_won");
  if (hasDb() && wonThisMonth.length > 0) {
    const db = getDb();
    const closedAt = await closedAtByOppId(db, wonThisMonth.map((o) => o.id));
    const monthStartStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
    for (const o of wonThisMonth) {
      const at = closedAt.get(o.id);
      if (!at) continue;
      const closedStr = ymd(at);
      if (closedStr >= monthStartStr && closedStr <= thisMonthEndStr) {
        closedWonThisMonth += o.value;
        closedWonCount++;
      }
    }
  }

  return { buckets, closedWonThisMonth, closedWonCount };
}

/* ============================ Reports ============================ */
const NO_SOURCE = "No source";

export type SourcePerformance = {
  source: string;
  leadCount: number;
  oppCount: number;
  wonCount: number;
  wonValue: number;
  lostCount: number;
  openCount: number;
  openValue: number;
  weightedValue: number;
  /** null until at least one deal from this source has closed either way. */
  winRate: number | null;
  /** Every opportunity attributed to this source, biggest first — the Reports page's expandable
   *  source rows list them. */
  opps: SourceOpp[];
};

export type SourceOpp = { id: string; name: string; account: string; stage: string; value: number };

/** Per-source funnel: leads generated, opportunities opened, won/lost/open value — everything
 *  needed to see which channel actually produces revenue, not just volume. Opportunity numbers
 *  reuse listOpps()/listStages() (same join-in-JS pattern getForecast() uses) rather than a
 *  second DB round trip; only the lead count needs its own query, since listOpps() has no lead
 *  data. Always empty/zeroed in demo mode — the demo dataset has no source data to report on,
 *  same tradeoff getForecast() makes for expectedCloseDate. */
export async function getSourcePerformance(): Promise<SourcePerformance[]> {
  const [opps, stages] = await Promise.all([listOpps(), listStages()]);
  const stageMeta = new Map(stages.map((s) => [s.label, s]));

  const leadCountBySource = new Map<string, number>();
  if (hasDb()) {
    const db = getDb();
    const rows = await db
      .select({ sourceLabel: leadSources.label })
      .from(leads)
      .leftJoin(leadSources, eq(leads.sourceId, leadSources.id))
      .where(isNull(leads.deletedAt));
    for (const r of rows) {
      const key = r.sourceLabel ?? NO_SOURCE;
      leadCountBySource.set(key, (leadCountBySource.get(key) ?? 0) + 1);
    }
  }

  const bySource = new Map<string, SourcePerformance>();
  function bucket(label: string): SourcePerformance {
    let b = bySource.get(label);
    if (!b) {
      b = { source: label, leadCount: leadCountBySource.get(label) ?? 0, oppCount: 0, wonCount: 0, wonValue: 0, lostCount: 0, openCount: 0, openValue: 0, weightedValue: 0, winRate: null, opps: [] };
      bySource.set(label, b);
    }
    return b;
  }
  // Seed every source that has at least a lead, even with zero opportunities yet — a source that
  // generates leads but never converts is exactly the signal this report exists to surface.
  for (const label of leadCountBySource.keys()) bucket(label);

  for (const o of opps) {
    const b = bucket(o.sourceLabel ?? NO_SOURCE);
    const meta = stageMeta.get(o.stage);
    b.oppCount++;
    b.opps.push({ id: o.id, name: o.name, account: o.account, stage: o.stage, value: o.value });
    if (meta?.systemRole === "closed_won") {
      b.wonCount++;
      b.wonValue += o.value;
    } else if (meta?.systemRole === "closed_lost") {
      b.lostCount++;
    } else {
      b.openCount++;
      b.openValue += o.value;
      b.weightedValue += o.value * ((meta?.probability ?? 0) / 100);
    }
  }

  for (const b of bySource.values()) {
    b.opps.sort((x, y) => y.value - x.value);
    const closed = b.wonCount + b.lostCount;
    b.winRate = closed > 0 ? b.wonCount / closed : null;
  }

  return [...bySource.values()].sort((a, b) => {
    if (a.source === NO_SOURCE) return 1;
    if (b.source === NO_SOURCE) return -1;
    return b.wonValue - a.wonValue || b.oppCount - a.oppCount;
  });
}

export type LossReasonBreakdown = { reason: string; count: number; value: number };
export type WinLossReport = {
  wonCount: number;
  wonValue: number;
  lostCount: number;
  lostValue: number;
  winRate: number | null;
  byReason: LossReasonBreakdown[];
};

/** Closed Won vs Closed Lost across every opportunity ever closed (no time window — a rolling
 *  "since forever" view; add a period filter later if a specific window turns out to matter more
 *  than the all-time number). Loss reasons group by opportunities.lossReason, with an honest
 *  "Not specified" bucket for every Closed Lost deal nobody filled that in for — a real gap to
 *  close, not something to hide by omitting it. */
export async function getWinLossReport(): Promise<WinLossReport> {
  const [opps, stages] = await Promise.all([listOpps(), listStages()]);
  const stageMeta = new Map(stages.map((s) => [s.label, s]));

  let wonCount = 0;
  let wonValue = 0;
  let lostCount = 0;
  let lostValue = 0;
  const reasonMap = new Map<string, LossReasonBreakdown>();

  for (const o of opps) {
    const role = stageMeta.get(o.stage)?.systemRole;
    if (role === "closed_won") {
      wonCount++;
      wonValue += o.value;
    } else if (role === "closed_lost") {
      lostCount++;
      lostValue += o.value;
      const reason = o.lossReason ?? "Not specified";
      const r = reasonMap.get(reason) ?? { reason, count: 0, value: 0 };
      r.count++;
      r.value += o.value;
      reasonMap.set(reason, r);
    }
  }

  const closed = wonCount + lostCount;
  return {
    wonCount,
    wonValue,
    lostCount,
    lostValue,
    winRate: closed > 0 ? wonCount / closed : null,
    byReason: [...reasonMap.values()].sort((a, b) => b.count - a.count),
  };
}

/* ============================ Opportunity detail ============================ */
function oppDetailFromDemo(id: string): OppDetail | null {
  const o = demo.opps.find((x) => x.id === id);
  if (!o) return null;
  const base = oppsFromDemo().find((x) => x.id === id)!;
  const msa = demo.msas.find((m) => m.opp === id);
  return {
    ...base,
    contacts: o.contacts.map((cid) => {
      const p = demo.pById(cid);
      return { id: cid, name: p.name, role: p.role, isPrimary: cid === o.primary };
    }),
    msa: msa ? { docNo: msa.docNo, status: msa.status } : null,
    timeline: demo.interactions
      .filter((i) => i.opp === id)
      .map((i) => demoTimelineItem(i, demo.pById(i.contact).name)),
    customFields: null,
    estimatedValueRaw: o.estimated ? o.value : null,
    createdAt: null, createdByName: null, systemCreated: false,
    ownerId: null,
    ownerName: null,
    meddpiccMetrics: null,
    meddpiccEconomicBuyerContactId: null,
    meddpiccEconomicBuyerName: null,
    meddpiccDecisionCriteria: null,
    meddpiccDecisionProcess: null,
    meddpiccPaperProcess: null,
    meddpiccIdentifyPain: null,
    meddpiccChampionContactId: null,
    meddpiccChampionName: null,
    meddpiccCompetition: null,
    accountContacts: [],
  };
}

async function oppDetailFromDb(id: string): Promise<OppDetail | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: opportunities.id,
      name: opportunities.name,
      accountId: opportunities.accountId,
      account: accounts.name,
      stage: opportunityStages.label,
      stageId: opportunities.stageId,
      value: opportunities.value,
      estimatedValue: opportunities.estimatedValue,
      expectedCloseDate: opportunities.expectedCloseDate,
      lossReason: opportunities.lossReason,
      nextStep: opportunities.nextStep,
      nextStepDue: opportunities.nextStepDue,
      leadId: opportunities.leadId,
      createdAt: opportunities.createdAt,
      createdBy: opportunities.createdBy,
      updatedAt: opportunities.updatedAt,
      customFields: opportunities.customFields,
      // Opportunities have no owner column of their own — inherited from the parent account.
      ownerId: accounts.ownerId,
      ownerName: users.name,
      sourceLabel: leadSources.label,
      meddpiccMetrics: opportunities.meddpiccMetrics,
      meddpiccEconomicBuyerContactId: opportunities.meddpiccEconomicBuyerContactId,
      meddpiccDecisionCriteria: opportunities.meddpiccDecisionCriteria,
      meddpiccDecisionProcess: opportunities.meddpiccDecisionProcess,
      meddpiccPaperProcess: opportunities.meddpiccPaperProcess,
      meddpiccIdentifyPain: opportunities.meddpiccIdentifyPain,
      meddpiccChampionContactId: opportunities.meddpiccChampionContactId,
      meddpiccCompetition: opportunities.meddpiccCompetition,
    })
    .from(opportunities)
    .leftJoin(accounts, eq(opportunities.accountId, accounts.id))
    .leftJoin(opportunityStages, eq(opportunities.stageId, opportunityStages.id))
    .leftJoin(users, eq(accounts.ownerId, users.id))
    .leftJoin(leadSources, eq(opportunities.sourceId, leadSources.id))
    .where(and(eq(opportunities.id, id), isNull(opportunities.deletedAt)))
    .limit(1);
  if (!row) return null;

  const [docs, primaries, stageChanges, userNames, accountContactRows, lastActivity] = await Promise.all([
    docByOpp(db, [id]),
    primaryNameByOpp(db, [id]),
    latestStageChangeByOpp(db, [id]),
    userNameById(db),
    // Candidate pool for MEDDPICC's Economic Buyer / Champion — every contact on the account, not
    // just this opportunity's Stakeholders (opportunityContacts), since either role might not have
    // been added as a stakeholder yet.
    row.accountId
      ? db.select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName }).from(contacts).where(and(eq(contacts.accountId, row.accountId), isNull(contacts.deletedAt)))
      : Promise.resolve([]),
    latestActivityByOpp(db, [id]),
  ]);
  const doc = docs[id];
  const accountContacts = accountContactRows.map((c) => ({ id: c.id, name: [c.firstName, c.lastName].filter(Boolean).join(" ") }));
  const accountContactNameById = new Map(accountContacts.map((c) => [c.id, c.name]));

  const contactRows = await db
    .select({
      id: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      customFields: contacts.customFields,
      isPrimary: opportunityContacts.isPrimary,
    })
    .from(opportunityContacts)
    .leftJoin(contacts, eq(opportunityContacts.contactId, contacts.id))
    .where(eq(opportunityContacts.opportunityId, id));

  const contactIds = contactRows.map((c) => c.id).filter(Boolean) as string[];
  const nameById = new Map(contactRows.map((c) => [c.id, [c.firstName, c.lastName].filter(Boolean).join(" ")]));

  // Timeline = this opp's contacts' activity, minus any activity logged specifically against a
  // *different* opportunity (so a contact shared across deals doesn't leak sibling-opp activity).
  // Interactions with no opportunityId (lemlist/dialer syncs, contact/account-level logging) are
  // opp-agnostic and still show up here.
  const tl = contactIds.length
    ? await db
        .select()
        .from(interactions)
        .where(
          and(
            inArray(interactions.contactId, contactIds),
            or(isNull(interactions.opportunityId), eq(interactions.opportunityId, id))
          )
        )
        .orderBy(desc(interactions.occurredAt))
        .limit(50)
    : [];

  const [msaRow] = await db.select().from(msas).where(eq(msas.opportunityId, id)).limit(1);

  return {
    id: row.id,
    name: row.name,
    accountId: row.accountId,
    account: row.account ?? "—",
    stage: row.stage ?? "Demo Done",
    stageId: row.stageId,
    value: row.value ?? row.estimatedValue ?? 0,
    estimated: row.value == null,
    daysInStage: daysSince(stageChanges[id] ?? row.createdAt),
    daysSinceActivity: daysSince(lastActivity[id] ?? row.updatedAt),
    docStatus: doc?.status ?? null,
    docNo: doc?.docNo ?? null,
    opened: fmtDate(row.createdAt),
    fromOutreach: row.leadId != null,
    primaryName: primaries[id] ?? null,
    last: timeAgo(lastActivity[id] ?? row.updatedAt),
    contacts: contactRows.map((c) => ({
      id: c.id!,
      name: [c.firstName, c.lastName].filter(Boolean).join(" "),
      role: (c.customFields as { job_title?: string } | null)?.job_title ?? "—",
      isPrimary: !!c.isPrimary,
    })),
    msa: msaRow ? { docNo: msaRow.documentNumber ?? "—", status: msaRow.status } : null,
    timeline: tl.map((i) => mapInteractionToTimelineItem(i, (i.contactId && nameById.get(i.contactId)) || "")),
    customFields: (row.customFields as Record<string, unknown> | null) ?? null,
    estimatedValueRaw: row.estimatedValue,
    expectedCloseDate: row.expectedCloseDate,
    lossReason: row.lossReason,
    nextStep: row.nextStep,
    nextStepDue: row.nextStepDue,
    createdAt: row.createdAt,
    createdByName: (row.createdBy && userNames.get(row.createdBy)) ?? null,
    systemCreated: row.createdBy === null,
    ownerId: row.ownerId,
    ownerName: row.ownerName,
    sourceLabel: row.sourceLabel ?? null,
    meddpiccMetrics: row.meddpiccMetrics,
    meddpiccEconomicBuyerContactId: row.meddpiccEconomicBuyerContactId,
    meddpiccEconomicBuyerName: (row.meddpiccEconomicBuyerContactId && accountContactNameById.get(row.meddpiccEconomicBuyerContactId)) ?? null,
    meddpiccDecisionCriteria: row.meddpiccDecisionCriteria,
    meddpiccDecisionProcess: row.meddpiccDecisionProcess,
    meddpiccPaperProcess: row.meddpiccPaperProcess,
    meddpiccIdentifyPain: row.meddpiccIdentifyPain,
    meddpiccChampionContactId: row.meddpiccChampionContactId,
    meddpiccChampionName: (row.meddpiccChampionContactId && accountContactNameById.get(row.meddpiccChampionContactId)) ?? null,
    meddpiccCompetition: row.meddpiccCompetition,
    accountContacts,
  };
}

export async function getOppDetail(id: string): Promise<OppDetail | null> {
  return hasDb() ? oppDetailFromDb(id) : oppDetailFromDemo(id);
}

/* ============================ Accounts ============================ */
/** Same shape as latestActivityByOpp, keyed by account instead. */
async function latestActivityByAccount(db: ReturnType<typeof getDb>, accountIds: string[]): Promise<Record<string, Date>> {
  if (accountIds.length === 0) return {};
  const rows = await db
    .select({ accountId: interactions.accountId, occurredAt: interactions.occurredAt })
    .from(interactions)
    .where(inArray(interactions.accountId, accountIds))
    .orderBy(desc(interactions.occurredAt));
  const out: Record<string, Date> = {};
  for (const r of rows) if (r.accountId && !out[r.accountId]) out[r.accountId] = r.occurredAt;
  return out;
}

export async function listAccounts(): Promise<AccountView[]> {
  if (!hasDb()) {
    return demo.companies.map((c) => {
      const open = demo.opps.filter((o) => o.company === c.id && isOpen(o.stage));
      return {
        id: c.id, name: c.name, sector: c.sector, hq: c.hq, status: c.status, score: c.score,
        people: demo.contacts.filter((p) => p.company === c.id).length,
        openOpps: open.length,
        openValue: open.reduce((s, o) => s + o.value, 0),
        ownerId: null, ownerName: null,
        customFields: null,
        last: "—", // demo dataset has no interactions to derive this from
        createdByName: null,
      };
    });
  }
  const db = getDb();
  const [accs, allContacts, opps] = await Promise.all([
    db.select({
      id: accounts.id, name: accounts.name, customFields: accounts.customFields,
      lifecycleStatus: accounts.lifecycleStatus,
      ownerId: accounts.ownerId, ownerName: users.name,
      createdBy: accounts.createdBy, updatedAt: accounts.updatedAt,
    }).from(accounts).leftJoin(users, eq(accounts.ownerId, users.id)).where(isNull(accounts.deletedAt)).limit(500),
    db.select({ accountId: contacts.accountId }).from(contacts),
    db.select({ accountId: opportunities.accountId, value: opportunities.value, estimatedValue: opportunities.estimatedValue, stage: opportunityStages.label })
      .from(opportunities).leftJoin(opportunityStages, eq(opportunities.stageId, opportunityStages.id)),
  ]);
  const ids = accs.map((a) => a.id);
  const [lastActivity, userNames] = await Promise.all([latestActivityByAccount(db, ids), userNameById(db)]);
  return accs.map((a) => {
    const open = opps.filter((o) => o.accountId === a.id && isOpen(o.stage ?? ""));
    const cf = (a.customFields as { sector?: string; hq?: string; fit_score?: number } | null) ?? {};
    return {
      id: a.id, name: a.name, sector: cf.sector ?? "—", hq: cf.hq ?? "—",
      status: a.lifecycleStatus, score: cf.fit_score ?? 0,
      people: allContacts.filter((c) => c.accountId === a.id).length,
      openOpps: open.length,
      openValue: open.reduce((s, o) => s + (o.value ?? o.estimatedValue ?? 0), 0),
      ownerId: a.ownerId ?? null, ownerName: a.ownerName ?? null,
      customFields: (a.customFields as Record<string, unknown> | null) ?? null,
      last: timeAgo(lastActivity[a.id] ?? a.updatedAt),
      createdByName: (a.createdBy && userNames.get(a.createdBy)) ?? null,
    };
  });
}

/* ============================ Account detail ============================ */
function accountDetailFromDemo(id: string): AccountDetail | null {
  const c = demo.companies.find((x) => x.id === id);
  if (!c) return null;
  const people = demo.contacts.filter((p) => p.company === id);
  const opps = demo.opps.filter((o) => o.company === id);
  return {
    id: c.id, name: c.name, sector: c.sector, hq: c.hq, status: c.status, score: c.score,
    people: people.length,
    openOpps: opps.filter((o) => isOpen(o.stage)).length,
    openValue: opps.filter((o) => isOpen(o.stage)).reduce((s, o) => s + o.value, 0),
    ownerId: null, ownerName: null,
    domain: null,
    customFields: null,
    last: "—", // demo dataset has no interactions to derive this from
    createdAt: null, createdByName: null, systemCreated: false,
    contacts: people.map((p) => ({ id: p.id, name: p.name, role: p.role })),
    opportunities: opps.map((o) => ({ id: o.id, name: o.name, stage: o.stage, value: o.value })),
    timeline: demo.interactions
      .filter((i) => people.some((p) => p.id === i.contact))
      .map((i) => demoTimelineItem(i, demo.pById(i.contact).name)),
  };
}

async function accountDetailFromDb(id: string): Promise<AccountDetail | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: accounts.id, name: accounts.name, domain: accounts.domain,
      lifecycleStatus: accounts.lifecycleStatus, customFields: accounts.customFields,
      ownerId: accounts.ownerId, ownerName: users.name, createdAt: accounts.createdAt,
      createdBy: accounts.createdBy, updatedAt: accounts.updatedAt,
    })
    .from(accounts)
    .leftJoin(users, eq(accounts.ownerId, users.id))
    .where(and(eq(accounts.id, id), isNull(accounts.deletedAt)))
    .limit(1);
  if (!row) return null;

  const [contactRows, oppRows, userNames] = await Promise.all([
    db.select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName, customFields: contacts.customFields })
      .from(contacts).where(and(eq(contacts.accountId, id), isNull(contacts.deletedAt))),
    db.select({ id: opportunities.id, name: opportunities.name, stage: opportunityStages.label, value: opportunities.value, estimatedValue: opportunities.estimatedValue })
      .from(opportunities).leftJoin(opportunityStages, eq(opportunities.stageId, opportunityStages.id)).where(and(eq(opportunities.accountId, id), isNull(opportunities.deletedAt))),
    userNameById(db),
  ]);

  const tl = await db
    .select()
    .from(interactions)
    .where(eq(interactions.accountId, id))
    .orderBy(desc(interactions.occurredAt))
    .limit(50);
  const contactNameById = new Map(contactRows.map((c) => [c.id, [c.firstName, c.lastName].filter(Boolean).join(" ")]));

  const cf = (row.customFields as { sector?: string; hq?: string; fit_score?: number } | null) ?? {};
  const openOpps = oppRows.filter((o) => isOpen(o.stage ?? ""));

  return {
    id: row.id, name: row.name, sector: cf.sector ?? "—", hq: cf.hq ?? "—",
    status: row.lifecycleStatus, score: cf.fit_score ?? 0,
    people: contactRows.length,
    openOpps: openOpps.length,
    openValue: openOpps.reduce((s, o) => s + (o.value ?? o.estimatedValue ?? 0), 0),
    ownerId: row.ownerId ?? null, ownerName: row.ownerName ?? null,
    domain: row.domain,
    customFields: (row.customFields as Record<string, unknown> | null) ?? null,
    last: timeAgo(tl[0]?.occurredAt ?? row.updatedAt),
    createdAt: row.createdAt,
    createdByName: (row.createdBy && userNames.get(row.createdBy)) ?? null,
    systemCreated: row.createdBy === null,
    contacts: contactRows.map((c) => ({
      id: c.id, name: [c.firstName, c.lastName].filter(Boolean).join(" "),
      role: (c.customFields as { job_title?: string } | null)?.job_title ?? "—",
    })),
    opportunities: oppRows.map((o) => ({ id: o.id, name: o.name, stage: o.stage ?? "Demo Done", value: o.value ?? o.estimatedValue ?? 0 })),
    timeline: tl.map((i) => mapInteractionToTimelineItem(i, (i.contactId && contactNameById.get(i.contactId)) || "")),
  };
}

export async function getAccountDetail(id: string): Promise<AccountDetail | null> {
  return hasDb() ? accountDetailFromDb(id) : accountDetailFromDemo(id);
}

/* ============================ Contacts ============================ */
/** Same shape as latestActivityByOpp, keyed by contact instead. */
async function latestActivityByContact(db: ReturnType<typeof getDb>, contactIds: string[]): Promise<Record<string, Date>> {
  if (contactIds.length === 0) return {};
  const rows = await db
    .select({ contactId: interactions.contactId, occurredAt: interactions.occurredAt })
    .from(interactions)
    .where(inArray(interactions.contactId, contactIds))
    .orderBy(desc(interactions.occurredAt));
  const out: Record<string, Date> = {};
  for (const r of rows) if (r.contactId && !out[r.contactId]) out[r.contactId] = r.occurredAt;
  return out;
}

/** Contacts that can parent an opportunity: they already belong to an account. */
export async function listContactsWithAccounts(): Promise<{ id: string; name: string }[]> {
  if (!hasDb()) return demo.contacts.map((p) => ({ id: p.id, name: p.name }));
  const rows = await getDb()
    .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName })
    .from(contacts)
    .where(and(isNull(contacts.deletedAt), isNotNull(contacts.accountId)))
    .orderBy(contacts.firstName)
    .limit(500);
  return rows.map((r) => ({ id: r.id, name: [r.firstName, r.lastName].filter(Boolean).join(" ") || "Unnamed contact" }));
}

export async function listDealContacts(): Promise<ContactRowView[]> {
  if (!hasDb()) {
    return demo.contacts.map((p) => ({
      id: p.id, name: p.name, role: p.role, account: demo.coById(p.company).name,
      oppCount: demo.opps.filter((o) => o.contacts.includes(p.id)).length, last: p.last,
      customFields: null,
      ownerId: null,
      createdByName: null,
    }));
  }
  const db = getDb();
  const [rows, oc] = await Promise.all([
    db.select({
      id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName,
      customFields: contacts.customFields, account: accounts.name, updatedAt: contacts.updatedAt,
      ownerId: contacts.ownerId, createdBy: contacts.createdBy,
    }).from(contacts).leftJoin(accounts, eq(contacts.accountId, accounts.id)).where(isNull(contacts.deletedAt)).limit(500),
    db.select({ contactId: opportunityContacts.contactId }).from(opportunityContacts),
  ]);
  const ids = rows.map((r) => r.id);
  const [lastActivity, userNames] = await Promise.all([latestActivityByContact(db, ids), userNameById(db)]);
  return rows.map((r) => ({
    id: r.id,
    name: [r.firstName, r.lastName].filter(Boolean).join(" "),
    role: (r.customFields as { job_title?: string } | null)?.job_title ?? "—",
    account: r.account ?? "—",
    oppCount: oc.filter((x) => x.contactId === r.id).length,
    last: timeAgo(lastActivity[r.id] ?? r.updatedAt),
    customFields: (r.customFields as Record<string, unknown> | null) ?? null,
    ownerId: r.ownerId,
    createdByName: (r.createdBy && userNames.get(r.createdBy)) ?? null,
  }));
}

/* ============================ Contact detail ============================ */
function contactDetailFromDemo(id: string): ContactDetail | null {
  const p = demo.pById(id);
  if (!p) return null;
  const oppsForContact = demo.opps.filter((o) => o.contacts.includes(id));
  return {
    id: p.id, name: p.name, role: p.role, account: demo.coById(p.company).name, last: p.last,
    oppCount: oppsForContact.length,
    firstName: p.name.split(" ")[0] ?? p.name,
    lastName: p.name.split(" ").slice(1).join(" ") || null,
    email: p.email,
    accountId: p.company,
    accountSector: demo.coById(p.company)?.sector ?? null,
    ownerId: null, ownerName: null,
    createdAt: null, createdByName: null, systemCreated: false,
    customFields: null,
    opportunities: oppsForContact.map((o) => ({ id: o.id, name: o.name, stage: o.stage, value: o.value, isPrimary: o.primary === id })),
    timeline: demo.interactions
      .filter((i) => i.contact === id)
      .map((i) => demoTimelineItem(i, p.name)),
    phone: null,
    callSentimentHistory: [], // demo dataset has no call-interaction history
    messageThread: [], // demo dataset has no SMS history
  };
}

async function contactDetailFromDb(id: string): Promise<ContactDetail | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName, email: contacts.email,
      accountId: contacts.accountId, account: accounts.name, accountCustomFields: accounts.customFields,
      customFields: contacts.customFields,
      ownerId: contacts.ownerId, ownerName: users.name, createdAt: contacts.createdAt, updatedAt: contacts.updatedAt,
      createdBy: contacts.createdBy,
    })
    .from(contacts)
    .leftJoin(accounts, eq(contacts.accountId, accounts.id))
    .leftJoin(users, eq(contacts.ownerId, users.id))
    .where(and(eq(contacts.id, id), isNull(contacts.deletedAt)))
    .limit(1);
  if (!row) return null;

  const [oppLinks, tl, userNames] = await Promise.all([
    db
      .select({
        id: opportunities.id, name: opportunities.name, stage: opportunityStages.label,
        value: opportunities.value, estimatedValue: opportunities.estimatedValue, isPrimary: opportunityContacts.isPrimary,
      })
      .from(opportunityContacts)
      .leftJoin(opportunities, eq(opportunityContacts.opportunityId, opportunities.id))
      .leftJoin(opportunityStages, eq(opportunities.stageId, opportunityStages.id))
      .where(and(eq(opportunityContacts.contactId, id), isNull(opportunities.deletedAt))),
    db
      .select()
      .from(interactions)
      .where(eq(interactions.contactId, id))
      .orderBy(desc(interactions.occurredAt))
      .limit(50),
    userNameById(db),
  ]);

  const name = [row.firstName, row.lastName].filter(Boolean).join(" ");
  const cf = (row.customFields as { mobile?: string; phone?: string } | null) ?? {};
  return {
    id: row.id, name, role: (row.customFields as { job_title?: string } | null)?.job_title ?? "—",
    account: row.account ?? "—", oppCount: oppLinks.length,
    last: row.updatedAt ? fmtDate(row.updatedAt) : "—",
    firstName: row.firstName, lastName: row.lastName, email: row.email, accountId: row.accountId,
    accountSector: (row.accountCustomFields as { sector?: string } | null)?.sector ?? null,
    ownerId: row.ownerId ?? null, ownerName: row.ownerName ?? null,
    createdAt: row.createdAt,
    createdByName: (row.createdBy && userNames.get(row.createdBy)) ?? null,
    systemCreated: row.createdBy === null,
    customFields: (row.customFields as Record<string, unknown> | null) ?? null,
    opportunities: oppLinks
      .filter((o): o is typeof o & { id: string; name: string } => o.id != null && o.name != null)
      .map((o) => ({ id: o.id, name: o.name, stage: o.stage ?? "Demo Done", value: o.value ?? o.estimatedValue ?? 0, isPrimary: !!o.isPrimary })),
    timeline: tl.map((i) => mapInteractionToTimelineItem(i, name)),
    phone: cf.mobile ?? cf.phone ?? null,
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
  };
}

export async function getContactDetail(id: string): Promise<ContactDetail | null> {
  return hasDb() ? contactDetailFromDb(id) : contactDetailFromDemo(id);
}

/* ============================ Documents ============================ */
export async function listDocuments(): Promise<DocView[]> {
  if (!hasDb()) {
    return demo.documents.map((d) => ({
      id: d.docNo, oppId: d.opp, oppName: demo.oById(d.opp).name, account: demo.coById(d.company).name,
      status: d.status, docNo: d.docNo, value: d.value, currency: "USD", opened: d.opened,
    }));
  }
  const db = getDb();
  const rows = await db
    .select({
      id: commercialDocuments.id, oppId: commercialDocuments.opportunityId,
      oppName: opportunities.name,
      account: accounts.name,
      status: commercialDocuments.status,
      docNo: commercialDocuments.documentNumber,
      subtotal: commercialDocuments.subtotal,
      currency: commercialDocuments.currency,
      issuedAt: commercialDocuments.issuedAt,
      createdAt: commercialDocuments.createdAt,
    })
    .from(commercialDocuments)
    .leftJoin(opportunities, eq(commercialDocuments.opportunityId, opportunities.id))
    .leftJoin(accounts, eq(opportunities.accountId, accounts.id))
    .orderBy(desc(commercialDocuments.createdAt))
    .limit(500);
  return rows.map((r) => ({
    id: r.id, oppId: r.oppId, oppName: r.oppName ?? "—", account: r.account ?? "—",
    status: r.status, docNo: r.docNo ?? "—", value: r.subtotal ?? 0, currency: r.currency, opened: fmtDate(r.issuedAt ?? r.createdAt),
  }));
}

/* ============================ Products ============================ */
export async function listProducts(): Promise<ProductView[]> {
  if (!hasDb()) return demo.products.map((product) => ({ ...product, currency: "USD" }));
  const db = getDb();
  const rows = await db.select().from(products).orderBy(desc(products.createdAt)).limit(500);
  return rows.map((p) => ({
    id: p.id, sku: p.sku, name: p.name, line: p.productLine ?? "—",
    unit: p.unit ?? "—", freq: p.billingFrequency ?? "—", price: p.listPrice, currency: p.currency, active: p.active,
  }));
}

/* ============================ MSAs ============================ */
function daysUntil(d: string | Date | null): number | null {
  if (!d) return null;
  return Math.floor((new Date(d).getTime() - Date.now()) / 86_400_000);
}

export async function listMsas(): Promise<MsaView[]> {
  if (!hasDb()) {
    return demo.msas.map((m) => ({
      id: m.id, docNo: m.docNo, account: demo.coById(m.company).name, oppId: m.opp,
      oppName: demo.oById(m.opp).name, status: m.status, term: m.term, value: m.value, currency: "USD",
      effective: m.effective, expiry: m.expiry, autoRenew: m.autoRenew, daysToExpiry: null,
    }));
  }
  const db = getDb();
  const rows = await db
    .select({
      id: msas.id, docNo: msas.documentNumber, account: accounts.name,
      oppId: msas.opportunityId, oppName: opportunities.name, status: msas.status,
      term: msas.termMonths, value: msas.contractValue, currency: msas.currency, effective: msas.effectiveDate,
      expiry: msas.expiryDate, autoRenew: msas.autoRenew,
    })
    .from(msas)
    .leftJoin(accounts, eq(msas.accountId, accounts.id))
    .leftJoin(opportunities, eq(msas.opportunityId, opportunities.id))
    .orderBy(desc(msas.createdAt))
    .limit(500);
  return rows.map((m) => ({
    id: m.id, docNo: m.docNo ?? "—", account: m.account ?? "—", oppId: m.oppId,
    oppName: m.oppName ?? "—", status: m.status, term: m.term ?? 0, value: m.value ?? 0, currency: m.currency,
    effective: fmtDate(m.effective), expiry: fmtDate(m.expiry), autoRenew: m.autoRenew,
    daysToExpiry: daysUntil(m.expiry),
  }));
}

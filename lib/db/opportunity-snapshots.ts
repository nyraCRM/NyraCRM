/* Forecast history (M171) — daily opportunity snapshots, and the pipeline waterfall built from
 * any two of them.
 *
 * The opportunities table only ever holds a deal's CURRENT value, stage and close date, so the
 * moment a rep pushes a close date out a month, the fact that it ever sat in this month is gone.
 * captureSnapshots takes one copy per opportunity per day; getPipelineWaterfall diffs two of
 * those days into the movement categories a forecast call actually asks about — what came in,
 * what was won, what slipped.
 *
 * See opportunitySnapshots in ./schema.ts for why stageRole/probability are copied rather than
 * joined, and why closed deals are snapshotted alongside open ones.
 */
import { eq, inArray, isNull, desc, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { opportunities, opportunitySnapshots, opportunityStages, accounts } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

/** `YYYY-MM-DD` in local time — matches the `date` column and lib/data/deals.ts's own ymd(). */
export function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const CLOSED_ROLES = new Set(["closed_won", "closed_lost"]);
const isOpen = (stageRole: string | null) => !CLOSED_ROLES.has(stageRole ?? "");

/* ============================ Capture ============================ */

export type CaptureResult = { date: string; captured: number };

/** Copy every live opportunity into the snapshot table for `date` (default: today).
 *  Idempotent — re-running the same day overwrites that day's rows rather than duplicating, so a
 *  cron retry or a manual catch-up run is safe. Soft-deleted opportunities are skipped: they
 *  simply stop appearing, which getPipelineWaterfall reports as `removed`. */
export async function captureSnapshots(db: AnyPgDb, date?: string): Promise<CaptureResult> {
  const snapshotDate = date ?? ymd(new Date());

  const rows = await db
    .select({
      opportunityId: opportunities.id,
      stageId: opportunities.stageId,
      stageRole: opportunityStages.systemRole,
      probability: opportunityStages.probability,
      value: opportunities.value,
      estimatedValue: opportunities.estimatedValue,
      expectedCloseDate: opportunities.expectedCloseDate,
      // Opportunities have no owner column — inherited from the parent account, same as
      // lib/data/deals.ts's oppsFromDb and getForecast's owner scoping.
      ownerId: accounts.ownerId,
    })
    .from(opportunities)
    .leftJoin(accounts, eq(opportunities.accountId, accounts.id))
    .leftJoin(opportunityStages, eq(opportunities.stageId, opportunityStages.id))
    .where(isNull(opportunities.deletedAt));

  if (rows.length === 0) return { date: snapshotDate, captured: 0 };

  await db
    .insert(opportunitySnapshots)
    .values(
      rows.map((r) => ({
        opportunityId: r.opportunityId,
        snapshotDate,
        stageId: r.stageId,
        stageRole: r.stageRole,
        probability: r.probability,
        // Same value-or-estimate fallback every other read of an opportunity uses, resolved at
        // capture time so the history doesn't depend on that rule never changing.
        value: r.value ?? r.estimatedValue ?? 0,
        expectedCloseDate: r.expectedCloseDate,
        ownerId: r.ownerId,
      }))
    )
    .onConflictDoUpdate({
      target: [opportunitySnapshots.opportunityId, opportunitySnapshots.snapshotDate],
      set: {
        stageId: sql`excluded.stage_id`,
        stageRole: sql`excluded.stage_role`,
        probability: sql`excluded.probability`,
        value: sql`excluded.value`,
        expectedCloseDate: sql`excluded.expected_close_date`,
        ownerId: sql`excluded.owner_id`,
        capturedAt: sql`now()`,
      },
    });

  return { date: snapshotDate, captured: rows.length };
}

/* ============================ Read ============================ */

/** Snapshot dates that actually exist, newest first — the comparison-date picker's options. */
export async function listSnapshotDates(db: AnyPgDb, limit = 60): Promise<string[]> {
  const rows = await db
    .selectDistinct({ snapshotDate: opportunitySnapshots.snapshotDate })
    .from(opportunitySnapshots)
    .orderBy(desc(opportunitySnapshots.snapshotDate))
    .limit(limit);
  return rows.map((r) => r.snapshotDate);
}

export type SnapshotRow = typeof opportunitySnapshots.$inferSelect;

async function snapshotsOn(db: AnyPgDb, date: string, ownerIds: Set<string> | null): Promise<Map<string, SnapshotRow>> {
  const rows: SnapshotRow[] = await db
    .select()
    .from(opportunitySnapshots)
    .where(eq(opportunitySnapshots.snapshotDate, date));
  const out = new Map<string, SnapshotRow>();
  for (const r of rows) {
    // Owner scope (M170) is applied to the snapshot's OWN ownerId, not today's — a deal that
    // changed hands stays in the line that actually held it on that date.
    if (ownerIds && (r.ownerId == null || !ownerIds.has(r.ownerId))) continue;
    out.set(r.opportunityId, r);
  }
  return out;
}

export type WaterfallMovement = {
  opportunityId: string;
  name: string;
  /** Signed effect on open pipeline. */
  delta: number;
};

export type PipelineWaterfall = {
  from: string;
  to: string;
  /** Open pipeline at each end. `ending` is reconciled by the deltas below exactly. */
  starting: number;
  ending: number;
  created: number;
  increased: number;
  decreased: number;
  won: number;
  lost: number;
  removed: number;
  /** Won value as booked on the closing snapshot, which can differ from the `won` figure above —
   *  that one is the amount that left the OPEN pipeline (its value at `from`). */
  wonAtClose: number;
  counts: { created: number; won: number; lost: number; removed: number; slipped: number; pulledIn: number };
  /** Still open at both ends, but the expected close date moved later (slipped) or earlier
   *  (pulledIn). Not part of the reconciliation above — the money never left the pipeline, it
   *  just moved period, which is its own signal on a forecast call. */
  slippedValue: number;
  /** Biggest single movements, largest absolute delta first — the "what actually changed" list. */
  top: WaterfallMovement[];
};

/** Diff two snapshot dates into open-pipeline movement.
 *
 *  The categories reconcile exactly:
 *    ending = starting + created + increased - decreased - won - lost - removed
 *  Exits (won/lost/removed) are valued at `from` — the amount that left the open pipeline — not
 *  at their closing value, so the arithmetic balances. `wonAtClose` carries the booked figure
 *  separately for display.
 *
 *  @param ownerIds M170 owner scope; null means no filtering (see lib/auth/team.ts).
 */
export async function getPipelineWaterfall(
  db: AnyPgDb,
  from: string,
  to: string,
  ownerIds: Set<string> | null = null
): Promise<PipelineWaterfall> {
  const [before, after] = await Promise.all([snapshotsOn(db, from, ownerIds), snapshotsOn(db, to, ownerIds)]);

  const w: PipelineWaterfall = {
    from, to,
    starting: 0, ending: 0,
    created: 0, increased: 0, decreased: 0, won: 0, lost: 0, removed: 0, wonAtClose: 0,
    counts: { created: 0, won: 0, lost: 0, removed: 0, slipped: 0, pulledIn: 0 },
    slippedValue: 0,
    top: [],
  };

  const movements: WaterfallMovement[] = [];
  const names = await oppNames(db, [...new Set([...before.keys(), ...after.keys()])]);
  const push = (id: string, delta: number) => {
    if (delta !== 0) movements.push({ opportunityId: id, name: names.get(id) ?? "—", delta });
  };

  for (const [id, a] of before) {
    if (!isOpen(a.stageRole)) continue; // already closed at `from` — not part of open pipeline
    w.starting += a.value;

    const b = after.get(id);
    if (!b) {
      w.removed += a.value;
      w.counts.removed++;
      push(id, -a.value);
      continue;
    }
    if (b.stageRole === "closed_won") {
      w.won += a.value;
      w.wonAtClose += b.value;
      w.counts.won++;
      push(id, -a.value);
      continue;
    }
    if (b.stageRole === "closed_lost") {
      w.lost += a.value;
      w.counts.lost++;
      push(id, -a.value);
      continue;
    }

    const delta = b.value - a.value;
    if (delta > 0) w.increased += delta;
    else if (delta < 0) w.decreased += -delta;
    push(id, delta);

    if (a.expectedCloseDate !== b.expectedCloseDate) {
      // A date appearing or disappearing isn't a slip in either direction — there's no earlier
      // date to have moved from. Only a real date-to-date move counts.
      if (a.expectedCloseDate && b.expectedCloseDate) {
        if (b.expectedCloseDate > a.expectedCloseDate) {
          w.counts.slipped++;
          w.slippedValue += b.value;
        } else w.counts.pulledIn++;
      }
    }
  }

  for (const [id, b] of after) {
    if (!isOpen(b.stageRole)) continue;
    w.ending += b.value;
    if (before.has(id)) continue;
    w.created += b.value;
    w.counts.created++;
    push(id, b.value);
  }

  movements.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
  w.top = movements.slice(0, 8);
  return w;
}

async function oppNames(db: AnyPgDb, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: opportunities.id, name: opportunities.name }).from(opportunities).where(inArray(opportunities.id, ids));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** The newest snapshot on or before `target`, or null when history doesn't reach that far back.
 *  Lets the UI ask for "a week ago" without knowing which days the cron actually ran. */
export async function nearestSnapshotDate(db: AnyPgDb, target: string): Promise<string | null> {
  const [row] = await db
    .select({ snapshotDate: opportunitySnapshots.snapshotDate })
    .from(opportunitySnapshots)
    .where(sql`${opportunitySnapshots.snapshotDate} <= ${target}`)
    .orderBy(desc(opportunitySnapshots.snapshotDate))
    .limit(1);
  return row?.snapshotDate ?? null;
}

/** Weighted-pipeline history: one point per snapshot date, using each day's OWN captured
 *  probabilities. Feeds a "was the forecast growing or shrinking" trend. */
export async function getForecastTrend(
  db: AnyPgDb,
  sinceDate: string,
  ownerIds: Set<string> | null = null
): Promise<{ date: string; open: number; weighted: number; count: number }[]> {
  const rows: SnapshotRow[] = await db
    .select()
    .from(opportunitySnapshots)
    .where(sql`${opportunitySnapshots.snapshotDate} >= ${sinceDate}`)
    .orderBy(opportunitySnapshots.snapshotDate);

  const byDate = new Map<string, { date: string; open: number; weighted: number; count: number }>();
  for (const r of rows) {
    if (!isOpen(r.stageRole)) continue;
    if (ownerIds && (r.ownerId == null || !ownerIds.has(r.ownerId))) continue;
    let p = byDate.get(r.snapshotDate);
    if (!p) byDate.set(r.snapshotDate, (p = { date: r.snapshotDate, open: 0, weighted: 0, count: 0 }));
    p.open += r.value;
    p.weighted += (r.value * (r.probability ?? 0)) / 100;
    p.count++;
  }
  return [...byDate.values()];
}

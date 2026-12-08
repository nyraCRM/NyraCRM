/* Native power-dial queue (Phase 2, see docs/twilio-dialer.md) — pure DB logic, matching this
   codebase's established split (lib/db/*.ts is auth-free/testable, the app-side actions files wrap
   it with RBAC). One active queue per rep: "my queue" is this rep's own `dial_queue_items` rows;
   building a new one replaces the existing `pending` ones (done/skipped rows are left as a dial
   history, never deleted — see queueCounts()'s own comment for how "X of Y" stays scoped to just
   the latest build despite that history sticking around). Called from
   app/o/calls/queue-actions.ts. */
import { eq, and, asc, desc, ne, inArray } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { leads, dialQueueItems } from "./schema";
import { isPhoneBlacklisted } from "./phone-blacklist";
import { phoneInRegion, regionOfPhone, type DialRegion } from "../dialer/region";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type QueueLead = { id: string; name: string; phone: string; account: string | null; lemlistTaskId: string | null };
export type UpcomingLead = { id: string; name: string };
/** `byRegion`: pending, phone-bearing leads per region (whole queue, ignoring the active filter) —
 *  feeds the region picker's counts. */
export type QueueState = { current: QueueLead | null; remaining: number; total: number; upcoming: UpcomingLead[]; byRegion: Partial<Record<DialRegion, number>> };

type QueueLeadRow = {
  itemId: string;
  leadId: string;
  firstName: string;
  verifiedPhone: string | null;
  customFields: unknown;
  lemlistTaskId: string | null;
};

function queueLeadFromRow(row: QueueLeadRow, phone: string): QueueLead {
  const cf = (row.customFields as { last_name?: string; organisation?: string } | null) ?? {};
  return {
    id: row.leadId,
    name: [row.firstName, cf.last_name].filter(Boolean).join(" ") || "Unknown",
    phone,
    account: cf.organisation ?? null,
    lemlistTaskId: row.lemlistTaskId,
  };
}

function rowPhone(row: QueueLeadRow): string | null {
  const cf = (row.customFields as { mobile?: string; phone?: string } | null) ?? {};
  return row.verifiedPhone ?? cf.mobile ?? cf.phone ?? null;
}

/** Resolves the current lead for a rep's queue, auto-skipping past anything blacklisted or with
 *  no usable phone number (marks those rows `skipped` in the same pass — a rep should never be
 *  offered a lead they can't legally/practically call). */
export async function resolveCurrentQueueLead(db: AnyPgDb, ownerId: string, region?: DialRegion): Promise<QueueLead | null> {
  const [first] = await listCallableQueueLeads(db, ownerId, 1, region);
  return first ?? null;
}

/** Next N pending, callable leads in queue order. Unusable rows (no phone / blacklisted) are
 *  skip-marked as we walk, same as resolveCurrentQueueLead() — Telnyx parallel dial uses this to
 *  pick simultaneous PSTN targets without a second queue table. With a `region`, out-of-region
 *  leads are passed over but left `pending` — they're fine to call, just not right now. */
export async function listCallableQueueLeads(db: AnyPgDb, ownerId: string, limit: number, region?: DialRegion): Promise<QueueLead[]> {
  if (limit <= 0) return [];
  const found: QueueLead[] = [];
  const rows = await db
    .select({
      itemId: dialQueueItems.id,
      leadId: leads.id,
      firstName: leads.firstName,
      verifiedPhone: leads.verifiedPhone,
      customFields: leads.customFields,
      lemlistTaskId: dialQueueItems.lemlistTaskId,
    })
    .from(dialQueueItems)
    .innerJoin(leads, eq(dialQueueItems.leadId, leads.id))
    .where(and(eq(dialQueueItems.ownerId, ownerId), eq(dialQueueItems.status, "pending")))
    .orderBy(asc(dialQueueItems.position));

  for (const row of rows) {
    const phone = rowPhone(row);
    if (!phone || (await isPhoneBlacklisted(db, phone))) {
      await db.update(dialQueueItems).set({ status: "skipped" }).where(eq(dialQueueItems.id, row.itemId));
      continue;
    }
    if (!phoneInRegion(phone, region)) continue;
    found.push(queueLeadFromRow(row, phone));
    if (found.length >= limit) break;
  }
  return found;
}

/** Moves a still-pending lead to the front of the owner's queue so wrap-up/logging attaches to
 *  whoever actually answered a parallel attempt. No-op if they are already current or not pending. */
export async function bringLeadToFront(db: AnyPgDb, ownerId: string, leadId: string): Promise<QueueState> {
  const [front] = await db
    .select({ leadId: dialQueueItems.leadId, position: dialQueueItems.position })
    .from(dialQueueItems)
    .where(and(eq(dialQueueItems.ownerId, ownerId), eq(dialQueueItems.status, "pending")))
    .orderBy(asc(dialQueueItems.position))
    .limit(1);
  if (front && front.leadId !== leadId) {
    await db
      .update(dialQueueItems)
      .set({ position: front.position - 1 })
      .where(and(eq(dialQueueItems.ownerId, ownerId), eq(dialQueueItems.leadId, leadId), eq(dialQueueItems.status, "pending")));
  }
  return getQueueState(db, ownerId);
}

/** All rows in one `replaceQueue()` call share the exact same `createdAt` — Postgres evaluates
 *  `now()` once per statement, not once per row, so a single multi-row INSERT gets one identical
 *  timestamp across every row. That makes `createdAt` a reliable, free "which build is this row
 *  from" marker without needing a separate `dial_queues` header table (ruled out when this was
 *  planned) — `total`/`remaining` scope to the *latest* build's cohort, so an old queue's
 *  done/skipped rows (kept around as history, never deleted) don't keep inflating "X of Y"
 *  forever across rebuilds. */
async function queueCounts(db: AnyPgDb, ownerId: string): Promise<{ total: number; remaining: number }> {
  const [latest] = await db
    .select({ createdAt: dialQueueItems.createdAt })
    .from(dialQueueItems)
    .where(eq(dialQueueItems.ownerId, ownerId))
    .orderBy(desc(dialQueueItems.createdAt))
    .limit(1);
  if (!latest) return { total: 0, remaining: 0 };

  const rows = await db
    .select({ status: dialQueueItems.status })
    .from(dialQueueItems)
    .where(and(eq(dialQueueItems.ownerId, ownerId), eq(dialQueueItems.createdAt, latest.createdAt)));
  return { total: rows.length, remaining: rows.filter((r) => r.status === "pending").length };
}

/** A peek at the next few pending leads after `current` — purely informational (the "Up Next"
 *  panel), no side effects, so it deliberately doesn't run resolveCurrentQueueLead()'s blacklist/
 *  no-phone auto-skip logic; a lead previewed here that turns out unusable will just get skipped
 *  for real once resolveCurrentQueueLead() actually reaches it. */
export async function listUpcomingQueueLeads(db: AnyPgDb, ownerId: string, excludeLeadId: string | null, limit: number, region?: DialRegion): Promise<UpcomingLead[]> {
  const q = db
    .select({ leadId: leads.id, firstName: leads.firstName, verifiedPhone: leads.verifiedPhone, customFields: leads.customFields })
    .from(dialQueueItems)
    .innerJoin(leads, eq(dialQueueItems.leadId, leads.id))
    .where(and(eq(dialQueueItems.ownerId, ownerId), eq(dialQueueItems.status, "pending")))
    .orderBy(asc(dialQueueItems.position));
  // Region is decided in JS from the phone, so a filtered peek reads the whole pending list.
  // ponytail: fine at queue sizes of hundreds; push region into SQL if queues get huge.
  const rows = region ? await q : await q.limit(limit + 1); // +1 headroom in case `current` is among the front rows returned

  return rows
    .filter((r) => r.leadId !== excludeLeadId)
    .filter((r) => {
      const phone = rowPhone({ ...r, itemId: "", lemlistTaskId: null });
      return !region || (phone !== null && phoneInRegion(phone, region));
    })
    .slice(0, limit)
    .map((r) => {
      const cf = (r.customFields as { last_name?: string } | null) ?? {};
      return { id: r.leadId, name: [r.firstName, cf.last_name].filter(Boolean).join(" ") || "Unknown" };
    });
}

async function pendingByRegion(db: AnyPgDb, ownerId: string): Promise<QueueState["byRegion"]> {
  const rows = await db
    .select({ verifiedPhone: leads.verifiedPhone, customFields: leads.customFields })
    .from(dialQueueItems)
    .innerJoin(leads, eq(dialQueueItems.leadId, leads.id))
    .where(and(eq(dialQueueItems.ownerId, ownerId), eq(dialQueueItems.status, "pending")));
  const out: QueueState["byRegion"] = {};
  for (const r of rows) {
    const phone = rowPhone({ ...r, itemId: "", leadId: "", firstName: "", lemlistTaskId: null });
    const region = phone ? regionOfPhone(phone) : null;
    if (region) out[region] = (out[region] ?? 0) + 1;
  }
  return out;
}

export async function getQueueState(db: AnyPgDb, ownerId: string, upcomingLimit = 5, region?: DialRegion): Promise<QueueState> {
  const current = await resolveCurrentQueueLead(db, ownerId, region);
  const { total, remaining } = await queueCounts(db, ownerId);
  const upcoming = await listUpcomingQueueLeads(db, ownerId, current?.id ?? null, upcomingLimit, region);
  const byRegion = await pendingByRegion(db, ownerId);
  return { current, remaining, total, upcoming, byRegion };
}

/** Replaces the caller's existing pending queue with a fresh ordered list of leads — one active
 *  queue per rep, so building a new one always starts clean. Done/skipped rows from a prior queue
 *  are untouched (dial history). Each item is either a bare lead id (existing callers — no lemlist
 *  task associated) or `{leadId, lemlistTaskId}` (M65 — app/o/calls/queue-actions.ts's
 *  buildDialQueue(), once it's resolved which lemlist "phone" task, if any, each queued lead came
 *  from). */
export async function replaceQueue(
  db: AnyPgDb,
  ownerId: string,
  items: (string | { leadId: string; lemlistTaskId?: string | null })[]
): Promise<void> {
  await db.delete(dialQueueItems).where(and(eq(dialQueueItems.ownerId, ownerId), eq(dialQueueItems.status, "pending")));
  if (items.length === 0) return;
  const normalized = items.map((it) => (typeof it === "string" ? { leadId: it, lemlistTaskId: null as string | null } : { leadId: it.leadId, lemlistTaskId: it.lemlistTaskId ?? null }));
  // Explicit app-side Date, not the column's DB-side defaultNow(): queueCounts() below identifies
  // "this batch" by exact createdAt equality, and a value Postgres generates itself carries
  // microsecond precision that a JS Date can only round-trip to millisecond precision — re-sending
  // it for a later WHERE createdAt = ... almost never matches what's actually stored, which is
  // exactly why the dial queue was reading as empty. A JS-Date-sourced value has no sub-millisecond
  // remainder to begin with, so every later read/compare of it is exact.
  const createdAt = new Date();
  await db.insert(dialQueueItems).values(normalized.map((item, i) => ({ ...item, ownerId, position: i, status: "pending" as const, createdAt })));
}

/** Idempotently ensures one lead has a `pending` entry in an owner's queue — appends at the end
 *  without disturbing what's already there (unlike replaceQueue(), which always wipes pending rows
 *  first), and no-ops if the lead is already pending for that owner. Used by the Lemlist webhook's
 *  first-touch handling (lib/lemlist/ingest.ts's ingestLemlistLeadAdded()): lemlist's "sent" events
 *  fire once per sequence step, not just the first ever, so a matched lead can hit this repeatedly
 *  across their sequence (a step-3 follow-up email months later, say) — without the pending check
 *  each repeat would insert another row for the same lead, silently inflating the rep's queue. */
export async function appendToQueue(db: AnyPgDb, ownerId: string, leadId: string): Promise<void> {
  const [already] = await db
    .select({ id: dialQueueItems.id })
    .from(dialQueueItems)
    .where(and(eq(dialQueueItems.ownerId, ownerId), eq(dialQueueItems.leadId, leadId), eq(dialQueueItems.status, "pending")))
    .limit(1);
  if (already) return;

  const [last] = await db
    .select({ position: dialQueueItems.position, createdAt: dialQueueItems.createdAt })
    .from(dialQueueItems)
    .where(and(eq(dialQueueItems.ownerId, ownerId), eq(dialQueueItems.status, "pending")))
    .orderBy(desc(dialQueueItems.position))
    .limit(1);
  const nextPosition = (last?.position ?? -1) + 1;
  // Join the existing pending batch's createdAt (see replaceQueue()'s doc) rather than letting this
  // insert default to its own now() — otherwise this row forms an invisible one-row "batch" of its
  // own and queueCounts() never counts it as part of the queue actually being worked. Only mint a
  // fresh timestamp when there's nothing pending to join (a genuinely new session).
  const createdAt = last?.createdAt ?? new Date();
  await db.insert(dialQueueItems).values({ leadId, ownerId, position: nextPosition, status: "pending" as const, createdAt });
}

/** Moves any `pending` queue row for the given leads onto a new owner — for when a lead's real
 *  owner (leads.leadOwnerId) changes after it was already queued, since fixing that column alone
 *  doesn't retroactively touch a dial_queue_items row inserted under the previous owner. Also
 *  re-stamps every pending row now under the new owner with one shared timestamp: queueCounts()
 *  (above) scopes "total"/"remaining" to whichever exact createdAt is most recent for that owner,
 *  a trick that only works when rows arrive in one bulk INSERT sharing one Postgres now() (as
 *  replaceQueue() does) — appendToQueue() adds rows one at a time with their own timestamps, so a
 *  bulk ownership move here would otherwise silently orphan every row but the single latest one
 *  from the "X of Y" count, even though resolveCurrentQueueLead() (unaffected — it doesn't filter
 *  by createdAt) would still correctly offer every one of them. Returns how many rows moved. */
export async function reassignQueueOwnership(db: AnyPgDb, leadIds: string[], newOwnerId: string): Promise<number> {
  if (leadIds.length === 0) return 0;
  const moved = await db
    .update(dialQueueItems)
    .set({ ownerId: newOwnerId })
    .where(and(inArray(dialQueueItems.leadId, leadIds), eq(dialQueueItems.status, "pending"), ne(dialQueueItems.ownerId, newOwnerId)))
    .returning({ id: dialQueueItems.id });
  if (moved.length > 0) {
    await db.update(dialQueueItems).set({ createdAt: new Date() }).where(and(eq(dialQueueItems.ownerId, newOwnerId), eq(dialQueueItems.status, "pending")));
  }
  return moved.length;
}

/** Marks the current lead's queue item `done` or `skipped` and returns the new current state —
 *  shared by advanceQueue() (a call was logged) and skipCurrent() (rep skipped without calling). */
export async function markCurrentQueueItem(db: AnyPgDb, ownerId: string, status: "done" | "skipped", region?: DialRegion): Promise<QueueState> {
  const current = await resolveCurrentQueueLead(db, ownerId, region);
  if (current) {
    await db
      .update(dialQueueItems)
      .set({ status })
      .where(and(eq(dialQueueItems.ownerId, ownerId), eq(dialQueueItems.leadId, current.id), eq(dialQueueItems.status, "pending")));
  }
  return getQueueState(db, ownerId, 5, region);
}

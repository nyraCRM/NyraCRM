/* Call log — flat view of every dialer call outcome, DB-backed when DATABASE_URL is set
   (demo mode shows nothing; the dialer only ever writes real rows). Powers /o/calls' table. */
import { eq, and, gte, lt, desc } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { hasDb, getDb } from "@/lib/db/client";
import { interactions, leads, contacts } from "@/lib/db/schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

type RawCallRow = {
  id: string;
  kind: string;
  subject: string | null;
  body: string | null;
  occurredAt: Date;
  meta: unknown;
  leadId: string | null;
  contactId: string | null;
  operator: string | null;
  dialerCallSid: string | null;
  source: string;
  leadFirstName: string | null;
  leadCustomFields: unknown;
  contactFirstName: string | null;
  contactLastName: string | null;
};

const CALL_LOG_SELECT = {
  id: interactions.id,
  kind: interactions.kind,
  subject: interactions.subject,
  body: interactions.body,
  occurredAt: interactions.occurredAt,
  meta: interactions.meta,
  leadId: interactions.leadId,
  contactId: interactions.contactId,
  operator: interactions.operator,
  dialerCallSid: interactions.dialerCallSid,
  source: interactions.source,
  leadFirstName: leads.firstName,
  leadCustomFields: leads.customFields,
  contactFirstName: contacts.firstName,
  contactLastName: contacts.lastName,
};

function resolveName(r: RawCallRow): string {
  const meta = (r.meta as { firstName?: string; lastName?: string } | null) ?? {};
  const leadCf = (r.leadCustomFields as { last_name?: string } | null) ?? {};
  return (
    (r.contactFirstName && [r.contactFirstName, r.contactLastName].filter(Boolean).join(" ")) ||
    (r.leadFirstName && [r.leadFirstName, leadCf.last_name].filter(Boolean).join(" ")) ||
    [meta.firstName, meta.lastName].filter(Boolean).join(" ") ||
    "Unknown"
  );
}

function resolveAccount(r: RawCallRow): string | null {
  return (r.leadCustomFields as { organisation?: string } | null)?.organisation ?? null;
}

/** Disposition/sentiment (lib/dialer/disposition.ts's taxonomy) only exist on a row logged with a
 *  real captured outcome — logManualInteraction (lib/db/interactions-write.ts) writes both into
 *  `meta` and pre-renders the human summary ("Connected — Interested") into `subject` at write
 *  time, so this just reads both back rather than recomputing. Older/non-native-dialer rows (no
 *  disposition ever captured) fall back to `kind` as the summary, same as listCallLog() already
 *  does for `subject`. */
function resolveOutcome(r: RawCallRow): { summary: string; disposition: string | null; sentiment: string | null } {
  const meta = (r.meta as { disposition?: string; sentiment?: string } | null) ?? {};
  return {
    summary: r.subject ?? r.kind,
    disposition: meta.disposition ?? null,
    sentiment: meta.sentiment ?? null,
  };
}

export type CallLogRow = {
  id: string;
  name: string;
  account: string;
  kind: string;
  subject: string;
  notes: string;
  when: string;
  leadId: string | null;
  contactId: string | null;
  /** "twilio" · "telnyx" · null — null for every call logged before the operator column existed,
   *  and for any non-native-dialer call (e.g. a lemlist-synced or manually backfilled entry). */
  operator: string | null;
};

function fmtWhen(d: Date | string): string {
  const dt = new Date(d);
  return dt.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export async function listCallLog(): Promise<CallLogRow[]> {
  if (!hasDb()) return [];
  const db = getDb();
  const rows = await db
    .select(CALL_LOG_SELECT)
    .from(interactions)
    .leftJoin(leads, eq(interactions.leadId, leads.id))
    .leftJoin(contacts, eq(interactions.contactId, contacts.id))
    .where(eq(interactions.channel, "call"))
    .orderBy(desc(interactions.occurredAt))
    .limit(200);

  return rows.map((r) => ({
    id: r.id,
    name: resolveName(r),
    account: resolveAccount(r) ?? "—",
    kind: r.kind,
    subject: r.subject ?? r.kind,
    notes: r.body ?? "",
    when: fmtWhen(r.occurredAt),
    leadId: r.leadId,
    contactId: r.contactId,
    operator: r.operator,
  }));
}

export type CallLogExportRow = {
  id: string;
  name: string;
  /** lemlist · dialer · manual · gojiberry — lemlist-synced rows include completion echoes like `aircallDone`. */
  source: string;
  account: string | null;
  kind: string;
  /** Human summary — "Connected — Interested" / "Left voicemail" / etc, or `kind` when no
   *  disposition was ever captured for this row. */
  outcome: string;
  /** Raw disposition/sentiment taxonomy values (lib/dialer/disposition.ts) behind `outcome`, null
   *  when no real outcome was captured (e.g. a lemlist-synced or manually backfilled row). */
  disposition: string | null;
  sentiment: string | null;
  notes: string | null;
  operator: string | null;
  leadId: string | null;
  /** Twilio CallSid — the key get_call_transcript / call_transcripts look up by. Null for
   *  non-native-dialer rows. */
  callSid: string | null;
  occurredAt: string; // ISO 8601 — machine-consumed, unlike listCallLog()'s display-formatted `when`
};

/** Same call-log join as listCallLog(), filtered to rows since a given time and shaped for a
 *  programmatic caller instead of the UI table — raw ISO timestamp, no "—"
 *  placeholder, no display formatting. Takes `db` explicitly (unlike listCallLog()'s self-fetching
 *  hasDb()/getDb(), which suits its page-render call site) since every caller here already has
 *  one in hand — matching lib/db/*.ts's usual convention, and the only way this stays testable
 *  against PGlite instead of always reaching for the real getDb() singleton. */
export async function listCallLogSince(
  db: AnyPgDb,
  since: Date,
  limit: number,
  leadId?: string,
  opts: { until?: Date; offset?: number; source?: string } = {}
): Promise<CallLogExportRow[]> {
  const rows = await db
    .select(CALL_LOG_SELECT)
    .from(interactions)
    .leftJoin(leads, eq(interactions.leadId, leads.id))
    .leftJoin(contacts, eq(interactions.contactId, contacts.id))
    .where(
      and(
        eq(interactions.channel, "call"),
        gte(interactions.occurredAt, since),
        opts.until ? lt(interactions.occurredAt, opts.until) : undefined,
        leadId ? eq(interactions.leadId, leadId) : undefined,
        opts.source ? eq(interactions.source, opts.source) : undefined
      )
    )
    // id tiebreak keeps offset pages stable when completion events share a timestamp
    .orderBy(desc(interactions.occurredAt), desc(interactions.id))
    .limit(limit)
    .offset(opts.offset ?? 0);

  return rows.map((r) => {
    const outcome = resolveOutcome(r);
    return {
      id: r.id,
      name: resolveName(r),
      source: r.source,
      account: resolveAccount(r),
      kind: r.kind,
      outcome: outcome.summary,
      disposition: outcome.disposition,
      sentiment: outcome.sentiment,
      notes: r.body,
      operator: r.operator,
      leadId: r.leadId,
      callSid: r.dialerCallSid,
      occurredAt: r.occurredAt.toISOString(),
    };
  });
}

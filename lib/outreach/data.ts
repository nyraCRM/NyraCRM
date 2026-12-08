/* Read models for the outreach screens (/o/outreach…). Plain queries, no provider calls. */
import "server-only";
import { and, desc, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { sequences, sequenceSteps, sequenceMailboxes, mailboxes, enrollments, outreachMessages, suppressions, leads, users } from "@/lib/db/schema";

export type SeqStats = { enrolled: number; active: number; replied: number; bounced: number; unsubscribed: number; sent: number; opened: number; clicked: number };
const zero = (): SeqStats => ({ enrolled: 0, active: 0, replied: 0, bounced: 0, unsubscribed: 0, sent: 0, opened: 0, clicked: 0 });

async function statsFor(ids: string[]): Promise<Record<string, SeqStats>> {
  const out: Record<string, SeqStats> = Object.fromEntries(ids.map((id) => [id, zero()]));
  if (!ids.length) return out;
  const db = getDb();
  const enr = await db
    .select({ seq: enrollments.sequenceId, status: enrollments.status, n: sql<number>`count(*)::int` })
    .from(enrollments)
    .where(inArray(enrollments.sequenceId, ids))
    .groupBy(enrollments.sequenceId, enrollments.status);
  for (const r of enr) {
    const s = out[r.seq];
    s.enrolled += r.n;
    if (r.status === "active" || r.status === "paused") s.active += r.n;
    if (r.status === "replied" || r.status === "bounced" || r.status === "unsubscribed") s[r.status] += r.n;
  }
  const msg = await db
    .select({
      seq: enrollments.sequenceId,
      sent: sql<number>`count(*) filter (where ${outreachMessages.status} in ('sent','bounced') and ${outreachMessages.channel} = 'email')::int`,
      opened: sql<number>`count(${outreachMessages.openedAt})::int`,
      clicked: sql<number>`count(${outreachMessages.clickedAt})::int`,
    })
    .from(outreachMessages)
    .innerJoin(enrollments, eq(enrollments.id, outreachMessages.enrollmentId))
    .where(inArray(enrollments.sequenceId, ids))
    .groupBy(enrollments.sequenceId);
  for (const r of msg) Object.assign(out[r.seq], { sent: r.sent, opened: r.opened, clicked: r.clicked });
  return out;
}

export async function listSequences() {
  const rows = await getDb().select().from(sequences).where(ne(sequences.status, "archived")).orderBy(desc(sequences.updatedAt));
  const stats = await statsFor(rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, stats: stats[r.id] }));
}

export async function listSequencePicker() {
  return getDb().select({ id: sequences.id, name: sequences.name, status: sequences.status }).from(sequences).where(ne(sequences.status, "archived")).orderBy(sequences.name);
}

export async function getSequenceDetail(id: string) {
  const db = getDb();
  const [seq] = await db.select().from(sequences).where(eq(sequences.id, id)).limit(1);
  if (!seq) return null;
  const [steps, boxIds, enrolls, stats, stepStats] = await Promise.all([
    db.select().from(sequenceSteps).where(eq(sequenceSteps.sequenceId, id)).orderBy(sequenceSteps.position),
    db.select({ id: sequenceMailboxes.mailboxId }).from(sequenceMailboxes).where(eq(sequenceMailboxes.sequenceId, id)),
    db
      .select({
        id: enrollments.id,
        leadId: enrollments.leadId,
        firstName: leads.firstName,
        email: leads.email,
        status: enrollments.status,
        variant: enrollments.variant,
        nextPosition: enrollments.nextPosition,
        nextRunAt: enrollments.nextRunAt,
        stopReason: enrollments.stopReason,
        mailbox: mailboxes.email,
        createdAt: enrollments.createdAt,
      })
      .from(enrollments)
      .innerJoin(leads, eq(leads.id, enrollments.leadId))
      .leftJoin(mailboxes, eq(mailboxes.id, enrollments.mailboxId))
      .where(eq(enrollments.sequenceId, id))
      .orderBy(desc(enrollments.createdAt))
      .limit(500),
    statsFor([id]),
    db
      .select({
        stepId: outreachMessages.stepId,
        sent: sql<number>`count(*) filter (where ${outreachMessages.status} in ('sent','bounced'))::int`,
        opened: sql<number>`count(${outreachMessages.openedAt})::int`,
        clicked: sql<number>`count(${outreachMessages.clickedAt})::int`,
        replied: sql<number>`count(${outreachMessages.repliedAt})::int`,
        failed: sql<number>`count(*) filter (where ${outreachMessages.status} = 'failed')::int`,
      })
      .from(outreachMessages)
      .innerJoin(sequenceSteps, eq(sequenceSteps.id, outreachMessages.stepId))
      .where(eq(sequenceSteps.sequenceId, id))
      .groupBy(outreachMessages.stepId),
  ]);
  return { seq, steps, mailboxIds: boxIds.map((b) => b.id), enrolls, stats: stats[id], stepStats: Object.fromEntries(stepStats.map((s) => [s.stepId, s])) };
}

export async function listMailboxes() {
  const db = getDb();
  const rows = await db
    .select({
      id: mailboxes.id,
      userId: mailboxes.userId,
      owner: users.name,
      provider: mailboxes.provider,
      email: mailboxes.email,
      displayName: mailboxes.displayName,
      status: mailboxes.status,
      lastError: mailboxes.lastError,
      pausedReason: mailboxes.pausedReason,
      ramp: mailboxes.ramp,
      dailyLimit: mailboxes.dailyLimit,
      minGapSeconds: mailboxes.minGapSeconds,
      signatureHtml: mailboxes.signatureHtml,
      lastSyncAt: mailboxes.lastSyncAt,
      lastSentAt: mailboxes.lastSentAt,
    })
    .from(mailboxes)
    .leftJoin(users, eq(users.id, mailboxes.userId))
    .orderBy(mailboxes.email);
  const sent = await db
    .select({ id: outreachMessages.mailboxId, n: sql<number>`count(*)::int` })
    .from(outreachMessages)
    .where(and(eq(outreachMessages.status, "sent"), gte(outreachMessages.sentAt, new Date(Date.now() - 86_400_000))))
    .groupBy(outreachMessages.mailboxId);
  const by = Object.fromEntries(sent.map((s) => [s.id, s.n]));
  return rows.map((r) => ({ ...r, sent24h: by[r.id] ?? 0 }));
}

export async function listSuppressions() {
  return getDb().select().from(suppressions).orderBy(desc(suppressions.createdAt)).limit(300);
}

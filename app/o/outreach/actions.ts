"use server";
/* Server actions for the outreach engine screens (docs/outreach-engine.md). Every one goes through
   runEngine (lib/outreach/guard.ts): role, audit, revalidate, errors as sentences. */
import { headers } from "next/headers";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { atLeast } from "@/lib/auth/rbac";
import { sequences, sequenceSteps, sequenceMailboxes, mailboxes, enrollments, outreachMessages, suppressions } from "@/lib/db/schema";
import { runEngine, type Result } from "@/lib/outreach/guard";
import { enrollLeads, tick, syncMailboxes, STEP_TYPES, type EnrollOutcome, type TickReport } from "@/lib/outreach/engine";
import { providerFor } from "@/lib/outreach/providers";
import { claudeClassifier } from "@/lib/outreach/triage";
import { smsSender } from "@/lib/outreach/sms";
import { listSequencePicker } from "@/lib/outreach/data";

const PATHS = ["/o/outreach"];
const seqPath = (id: string) => [...PATHS, `/o/outreach/${id}`];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export async function fetchSequencePicker(): Promise<Result<{ id: string; name: string; status: string }[]>> {
  return runEngine("Read-only", null, [], () => listSequencePicker());
}

export async function createSequence(name: string): Promise<Result<string>> {
  return runEngine("Member", { action: "outreach.sequence_created", summary: `Created sequence "${name}"` }, PATHS, async (u) => {
    if (!name.trim()) throw new Error("Give the sequence a name.");
    const [s] = await getDb().insert(sequences).values({ name: name.trim().slice(0, 200), ownerId: u.id, createdBy: u.id }).returning({ id: sequences.id });
    return s.id;
  });
}

export type SequenceSettings = {
  name: string;
  timezone: string;
  windowStart: string;
  windowEnd: string;
  sendDays: number[];
  stopOnReply: boolean;
  trackOpens: boolean;
  trackClicks: boolean;
  maxSends: number | null; // hard ceiling on messages sent; the sequence pauses at it
  maxNewPerDay: number | null; // first touches per rolling 24h
};

const limit = (v: number | null, label: string) => {
  if (v == null) return null;
  if (!Number.isInteger(v) || v < 1 || v > 1_000_000) throw new Error(`${label} must be a whole number above 0, or empty.`);
  return v;
};

export async function updateSequence(id: string, s: SequenceSettings): Promise<Result> {
  return runEngine("Member", { action: "outreach.sequence_updated", summary: `Updated sequence "${s.name}"` }, seqPath(id), async () => {
    if (!s.name.trim()) throw new Error("Give the sequence a name.");
    if (!HHMM.test(s.windowStart) || !HHMM.test(s.windowEnd) || s.windowStart >= s.windowEnd) throw new Error("The sending window needs a start before its end (HH:MM).");
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone: s.timezone });
    } catch {
      throw new Error(`Unknown time zone "${s.timezone}".`);
    }
    const maxSends = limit(s.maxSends, "Send ceiling");
    const maxNewPerDay = limit(s.maxNewPerDay, "New leads per day");
    const days = [...new Set(s.sendDays.filter((d) => d >= 1 && d <= 7))].sort();
    if (!days.length) throw new Error("Pick at least one sending day.");
    await getDb()
      .update(sequences)
      .set({ name: s.name.trim().slice(0, 200), timezone: s.timezone, windowStart: s.windowStart, windowEnd: s.windowEnd, sendDays: days, stopOnReply: s.stopOnReply, trackOpens: s.trackOpens, trackClicks: s.trackClicks, maxSends, maxNewPerDay, updatedAt: new Date() })
      .where(eq(sequences.id, id));
    return null;
  });
}

/** Start, pause and archive: any Member (decided 2026-10-26 — Members run their own outreach). */
export async function setSequenceStatus(id: string, status: "active" | "paused" | "archived"): Promise<Result> {
  return runEngine("Member", { action: `outreach.sequence_${status}`, summary: `Sequence set to ${status}`, meta: { sequenceId: id } }, seqPath(id), async () => {
    const db = getDb();
    if (status === "active") {
      const steps = await db.select({ type: sequenceSteps.type }).from(sequenceSteps).where(eq(sequenceSteps.sequenceId, id));
      if (!steps.length) throw new Error("Add at least one step first.");
      const boxes = await db.select().from(sequenceMailboxes).where(eq(sequenceMailboxes.sequenceId, id));
      if (steps.some((s) => s.type === "email") && !boxes.length) throw new Error("Pick a mailbox to send from first.");
    }
    if (status === "archived") {
      await db.update(enrollments).set({ status: "stopped", stopReason: "sequence archived", finishedAt: new Date(), nextRunAt: null }).where(and(eq(enrollments.sequenceId, id), inArray(enrollments.status, ["active", "paused"])));
    }
    await db.update(sequences).set({ status, pausedReason: null, updatedAt: new Date() }).where(eq(sequences.id, id));
    return null;
  });
}

export type StepInput = {
  id?: string;
  type: (typeof STEP_TYPES)[number];
  delayDays: number;
  subject?: string | null;
  body?: string | null;
  subjectB?: string | null;
  bodyB?: string | null;
  replyInThread?: boolean;
  taskTitle?: string | null;
};

/** Saves the whole step list in order. Steps that already sent something can't be removed (their
 *  history hangs off them) — archive the sequence and start a new one instead. */
export async function saveSteps(sequenceId: string, steps: StepInput[]): Promise<Result> {
  return runEngine("Member", { action: "outreach.steps_saved", summary: `Saved ${steps.length} steps`, meta: { sequenceId } }, seqPath(sequenceId), async () => {
    const db = getDb();
    for (const [i, s] of steps.entries()) {
      if (!STEP_TYPES.includes(s.type)) throw new Error(`Step ${i + 1}: unknown type.`);
      if (!Number.isInteger(s.delayDays) || s.delayDays < 0 || s.delayDays > 365) throw new Error(`Step ${i + 1}: wait between 0 and 365 days.`);
      if (s.type === "email" && !s.body?.trim()) throw new Error(`Step ${i + 1}: the email needs a body.`);
      if (s.type === "email" && !s.subject?.trim() && !(i > 0 && s.replyInThread)) throw new Error(`Step ${i + 1}: the email needs a subject (or send it as a reply in the thread).`);
      if ((s.type === "sms" || s.type === "whatsapp") && !s.body?.trim()) throw new Error(`Step ${i + 1}: the message is empty.`);
    }
    const existing = await db.select({ id: sequenceSteps.id }).from(sequenceSteps).where(eq(sequenceSteps.sequenceId, sequenceId));
    const keep = new Set(steps.map((s) => s.id).filter(Boolean));
    const removed = existing.map((e) => e.id).filter((id) => !keep.has(id));
    if (removed.length) {
      const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(outreachMessages).where(inArray(outreachMessages.stepId, removed));
      if (n) throw new Error("A step that has already sent messages can't be removed. Archive this sequence and start a new one instead.");
      await db.delete(sequenceSteps).where(inArray(sequenceSteps.id, removed));
    }
    // Two passes so renumbering never trips over itself.
    for (const [i, s] of steps.entries()) {
      const values = {
        position: i + 1,
        type: s.type,
        delayDays: s.delayDays,
        subject: s.subject?.trim() || null,
        body: s.body ?? null,
        subjectB: s.subjectB?.trim() || null,
        bodyB: s.bodyB?.trim() ? s.bodyB : null,
        replyInThread: s.replyInThread ?? true,
        taskTitle: s.taskTitle?.trim() || null,
      };
      if (s.id && existing.some((e) => e.id === s.id)) await db.update(sequenceSteps).set(values).where(and(eq(sequenceSteps.id, s.id), eq(sequenceSteps.sequenceId, sequenceId)));
      else await db.insert(sequenceSteps).values({ ...values, sequenceId });
    }
    await db.update(sequences).set({ updatedAt: new Date() }).where(eq(sequences.id, sequenceId));
    return null;
  });
}

export async function setSequenceMailboxes(sequenceId: string, mailboxIds: string[]): Promise<Result> {
  return runEngine("Member", { action: "outreach.mailboxes_set", summary: `Sequence sends from ${mailboxIds.length} mailbox(es)`, meta: { sequenceId } }, seqPath(sequenceId), async () => {
    const db = getDb();
    await db.delete(sequenceMailboxes).where(eq(sequenceMailboxes.sequenceId, sequenceId));
    if (mailboxIds.length) await db.insert(sequenceMailboxes).values(mailboxIds.map((mailboxId) => ({ sequenceId, mailboxId })));
    return null;
  });
}

export async function enrollInSequence(sequenceId: string, leadIds: string[], allowExternalCampaign = false): Promise<Result<EnrollOutcome>> {
  return runEngine("Member", { action: "outreach.enrolled", summary: (d) => `Enrolled ${d.enrolled} lead(s), skipped ${d.skipped.length}`, meta: { sequenceId } }, [...seqPath(sequenceId), "/o/leads"], (u) => {
    if (leadIds.length > 1000) throw new Error("Enrol at most 1,000 leads at a time.");
    return enrollLeads(getDb(), sequenceId, leadIds, { actorId: u.id, allowExternalCampaign });
  });
}

export async function setEnrollmentStatus(enrollmentId: string, status: "active" | "paused" | "stopped"): Promise<Result> {
  return runEngine("Member", { action: `outreach.enrollment_${status}`, summary: `Enrolment set to ${status}`, meta: { enrollmentId } }, PATHS, async () => {
    const db = getDb();
    const [e] = await db.select().from(enrollments).where(eq(enrollments.id, enrollmentId)).limit(1);
    if (!e || !["active", "paused"].includes(e.status)) throw new Error("This enrolment has already finished.");
    const set =
      status === "stopped"
        ? { status, stopReason: "stopped by hand", finishedAt: new Date(), nextRunAt: null }
        : status === "paused"
          ? { status }
          : { status, stopReason: null, nextRunAt: e.nextRunAt && e.nextRunAt > new Date() ? e.nextRunAt : new Date() };
    await db.update(enrollments).set(set).where(eq(enrollments.id, enrollmentId));
    return null;
  });
}

/** Runs the scheduler once now (reads new mail, then sends what's due) — same as the cron. */
export async function runNow(): Promise<Result<TickReport & { replies: number }>> {
  return runEngine("Manager", { action: "outreach.run_now", summary: (d) => `Ran the engine: ${d.sent} sent, ${d.replies} replies` }, PATHS, async () => {
    const db = getDb();
    const h = await headers();
    const base = process.env.OUTREACH_BASE_URL || `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;
    const inbox = await syncMailboxes(db, { mailProvider: providerFor, classifyReply: claudeClassifier() });
    const steps = await tick(db, { mailProvider: providerFor, sms: smsSender(), baseUrl: base });
    return { ...steps, replies: inbox.replies };
  });
}

/* ---- mailboxes: your own, or anyone's as Admin ---- */

async function ownMailbox(id: string, user: { id: string; role: string }) {
  const [m] = await getDb().select().from(mailboxes).where(eq(mailboxes.id, id)).limit(1);
  if (!m) throw new Error("Mailbox not found.");
  if (m.userId !== user.id && !atLeast(user.role as never, "Admin")) throw new Error("Only the mailbox's owner or an Admin can change it.");
  return m;
}

export async function updateMailbox(id: string, s: { dailyLimit: number; minGapSeconds: number; signatureHtml: string | null; ramp: boolean }): Promise<Result> {
  return runEngine("Member", { action: "outreach.mailbox_updated", summary: `Mailbox limits set to ${s.dailyLimit}/day`, meta: { mailboxId: id } }, ["/o/outreach/mailboxes"], async (u) => {
    await ownMailbox(id, u);
    if (!Number.isInteger(s.dailyLimit) || s.dailyLimit < 1 || s.dailyLimit > 2000) throw new Error("Daily cap must be between 1 and 2,000.");
    if (!Number.isInteger(s.minGapSeconds) || s.minGapSeconds < 0 || s.minGapSeconds > 3600) throw new Error("Gap between sends must be 0–3,600 seconds.");
    await getDb().update(mailboxes).set({ dailyLimit: s.dailyLimit, minGapSeconds: s.minGapSeconds, signatureHtml: s.signatureHtml?.trim() || null, ramp: s.ramp }).where(eq(mailboxes.id, id));
    return null;
  });
}

/** Lifts a bounce auto-pause. Clean the list first — the guard trips again if bounces continue. */
export async function resumeMailbox(id: string): Promise<Result> {
  return runEngine("Member", { action: "outreach.mailbox_resumed", summary: "Resumed sending from a bounce-paused mailbox", meta: { mailboxId: id } }, ["/o/outreach/mailboxes"], async (u) => {
    await ownMailbox(id, u);
    await getDb().update(mailboxes).set({ pausedReason: null }).where(eq(mailboxes.id, id));
    return null;
  });
}

/** Forgets the token. Leads assigned to this mailbox wait until it's reconnected. */
export async function disconnectMailbox(id: string): Promise<Result> {
  return runEngine("Member", { action: "outreach.mailbox_disconnected", summary: "Disconnected a mailbox", meta: { mailboxId: id } }, ["/o/outreach/mailboxes"], async (u) => {
    await ownMailbox(id, u);
    await getDb().update(mailboxes).set({ status: "disconnected", refreshTokenEnc: "", syncCursor: null }).where(eq(mailboxes.id, id));
    return null;
  });
}

/* ---- suppressions ---- */

export async function addSuppression(value: string): Promise<Result> {
  return runEngine("Member", { action: "outreach.suppression_added", summary: `Suppressed ${value}` }, ["/o/outreach/mailboxes"], async (u) => {
    const v = value.trim().toLowerCase().replace(/^@/, "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(v)) throw new Error("Enter an email address or a domain.");
    await getDb().insert(suppressions).values({ value: v, kind: v.includes("@") ? "email" : "domain", reason: "manual", createdBy: u.id }).onConflictDoNothing();
    return null;
  });
}

export async function removeSuppression(id: string): Promise<Result> {
  return runEngine("Admin", { action: "outreach.suppression_removed", summary: "Removed a suppression", meta: { suppressionId: id } }, ["/o/outreach/mailboxes"], async () => {
    await getDb().delete(suppressions).where(eq(suppressions.id, id));
    return null;
  });
}

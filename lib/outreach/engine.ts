/* The outreach engine (docs/outreach-engine.md): enrolment, the scheduler tick, and what happens
   when someone replies, bounces, clicks or unsubscribes. Takes `db` and its senders as arguments
   (like lib/db/*), so scripts/outreach-smoke.ts drives it against PGlite with fake providers.

   Never-twice guarantees:
   - due enrolments are claimed with a lease under FOR UPDATE SKIP LOCKED, so overlapping ticks
     (external cron + "Run now") never take the same row;
   - outreach_messages(enrollment_id, step_id) is unique and written as "sending" before the
     provider is called; a step whose row already says sent/sending is never sent again;
   - a provider error after which the message may have gone out is not retried.
   Stop conditions (Do Not Contact, suppression, phone blocklist, deleted/converted lead) are
   checked at send time, not only at enrolment.

   Guards (docs/oxygen-gap.md): a sequence pauses itself at its send ceiling or above BOUNCE_PAUSE
   hard bounces; a mailbox above it stops sending (its replies are still read); new mailboxes ramp
   5 → 10 → 20 a day before their own cap; a human reply pauses colleagues at the same company and
   is triaged (interested / not now / unsubscribe …) after the sequence has already stopped. */
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import {
  enrollments,
  sequences,
  sequenceSteps,
  sequenceMailboxes,
  mailboxes,
  outreachMessages,
  suppressions,
  leads,
  interactions,
  type Enrollment,
  type Mailbox,
  type Sequence,
  type SequenceStep,
  type Lead,
} from "@/lib/db/schema";
import { integrations } from "@/lib/integrations/catalog";
import { isPhoneBlacklisted } from "@/lib/db/phone-blacklist";
import { promoteLeadToWorking, markLeadDoNotContact } from "@/lib/db/leads-write";
import { autoCreateFollowUpTask, createTaskRecord } from "@/lib/db/tasks-write";
import { normalizePhone } from "@/lib/leads/phone";
import { inWindow, nextWindowStart, scheduleStep } from "./schedule";
import { leadVars, render, textToHtml, escapeHtml } from "./template";
import { newTrackingToken, sign } from "./crypto";
import { MailboxAuthError, TransientSendError, type MailProvider, type InboundMail } from "./providers";
import { OPT_OUT, companyDomain, ownText, type ReplyCategory, type ReplyClassifier } from "./triage";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type SmsSender = (channel: "sms" | "whatsapp", to: string, body: string) => Promise<{ id: string }>;
export type EngineDeps = {
  mailProvider: (provider: string) => MailProvider;
  sms: SmsSender | null;
  baseUrl: string;
  now?: () => Date;
  classifyReply?: ReplyClassifier | null;
};

export const STEP_TYPES = ["email", "sms", "whatsapp", "call", "task", "linkedin"] as const;
const LEASE_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;
const BOUNCE_PAUSE = 0.05; // hard-bounce rate that pauses a sequence or a mailbox…
const BOUNCE_MIN_SENT = 20; // …once it has sent at least this many
const DAY = 86_400_000;
const lower = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
const emailOf = (from: string) => lower(from.match(/<([^>]+)>/)?.[1] ?? from);

/* ---------------------------------------------------------------- enrolment */

export type EnrollOutcome = { enrolled: number; skipped: { leadId: string; reason: string }[] };

/** Puts leads into a sequence. Refuses leads that are Do Not Contact, suppressed, already live in
 *  this sequence, or in a lemlist campaign (unless `allowExternalCampaign`) — one person, one sequence. */
export async function enrollLeads(
  db: AnyPgDb,
  sequenceId: string,
  leadIds: string[],
  opts: { actorId: string | null; allowExternalCampaign?: boolean; now?: Date }
): Promise<EnrollOutcome> {
  const now = opts.now ?? new Date();
  const [seq] = await db.select().from(sequences).where(eq(sequences.id, sequenceId)).limit(1);
  if (!seq) throw new Error("Sequence not found.");
  if (seq.status === "archived") throw new Error("This sequence is archived.");
  const steps = await db.select().from(sequenceSteps).where(eq(sequenceSteps.sequenceId, sequenceId)).orderBy(sequenceSteps.position);
  if (!steps.length) throw new Error("Add at least one step before enrolling anyone.");
  const boxes = (await db.select({ id: sequenceMailboxes.mailboxId }).from(sequenceMailboxes).where(eq(sequenceMailboxes.sequenceId, sequenceId))).map((r) => r.id);
  if (steps.some((s) => s.type === "email") && !boxes.length) throw new Error("Pick at least one mailbox for this sequence's email steps.");

  const rows = leadIds.length ? await db.select().from(leads).where(inArray(leads.id, leadIds)) : [];
  const live = new Set(
    (await db.select({ leadId: enrollments.leadId }).from(enrollments).where(and(inArray(enrollments.leadId, leadIds.length ? leadIds : ["00000000-0000-0000-0000-000000000000"]), inArray(enrollments.status, ["active", "paused"])))).map((r) => r.leadId)
  );
  const skipped: EnrollOutcome["skipped"] = [];
  let enrolled = 0;
  const firstAt = scheduleStep(now, steps[0].delayDays, seq, 2);
  for (const id of leadIds) {
    const l = rows.find((r) => r.id === id);
    if (!l || l.deletedAt) {
      skipped.push({ leadId: id, reason: "not found" });
      continue;
    }
    if (l.doNotContact) {
      skipped.push({ leadId: id, reason: "Do Not Contact" });
      continue;
    }
    if (live.has(id)) {
      skipped.push({ leadId: id, reason: "already in a sequence" });
      continue;
    }
    if (!opts.allowExternalCampaign && integrations.some((integration) => integration.campaignFor?.(l))) {
      skipped.push({ leadId: id, reason: "in an external campaign" });
      continue;
    }
    const email = lower(l.verifiedEmail ?? l.email);
    if (email && (await suppressedValue(db, email))) {
      skipped.push({ leadId: id, reason: "suppressed (unsubscribed or bounced)" });
      continue;
    }
    const ins = await db
      .insert(enrollments)
      .values({
        sequenceId,
        leadId: id,
        mailboxId: boxes.length ? boxes[enrolled % boxes.length] : null,
        variant: Math.random() < 0.5 ? "A" : "B",
        nextRunAt: firstAt,
        enrolledBy: opts.actorId,
      })
      .onConflictDoNothing()
      .returning({ id: enrollments.id });
    if (ins.length) enrolled++;
    else skipped.push({ leadId: id, reason: "already in this sequence" });
  }
  return { enrolled, skipped };
}

async function suppressedValue(db: AnyPgDb, email: string): Promise<boolean> {
  const domain = email.split("@")[1] ?? "";
  const r = await db.select({ id: suppressions.id }).from(suppressions).where(inArray(suppressions.value, [email, domain].filter(Boolean))).limit(1);
  return r.length > 0;
}

/* ---------------------------------------------------------------- the tick */

export type TickReport = { claimed: number; sent: number; tasks: number; deferred: number; stopped: number; failed: number; completed: number };

/** Claims up to `limit` due enrolments and runs each one's next step. */
export async function tick(db: AnyPgDb, deps: EngineDeps, limit = 25): Promise<TickReport> {
  const now = deps.now?.() ?? new Date();
  const res = await db.execute(sql`
    UPDATE enrollments SET lease_until = ${new Date(now.getTime() + LEASE_MS)}
    WHERE id IN (
      SELECT e.id FROM enrollments e JOIN sequences s ON s.id = e.sequence_id
      WHERE e.status = 'active' AND s.status = 'active' AND e.next_run_at <= ${now}
        AND (e.lease_until IS NULL OR e.lease_until < ${now})
      ORDER BY e.next_run_at
      LIMIT ${limit}
      FOR UPDATE OF e SKIP LOCKED
    )
    RETURNING id`);
  const ids = ((Array.isArray(res) ? res : (res as { rows: { id: string }[] }).rows) as { id: string }[]).map((r) => r.id);
  const report: TickReport = { claimed: ids.length, sent: 0, tasks: 0, deferred: 0, stopped: 0, failed: 0, completed: 0 };
  for (const id of ids) {
    const outcome = await runEnrollment(db, deps, id, now).catch((e) => {
      console.error(`outreach: enrolment ${id} crashed`, e);
      return "failed" as const;
    });
    report[outcome]++;
  }
  return report;
}

type Outcome = "sent" | "tasks" | "deferred" | "stopped" | "failed" | "completed";

async function release(db: AnyPgDb, id: string, set: Partial<Enrollment>) {
  await db.update(enrollments).set({ ...set, leaseUntil: null }).where(eq(enrollments.id, id));
}

async function stop(db: AnyPgDb, e: Enrollment, status: string, reason: string, now: Date): Promise<"stopped"> {
  await release(db, e.id, { status, stopReason: reason, finishedAt: now, nextRunAt: null });
  return "stopped";
}

async function advance(db: AnyPgDb, e: Enrollment, seq: Sequence, steps: SequenceStep[], now: Date, extra: Partial<Enrollment> = {}): Promise<boolean> {
  const next = steps.find((s) => s.position > e.nextPosition);
  if (!next) {
    await release(db, e.id, { ...extra, status: "completed", finishedAt: now, nextRunAt: null, attempts: 0, nextPosition: e.nextPosition + 1 });
    return false;
  }
  await release(db, e.id, { ...extra, nextPosition: next.position, nextRunAt: scheduleStep(now, next.delayDays, seq), attempts: 0 });
  return true;
}

async function runEnrollment(db: AnyPgDb, deps: EngineDeps, id: string, now: Date): Promise<Outcome> {
  const [e] = await db.select().from(enrollments).where(eq(enrollments.id, id)).limit(1);
  if (!e || e.status !== "active") return "stopped";
  const [seq] = await db.select().from(sequences).where(eq(sequences.id, e.sequenceId)).limit(1);
  const steps = await db.select().from(sequenceSteps).where(eq(sequenceSteps.sequenceId, e.sequenceId)).orderBy(sequenceSteps.position);
  const step = steps.find((s) => s.position === e.nextPosition) ?? steps.find((s) => s.position > e.nextPosition);
  if (!step) {
    await release(db, e.id, { status: "completed", finishedAt: now, nextRunAt: null });
    return "completed";
  }
  const [lead] = await db.select().from(leads).where(eq(leads.id, e.leadId)).limit(1);
  if (!lead || lead.deletedAt) return stop(db, e, "stopped", "lead deleted", now);
  if (lead.converted) return stop(db, e, "stopped", "converted to an opportunity", now);
  if (lead.doNotContact) return stop(db, e, "stopped", "Do Not Contact", now);

  if (seq.maxSends != null && (await sequenceCounts(db, seq.id)).sent >= seq.maxSends) {
    await pauseSequence(db, seq.id, `reached its send ceiling (${seq.maxSends})`);
    await release(db, e.id, {});
    return "deferred";
  }
  if (seq.maxNewPerDay != null && step.id === steps[0].id) {
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(outreachMessages)
      .where(and(eq(outreachMessages.stepId, step.id), gte(outreachMessages.sentAt, new Date(now.getTime() - DAY))));
    if (n >= seq.maxNewPerDay) {
      await release(db, e.id, { nextRunAt: nextWindowStart(new Date(now.getTime() + 6 * 3_600_000), seq) });
      return "deferred";
    }
  }

  // Calls, manual tasks and LinkedIn become CRM tasks — any time of day, no window needed.
  if (step.type === "call" || step.type === "task" || step.type === "linkedin") {
    return taskStep(db, e, seq, steps, step, lead, now);
  }
  if (!inWindow(now, seq)) {
    await release(db, e.id, { nextRunAt: nextWindowStart(now, seq) });
    return "deferred";
  }
  return step.type === "email" ? emailStep(db, deps, e, seq, steps, step, lead, now) : textStep(db, deps, e, seq, steps, step, lead, now);
}

/** Inserts the at-most-once row. Returns null when this step already went out (or may have). */
async function claimMessage(db: AnyPgDb, e: Enrollment, step: SequenceStep, channel: string, mailboxId: string | null): Promise<{ id: string; token: string } | null> {
  const token = newTrackingToken();
  const ins = await db
    .insert(outreachMessages)
    .values({ enrollmentId: e.id, stepId: step.id, leadId: e.leadId, mailboxId, channel, trackingToken: token })
    .onConflictDoNothing()
    .returning({ id: outreachMessages.id, token: outreachMessages.trackingToken });
  if (ins.length) return ins[0];
  const [existing] = await db.select().from(outreachMessages).where(and(eq(outreachMessages.enrollmentId, e.id), eq(outreachMessages.stepId, step.id))).limit(1);
  if (existing?.status === "failed") {
    // A previous attempt failed before anything was sent (transient) — the row is reused.
    await db.update(outreachMessages).set({ status: "sending", error: null }).where(eq(outreachMessages.id, existing.id));
    return { id: existing.id, token: existing.trackingToken };
  }
  return null; // sent, or "sending" from a crashed run — never send twice
}

async function failStep(db: AnyPgDb, e: Enrollment, msgId: string, err: unknown, now: Date): Promise<Outcome> {
  const message = err instanceof Error ? err.message : String(err);
  if (err instanceof MailboxAuthError) {
    // Nothing went out. The mailbox needs reconnecting; the lead waits rather than failing.
    if (e.mailboxId) await db.update(mailboxes).set({ status: "error", lastError: message }).where(eq(mailboxes.id, e.mailboxId));
    await db.update(outreachMessages).set({ status: "failed", error: message }).where(eq(outreachMessages.id, msgId));
    await release(db, e.id, { nextRunAt: new Date(now.getTime() + 60 * 60_000) });
    return "deferred";
  }
  if (err instanceof TransientSendError && e.attempts + 1 < MAX_ATTEMPTS) {
    await db.update(outreachMessages).set({ status: "failed", error: message }).where(eq(outreachMessages.id, msgId));
    await release(db, e.id, { attempts: e.attempts + 1, nextRunAt: new Date(now.getTime() + 15 * 60_000 * (e.attempts + 1)) });
    return "deferred";
  }
  await db.update(outreachMessages).set({ status: "failed", error: message }).where(eq(outreachMessages.id, msgId));
  await release(db, e.id, { status: "failed", stopReason: message.slice(0, 300), finishedAt: now, nextRunAt: null });
  return "failed";
}

async function emailStep(db: AnyPgDb, deps: EngineDeps, e: Enrollment, seq: Sequence, steps: SequenceStep[], step: SequenceStep, lead: Lead, now: Date): Promise<Outcome> {
  const to = lower(lead.verifiedEmail ?? lead.email);
  if (!to) return stop(db, e, "stopped", "no email address", now);
  if (await suppressedValue(db, to)) return stop(db, e, "unsubscribed", "address is suppressed", now);
  const [box] = e.mailboxId ? await db.select().from(mailboxes).where(eq(mailboxes.id, e.mailboxId)).limit(1) : [];
  if (!box) return stop(db, e, "stopped", "no mailbox assigned", now);
  if (box.status !== "connected" || box.pausedReason) {
    await release(db, e.id, { nextRunAt: new Date(now.getTime() + 60 * 60_000) });
    return "deferred";
  }
  // Daily cap (rolling 24h, ramped for new mailboxes) and the minimum gap between sends.
  const [{ n, first }] = await db
    .select({
      n: sql<number>`count(*) filter (where ${outreachMessages.sentAt} >= ${new Date(now.getTime() - DAY)})::int`,
      first: sql<Date | string | null>`min(${outreachMessages.sentAt})`,
    })
    .from(outreachMessages)
    .where(and(eq(outreachMessages.mailboxId, box.id), inArray(outreachMessages.status, ["sent", "bounced"])));
  if (n >= effectiveCap(box.dailyLimit, box.ramp ? (first ? new Date(first) : null) : undefined, now)) {
    await release(db, e.id, { nextRunAt: nextWindowStart(new Date(now.getTime() + 6 * 3_600_000), seq) });
    return "deferred";
  }
  if (box.lastSentAt && now.getTime() - box.lastSentAt.getTime() < box.minGapSeconds * 1000) {
    await release(db, e.id, { nextRunAt: new Date(box.lastSentAt.getTime() + box.minGapSeconds * 1000 + Math.floor(Math.random() * 60_000)) });
    return "deferred";
  }

  const msg = await claimMessage(db, e, step, "email", box.id);
  if (!msg) return (await advance(db, e, seq, steps, now)) ? "sent" : "completed";

  const vars = leadVars(lead);
  const useB = e.variant === "B" && step.bodyB;
  const bodyText = render((useB ? step.bodyB : step.body) ?? "", vars);
  const threaded = Boolean(step.replyInThread && e.lastMessageId); // Graph often returns no thread id; In-Reply-To still threads it
  const own = render((useB ? step.subjectB || step.subject : step.subject) ?? "", vars);
  const subject = threaded && e.lastSubject ? (/^re:/i.test(e.lastSubject) ? e.lastSubject : `Re: ${e.lastSubject}`) : own;
  if (!subject.trim()) return failStep(db, e, msg.id, new Error("The step has no subject."), now);

  const base = deps.baseUrl.replace(/\/$/, "");
  const unsubUrl = `${base}/u/${msg.token}?s=${sign(`u:${msg.token}`)}`;
  const link = (url: string) => (seq.trackClicks ? `${base}/api/t/c/${msg.token}?u=${encodeURIComponent(url)}&s=${sign(`c:${msg.token}:${url}`)}` : url);
  const html =
    `${textToHtml(bodyText, link)}${box.signatureHtml ? `\n${box.signatureHtml}` : ""}` +
    `\n<p style="font-size:11px;color:#888">Not interested? <a href="${escapeHtml(unsubUrl)}">Unsubscribe</a></p>` +
    (seq.trackOpens ? `<img src="${escapeHtml(`${base}/api/t/o/${msg.token}.gif`)}" width="1" height="1" alt="" style="display:none">` : "");
  const text = `${bodyText}\n\n—\nUnsubscribe: ${unsubUrl}`;

  try {
    const r = await deps.mailProvider(box.provider).send(
      box,
      {
        from: { name: box.displayName, email: box.email },
        to,
        subject,
        text,
        html,
        inReplyTo: threaded ? e.lastMessageId : null,
        references: threaded && e.lastMessageId ? [e.lastMessageId] : [],
        headers: { "List-Unsubscribe": `<${base}/api/t/u/${msg.token}?s=${sign(`u:${msg.token}`)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
      },
      { threadId: threaded ? (e.threadId ?? null) : null }
    );
    await db
      .update(outreachMessages)
      .set({ status: "sent", sentAt: now, toAddress: to, subject, providerMessageId: r.providerMessageId, rfcMessageId: r.rfcMessageId, threadId: r.threadId })
      .where(eq(outreachMessages.id, msg.id));
    await db.update(mailboxes).set({ lastSentAt: now }).where(eq(mailboxes.id, box.id));
    await db
      .insert(interactions)
      .values({ leadId: lead.id, channel: "email", direction: "outbound", kind: "sent", subject, body: bodyText, source: "engine", providerMessageId: `engine:${msg.id}`, messageId: r.rfcMessageId, occurredAt: now, meta: { sequenceId: seq.id, stepId: step.id, mailbox: box.email } })
      .onConflictDoNothing();
    await advance(db, e, seq, steps, now, {
      threadId: threaded ? (e.threadId ?? r.threadId) : (r.threadId ?? e.threadId),
      lastMessageId: r.rfcMessageId,
      lastSubject: threaded && e.lastSubject ? e.lastSubject : subject,
    });
    return "sent";
  } catch (err) {
    return failStep(db, e, msg.id, err, now);
  }
}

async function textStep(db: AnyPgDb, deps: EngineDeps, e: Enrollment, seq: Sequence, steps: SequenceStep[], step: SequenceStep, lead: Lead, now: Date): Promise<Outcome> {
  const cf = (lead.customFields as Record<string, string> | null) ?? {};
  const to = normalizePhone(lead.verifiedPhone ?? cf.mobile ?? cf.phone ?? null);
  if (!to) return stop(db, e, "stopped", `no phone number for ${step.type}`, now);
  if (await isPhoneBlacklisted(db, to)) return stop(db, e, "stopped", "phone is on the Do Not Call list", now);
  if (!deps.sms) return stop(db, e, "failed", `${step.type === "whatsapp" ? "WhatsApp" : "SMS"} isn't configured`, now);
  const msg = await claimMessage(db, e, step, step.type, null);
  if (!msg) return (await advance(db, e, seq, steps, now)) ? "sent" : "completed";
  const body = render((e.variant === "B" && step.bodyB ? step.bodyB : step.body) ?? "", leadVars(lead));
  if (!body.trim()) return failStep(db, e, msg.id, new Error("The step has no message."), now);
  try {
    const r = await deps.sms(step.type as "sms" | "whatsapp", to, body);
    await db.update(outreachMessages).set({ status: "sent", sentAt: now, toAddress: to, providerMessageId: r.id }).where(eq(outreachMessages.id, msg.id));
    await db
      .insert(interactions)
      .values({ leadId: lead.id, channel: step.type === "whatsapp" ? "whatsapp" : "sms", direction: "outbound", kind: "sent", body, source: "engine", providerMessageId: `engine:${msg.id}`, occurredAt: now, meta: { sequenceId: seq.id, stepId: step.id } })
      .onConflictDoNothing();
    await advance(db, e, seq, steps, now);
    return "sent";
  } catch (err) {
    return failStep(db, e, msg.id, err, now);
  }
}

async function taskStep(db: AnyPgDb, e: Enrollment, seq: Sequence, steps: SequenceStep[], step: SequenceStep, lead: Lead, now: Date): Promise<Outcome> {
  const msg = await claimMessage(db, e, step, "task", null);
  if (msg) {
    const vars = leadVars(lead);
    const cf = (lead.customFields as Record<string, string> | null) ?? {};
    const fallback = { call: `Call {{firstName}}`, task: `Follow up with {{firstName}}`, linkedin: `LinkedIn: message {{firstName}}${cf.linkedin ? ` (${cf.linkedin})` : ""}` }[step.type as "call" | "task" | "linkedin"];
    const title = render(step.taskTitle || fallback, vars).slice(0, 300);
    await createTaskRecord(db, { title: `${title} — ${seq.name}`, leadId: lead.id, dueAt: now, ownerId: lead.leadOwnerId ?? seq.ownerId, source: "auto" }, null);
    await db.update(outreachMessages).set({ status: "sent", sentAt: now }).where(eq(outreachMessages.id, msg.id));
  }
  return (await advance(db, e, seq, steps, now)) ? "tasks" : "completed";
}

/* ---------------------------------------------------------------- inbound: replies, bounces */

export type InboundReport = { matched: number; replies: number; bounces: number; autoReplies: number };

const isBounce = (m: InboundMail) => /mailer-daemon|postmaster/i.test(m.from) || /^(delivery status notification|undeliver|mail delivery (failed|subsystem)|returned mail|failure notice)/i.test(m.subject);

/** Applies one mailbox's new inbound mail to the engine's enrolments. */
export async function applyInbound(db: AnyPgDb, box: Mailbox, mail: InboundMail[], now = new Date(), classify: ReplyClassifier | null = null): Promise<InboundReport> {
  const rep: InboundReport = { matched: 0, replies: 0, bounces: 0, autoReplies: 0 };
  for (const m of mail) {
    if (emailOf(m.from) === lower(box.email)) continue; // our own sent copies
    const refs = [m.inReplyTo, ...m.references].filter((x): x is string => Boolean(x));
    const conds = [
      ...(m.threadId ? [and(eq(outreachMessages.mailboxId, box.id), eq(outreachMessages.threadId, m.threadId))] : []),
      ...(refs.length ? [inArray(outreachMessages.rfcMessageId, refs)] : []),
    ];
    if (!conds.length) continue;
    const [orig] = await db.select().from(outreachMessages).where(conds.length === 1 ? conds[0]! : sql`(${conds[0]}) OR (${conds[1]})`).limit(1);
    if (!orig) continue;
    rep.matched++;
    const dedupe = `${box.provider}:${m.providerId}`;
    const [e] = await db.select().from(enrollments).where(eq(enrollments.id, orig.enrollmentId)).limit(1);
    const [seq] = e ? await db.select().from(sequences).where(eq(sequences.id, e.sequenceId)).limit(1) : [];
    if (isBounce(m)) {
      rep.bounces++;
      await db.update(outreachMessages).set({ status: "bounced", bouncedAt: now }).where(eq(outreachMessages.id, orig.id));
      if (orig.toAddress) await db.insert(suppressions).values({ value: lower(orig.toAddress), kind: "email", reason: "bounced" }).onConflictDoNothing();
      if (e && ["active", "paused"].includes(e.status)) await db.update(enrollments).set({ status: "bounced", stopReason: "email bounced", finishedAt: now, nextRunAt: null, leaseUntil: null }).where(eq(enrollments.id, e.id));
      await db.insert(interactions).values({ leadId: orig.leadId, channel: "email", direction: "inbound", kind: "bounced", subject: m.subject, body: m.text.slice(0, 2000), source: "engine", providerMessageId: dedupe, occurredAt: now }).onConflictDoNothing();
      await bounceGuard(db, orig.mailboxId, e?.sequenceId ?? null, now);
      continue;
    }
    if (m.autoSubmitted) {
      rep.autoReplies++;
      await db.insert(interactions).values({ leadId: orig.leadId, channel: "email", direction: "inbound", kind: "out_of_office", subject: m.subject, body: m.text.slice(0, 5000), source: "engine", providerMessageId: dedupe, occurredAt: m.date ? new Date(m.date) : now }).onConflictDoNothing();
      continue;
    }
    const ins = await db
      .insert(interactions)
      .values({ leadId: orig.leadId, channel: "email", direction: "inbound", kind: "reply", subject: m.subject, body: m.text.slice(0, 20000), source: "engine", providerMessageId: dedupe, messageId: m.rfcMessageId, occurredAt: m.date ? new Date(m.date) : now, meta: { sequenceId: e?.sequenceId, mailbox: box.email } })
      .onConflictDoNothing()
      .returning({ id: interactions.id });
    if (!ins.length) continue; // already processed
    rep.replies++;
    await db.update(outreachMessages).set({ repliedAt: now }).where(eq(outreachMessages.id, orig.id));
    if (e && seq?.stopOnReply && ["active", "paused"].includes(e.status)) {
      await db.update(enrollments).set({ status: "replied", stopReason: "replied", finishedAt: now, nextRunAt: null, leaseUntil: null }).where(eq(enrollments.id, e.id));
    }
    await pauseColleagues(db, orig.leadId, orig.toAddress);
    await promoteLeadToWorking(db, orig.leadId);

    // Triage runs after the stop above, so a failed or slow call never keeps a sequence going.
    const said = ownText(m.text) || m.text;
    const triage = classify ? await classify({ subject: m.subject, text: said, today: now }).catch((err) => (console.error("outreach: reply triage failed", err), null)) : null;
    const category: ReplyCategory | null = triage?.category ?? (OPT_OUT.test(said) ? "unsubscribe" : null);
    if (category && TRIAGE_KIND[category]) {
      await db.update(interactions).set({ kind: TRIAGE_KIND[category], meta: { sequenceId: e?.sequenceId, mailbox: box.email, triage: triage ?? { category } } }).where(eq(interactions.id, ins[0].id));
    }
    const [l] = await db.select({ firstName: leads.firstName, ownerId: leads.leadOwnerId }).from(leads).where(eq(leads.id, orig.leadId)).limit(1);
    const who = l?.firstName ?? "Lead";
    const from = seq?.name ?? "a sequence";
    if (category === "unsubscribe") {
      await optOut(db, orig.leadId, orig.toAddress, now);
      continue;
    }
    if (category === "not_interested") continue; // logged on the timeline; nothing to chase
    if (category === "not_now") {
      const due = triage?.revisitOn ? new Date(`${triage.revisitOn}T09:00:00Z`) : new Date(now.getTime() + 90 * DAY);
      await createTaskRecord(db, { title: `${who} said not now (${from}) — revisit`, leadId: orig.leadId, dueAt: due > now ? due : new Date(now.getTime() + 90 * DAY), ownerId: l?.ownerId ?? null, source: "auto" }, null);
      continue;
    }
    const title =
      category === "interested" || category === "meeting_request"
        ? `${who} is interested (${from}) — reply today with a time`
        : category === "question"
          ? `${who} asked a question (${from}) — answer today`
          : category === "referral"
            ? `${who} pointed you to someone else (${from}) — follow up`
            : `${who} replied to ${from} — follow up`;
    await autoCreateFollowUpTask(db, { title, leadId: orig.leadId, ownerId: l?.ownerId ?? null });
  }
  return rep;
}

/** Interaction kinds the triage writes (lib/data/replies.ts maps them to the Replies view). */
const TRIAGE_KIND: Partial<Record<ReplyCategory, string>> = { interested: "interested", meeting_request: "meeting_request", not_now: "not_now", not_interested: "not_interested", unsubscribe: "unsubscribed" };

/* ---------------------------------------------------------------- guards */

/** Mailboxes with `ramp` on (new cold inboxes) go 5 → 10 → 20 a day over their first nine days
 *  of sending, then their cap. `firstSentAt` undefined = ramp off (a rep's established mailbox).
 *  ponytail: counts calendar days since the first send, not sending days; fine for weekday-only use. */
export function effectiveCap(dailyLimit: number, firstSentAt: Date | null | undefined, now: Date): number {
  if (firstSentAt === undefined) return dailyLimit;
  const days = firstSentAt ? Math.floor((now.getTime() - firstSentAt.getTime()) / DAY) : 0;
  return Math.min(dailyLimit, days < 3 ? 5 : days < 6 ? 10 : days < 9 ? 20 : Infinity);
}

async function sequenceCounts(db: AnyPgDb, sequenceId: string, since?: Date): Promise<{ sent: number; bounced: number }> {
  const [r] = await db
    .select({ sent: sql<number>`count(*)::int`, bounced: sql<number>`count(*) filter (where ${outreachMessages.status} = 'bounced')::int` })
    .from(outreachMessages)
    .innerJoin(enrollments, eq(enrollments.id, outreachMessages.enrollmentId))
    .where(and(eq(enrollments.sequenceId, sequenceId), inArray(outreachMessages.status, ["sent", "bounced"]), sql`${outreachMessages.channel} <> 'task'`, ...(since ? [gte(outreachMessages.sentAt, since)] : [])));
  return r;
}

async function pauseSequence(db: AnyPgDb, id: string, reason: string) {
  await db.update(sequences).set({ status: "paused", pausedReason: reason, updatedAt: new Date() }).where(and(eq(sequences.id, id), eq(sequences.status, "active")));
}

const tooManyBounces = (c: { sent: number; bounced: number }) => c.sent >= BOUNCE_MIN_SENT && c.bounced / c.sent > BOUNCE_PAUSE;
const pctOf = (c: { sent: number; bounced: number }) => `${Math.round((c.bounced / c.sent) * 100)}%`;

/** After a bounce: pause the sequence (all time) or the mailbox (last 30 days) above the rate. */
async function bounceGuard(db: AnyPgDb, mailboxId: string | null, sequenceId: string | null, now: Date) {
  if (sequenceId) {
    const c = await sequenceCounts(db, sequenceId);
    if (tooManyBounces(c)) await pauseSequence(db, sequenceId, `${pctOf(c)} of its emails bounced — clean the list before resuming`);
  }
  if (mailboxId) {
    const [c] = await db
      .select({ sent: sql<number>`count(*)::int`, bounced: sql<number>`count(*) filter (where ${outreachMessages.status} = 'bounced')::int` })
      .from(outreachMessages)
      .where(and(eq(outreachMessages.mailboxId, mailboxId), inArray(outreachMessages.status, ["sent", "bounced"]), gte(outreachMessages.sentAt, new Date(now.getTime() - 30 * DAY))));
    if (tooManyBounces(c)) await db.update(mailboxes).set({ pausedReason: `${pctOf(c)} bounced in 30 days` }).where(and(eq(mailboxes.id, mailboxId), sql`${mailboxes.pausedReason} IS NULL`));
  }
}

const COMPANY_PAUSE = "company replied";

/** A human reply holds every other active enrolment at the same work-email domain, in every
 *  sequence, so a company hears from one thread at a time. Resume them from the sequence page. */
async function pauseColleagues(db: AnyPgDb, leadId: string, address: string | null): Promise<number> {
  const [l] = address ? [] : await db.select({ email: leads.email, verifiedEmail: leads.verifiedEmail }).from(leads).where(eq(leads.id, leadId)).limit(1);
  const domain = companyDomain(address ?? l?.verifiedEmail ?? l?.email);
  if (!domain) return 0;
  const res = await db.execute(sql`
    UPDATE enrollments e SET status = 'paused', stop_reason = ${`${COMPANY_PAUSE} (${domain})`}, lease_until = NULL
    FROM leads l
    WHERE l.id = e.lead_id AND e.status = 'active' AND e.lead_id <> ${leadId}
      AND split_part(lower(coalesce(l.verified_email, l.email, '')), '@', 2) = ${domain}
    RETURNING e.id`);
  return ((Array.isArray(res) ? res : (res as { rows: unknown[] }).rows) as unknown[]).length;
}

/** Suppress the address, flag the lead Do Not Contact, stop every live enrolment. Idempotent. */
async function optOut(db: AnyPgDb, leadId: string, address: string | null, now: Date) {
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  const email = lower(address ?? lead?.verifiedEmail ?? lead?.email) || null;
  if (email) await db.insert(suppressions).values({ value: email, kind: "email", reason: "unsubscribed" }).onConflictDoNothing();
  if (lead && !lead.doNotContact) await markLeadDoNotContact(db, lead.id);
  await db
    .update(enrollments)
    .set({ status: "unsubscribed", stopReason: "unsubscribed", finishedAt: now, nextRunAt: null, leaseUntil: null })
    .where(and(eq(enrollments.leadId, leadId), inArray(enrollments.status, ["active", "paused"])));
  return email;
}

/** Polls every connected mailbox for new mail and applies it. A mailbox whose token fails goes to
 *  "error" (its leads wait); others carry on. */
export async function syncMailboxes(db: AnyPgDb, deps: Pick<EngineDeps, "mailProvider" | "classifyReply">, now = new Date()): Promise<InboundReport & { mailboxes: number; errors: number }> {
  const boxes = await db.select().from(mailboxes).where(eq(mailboxes.status, "connected"));
  const total = { matched: 0, replies: 0, bounces: 0, autoReplies: 0, mailboxes: boxes.length, errors: 0 };
  for (const box of boxes) {
    try {
      const r = await deps.mailProvider(box.provider).poll(box, box.syncCursor);
      const rep = await applyInbound(db, box, r.messages, now, deps.classifyReply ?? null);
      for (const k of ["matched", "replies", "bounces", "autoReplies"] as const) total[k] += rep[k];
      await db.update(mailboxes).set({ syncCursor: r.cursor, lastSyncAt: now }).where(eq(mailboxes.id, box.id));
    } catch (e) {
      total.errors++;
      if (e instanceof MailboxAuthError) await db.update(mailboxes).set({ status: "error", lastError: e.message }).where(eq(mailboxes.id, box.id));
      else console.error(`outreach: polling ${box.email} failed`, e);
    }
  }
  return total;
}

/** An SMS/WhatsApp reply from a lead stops their stop-on-reply enrolments (called from the
 *  Twilio/Telnyx inbound webhooks). */
export async function stopOnTextReply(db: AnyPgDb, leadId: string, now = new Date()): Promise<number> {
  const live = await db
    .select({ id: enrollments.id, stopOnReply: sequences.stopOnReply })
    .from(enrollments)
    .innerJoin(sequences, eq(sequences.id, enrollments.sequenceId))
    .where(and(eq(enrollments.leadId, leadId), inArray(enrollments.status, ["active", "paused"])));
  const ids = live.filter((r) => r.stopOnReply).map((r) => r.id);
  if (ids.length) await db.update(enrollments).set({ status: "replied", stopReason: "replied by text", finishedAt: now, nextRunAt: null, leaseUntil: null }).where(inArray(enrollments.id, ids));
  return ids.length;
}

/* ---------------------------------------------------------------- tracking + unsubscribe */

export async function findByToken(db: AnyPgDb, token: string) {
  const [m] = await db.select().from(outreachMessages).where(eq(outreachMessages.trackingToken, token)).limit(1);
  return m ?? null;
}

export async function recordOpen(db: AnyPgDb, token: string, now = new Date()): Promise<void> {
  const m = await findByToken(db, token);
  if (!m) return;
  await db.update(outreachMessages).set({ openCount: sql`${outreachMessages.openCount} + 1`, openedAt: m.openedAt ?? now }).where(eq(outreachMessages.id, m.id));
  if (!m.openedAt) await db.insert(interactions).values({ leadId: m.leadId, channel: "email", direction: "inbound", kind: "opened", subject: m.subject, source: "engine", providerMessageId: `engine-open:${m.id}`, occurredAt: now }).onConflictDoNothing();
}

export async function recordClick(db: AnyPgDb, token: string, url: string, now = new Date()): Promise<void> {
  const m = await findByToken(db, token);
  if (!m) return;
  await db.update(outreachMessages).set({ clickCount: sql`${outreachMessages.clickCount} + 1`, clickedAt: m.clickedAt ?? now }).where(eq(outreachMessages.id, m.id));
  if (!m.clickedAt) await db.insert(interactions).values({ leadId: m.leadId, channel: "email", direction: "inbound", kind: "clicked", subject: m.subject, body: url, source: "engine", providerMessageId: `engine-click:${m.id}`, occurredAt: now }).onConflictDoNothing();
}

/** One-click unsubscribe: suppress the address, flag the lead Do Not Contact (which also pushes to
 *  lemlist when that's connected), stop every live enrolment. Idempotent. */
export async function unsubscribeByToken(db: AnyPgDb, token: string, now = new Date()): Promise<{ email: string | null } | null> {
  const m = await findByToken(db, token);
  if (!m) return null;
  const email = await optOut(db, m.leadId, m.toAddress, now);
  await db.insert(interactions).values({ leadId: m.leadId, channel: "email", direction: "inbound", kind: "unsubscribed", source: "engine", providerMessageId: `engine-unsub:${m.leadId}`, occurredAt: now }).onConflictDoNothing();
  return { email };
}

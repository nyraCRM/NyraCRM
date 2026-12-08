/* Checks the outreach engine (docs/outreach-engine.md) end to end on PGlite with fake mail and SMS
   providers — nothing is sent anywhere.

   Covers: enrolment refusals (DNC, lemlist, suppressed), the tick sending once per step (even when
   the enrolment is rewound), threading of follow-ups, sending window, transient retry reusing the
   message row, mailbox auth failure waiting instead of failing, replies/bounces/auto-replies,
   SMS + task steps, unsubscribe, and the tracking counters. Then the guards from docs/oxygen-gap.md:
   reply triage (and that a failing classifier still stops the sequence), company pause (not for
   freemail), not-now revisit tasks, opt-out phrases, first-touch pacing, the send ceiling, bounce
   auto-pause of mailbox and sequence (the paused mailbox is still polled) and the new-mailbox ramp.

   Run: npm run outreach:smoke */
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../lib/db/schema";
import { seedReference } from "../lib/db/seed";
import { enrollLeads, tick, applyInbound, syncMailboxes, unsubscribeByToken, recordOpen, recordClick, stopOnTextReply, effectiveCap, type EngineDeps } from "../lib/outreach/engine";
import type { ReplyClassifier } from "../lib/outreach/triage";
import { MailboxAuthError, TransientSendError, type MailProvider, type InboundMail } from "../lib/outreach/providers";
import { sign, verifySignature } from "../lib/outreach/crypto";

const { users, leads, leadStatuses, mailboxes, sequences, sequenceSteps, sequenceMailboxes, enrollments, outreachMessages, suppressions, interactions, tasks } = schema;

type Sent = Parameters<MailProvider["send"]>[1] & { threadId: string | null };
const sent: Sent[] = [];
let failNext: Error | null = null;
let noThread = false; // Graph often can't report a thread id right after sending
const fakeMail: MailProvider = {
  async send(_box, msg, opts) {
    if (failNext) {
      const e = failNext;
      failNext = null;
      throw e;
    }
    sent.push({ ...msg, threadId: opts.threadId ?? null });
    const n = sent.length;
    return { providerMessageId: `p${n}`, rfcMessageId: `<m${n}@test>`, threadId: noThread ? null : (opts.threadId ?? `t${n}`) };
  },
  async poll() {
    return { messages: pollQueue.splice(0), cursor: null };
  },
};
const texts: { channel: string; to: string; body: string }[] = [];
const pollQueue: InboundMail[] = [];

async function main() {
  process.env.CRON_SECRET = "smoke-secret";
  const db = drizzle(new PGlite(), { schema });
  await migrate(db, { migrationsFolder: "./drizzle" });
  await seedReference(db);
  const [status] = await db.select().from(leadStatuses).limit(1);
  const [user] = await db.insert(users).values({ name: "Rep", email: "rep@acme.test", role: "Manager" }).returning();
  const lead = async (firstName: string, extra: Partial<typeof leads.$inferInsert> = {}) =>
    (await db.insert(leads).values({ firstName, statusId: status.id, leadOwnerId: user.id, ...extra }).returning())[0];

  const ann = await lead("Ann", { email: "ann@buyer.test", customFields: { organisation: "Buyer Ltd" } });
  const bob = await lead("Bob", { email: "bob@buyer.test", doNotContact: true });
  const cat = await lead("Cat", { email: "cat@other.test", verifiedPhone: "+447911123456" });
  const dan = await lead("Dan", { email: "dan@lemlisted.test", lemlistCampaignId: "cam_1" });
  const eve = await lead("Eve", { email: "eve@blocked.test" });
  await db.insert(suppressions).values({ value: "blocked.test", kind: "domain", reason: "manual" });

  const [box] = await db.insert(mailboxes).values({ userId: user.id, provider: "fake", email: "rep@acme.test", displayName: "Rep", refreshTokenEnc: "x", minGapSeconds: 0 }).returning();
  const [seq] = await db
    .insert(sequences)
    .values({ name: "Intro", status: "active", timezone: "UTC", windowStart: "08:00", windowEnd: "18:00", sendDays: [1, 2, 3, 4, 5, 6, 7], trackOpens: true, trackClicks: true, ownerId: user.id })
    .returning();
  await db.insert(sequenceSteps).values([
    { sequenceId: seq.id, position: 1, type: "email", delayDays: 0, subject: "Hello {{company|there}}", body: "Hi {{firstName}}, see https://acme.test/x" },
    { sequenceId: seq.id, position: 2, type: "email", delayDays: 2, subject: "", body: "Bumping this, {{firstName}}." },
    { sequenceId: seq.id, position: 3, type: "sms", delayDays: 1, body: "Hi {{firstName}}, it's Rep." },
    { sequenceId: seq.id, position: 4, type: "linkedin", delayDays: 1 },
  ]);
  await db.insert(sequenceMailboxes).values({ sequenceId: seq.id, mailboxId: box.id });

  let clock = new Date("2026-11-02T09:00:00Z"); // a Monday, inside the window
  const deps: EngineDeps = {
    mailProvider: () => fakeMail,
    sms: async (channel, to, body) => {
      texts.push({ channel, to, body });
      return { id: `sms${texts.length}` };
    },
    baseUrl: "https://crm.test/",
    now: () => clock,
  };
  const enr = async (leadId: string) => (await db.select().from(enrollments).where(eq(enrollments.leadId, leadId)))[0];
  const runAt = async (iso: string) => {
    clock = new Date(iso);
    return tick(db, deps);
  };

  // ---- enrolment ---------------------------------------------------------------------------
  const out = await enrollLeads(db, seq.id, [ann.id, bob.id, cat.id, dan.id, eve.id], { actorId: user.id, now: clock });
  assert.equal(out.enrolled, 2);
  assert.deepEqual(out.skipped.map((s) => s.reason).sort(), ["Do Not Contact", "in an external campaign", "suppressed (unsubscribed or bounced)"].sort());
  const again = await enrollLeads(db, seq.id, [ann.id], { actorId: user.id, now: clock });
  assert.equal(again.enrolled, 0, "double enrolment");
  console.log("✓ enrolment refuses DNC, lemlist, suppressed domain and duplicates");

  // ---- step 1: email, once ------------------------------------------------------------------
  let r = await runAt("2026-11-02T09:30:00Z");
  assert.equal(r.sent, 2);
  assert.equal(sent.length, 2);
  const first = sent.find((s) => s.to === "ann@buyer.test")!;
  assert.equal(first.subject, "Hello Buyer Ltd");
  assert.ok(first.text.startsWith("Hi Ann"));
  assert.match(first.html, /\/api\/t\/c\//, "click tracking link missing");
  assert.match(first.html, /\/api\/t\/o\/.+\.gif/, "open pixel missing");
  assert.match(first.headers!["List-Unsubscribe"], /^<https:\/\/crm\.test\/api\/t\/u\//);
  assert.equal(first.headers!["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.equal((await enr(ann.id)).nextPosition, 2);
  r = await runAt("2026-11-02T09:31:00Z");
  assert.equal(r.claimed, 0, "follow-up ran early");
  // Rewind as if a crashed run left the enrolment behind: the step must not go out again.
  await db.update(enrollments).set({ nextPosition: 1, nextRunAt: clock }).where(eq(enrollments.leadId, ann.id));
  r = await runAt("2026-11-02T09:32:00Z");
  assert.equal(sent.length, 2, "step 1 was sent twice");
  assert.equal((await enr(ann.id)).nextPosition, 2);
  console.log("✓ step 1 sent once per lead, with tracking and List-Unsubscribe; rewind doesn't resend");

  // ---- step 2: threaded follow-up; window --------------------------------------------------
  r = await runAt("2026-11-04T20:00:00Z"); // due, but outside 08:00–18:00
  assert.equal(r.deferred, 2);
  assert.equal(sent.length, 2);
  assert.equal((await enr(ann.id)).nextRunAt!.toISOString(), "2026-11-05T08:00:00.000Z");
  failNext = new TransientSendError("Gmail 503");
  r = await runAt("2026-11-05T08:00:00Z");
  const annE = await enr(ann.id);
  const catE = await enr(cat.id);
  const retried = annE.attempts === 1 ? annE : catE;
  assert.equal(retried.attempts, 1, "transient failure wasn't retried later");
  assert.equal(retried.status, "active");
  r = await runAt("2026-11-05T09:00:00Z");
  assert.equal(sent.length, 4);
  const follow = sent.find((s, i) => i >= 2 && s.to === "ann@buyer.test")!;
  assert.equal(follow.subject, "Re: Hello Buyer Ltd");
  assert.equal(follow.inReplyTo, "<m1@test>".replace("1", String(sent.indexOf(first) + 1)));
  assert.equal(follow.threadId, `t${sent.indexOf(first) + 1}`);
  const rows = await db.select().from(outreachMessages).where(eq(outreachMessages.enrollmentId, retried.id));
  assert.equal(rows.length, 2, "retry created a second message row");
  console.log("✓ follow-up threads (Re:, In-Reply-To, threadId); window defers; transient retry reuses the row");

  // ---- reply from Ann stops her sequence ----------------------------------------------------
  const annFirst = (await db.select().from(outreachMessages).where(eq(outreachMessages.leadId, ann.id)))[0];
  const inbound = (over: Partial<InboundMail>): InboundMail => ({
    providerId: `in${Math.random()}`,
    threadId: annFirst.threadId,
    rfcMessageId: "<r1@buyer.test>",
    inReplyTo: null,
    references: [],
    from: "Ann <ann@buyer.test>",
    subject: "Re: Hello Buyer Ltd",
    text: "Sounds good",
    date: null,
    autoSubmitted: false,
    ...over,
  });
  let ir = await applyInbound(db, box, [inbound({ autoSubmitted: true, subject: "Out of office" })], clock);
  assert.equal(ir.autoReplies, 1);
  assert.equal((await enr(ann.id)).status, "active", "auto-reply stopped the sequence");
  const reply = inbound({ providerId: "reply-1" });
  ir = await applyInbound(db, box, [reply, reply], clock);
  assert.equal(ir.replies, 1, "reply counted twice");
  assert.equal((await enr(ann.id)).status, "replied");
  const annTasks = await db.select().from(tasks).where(eq(tasks.leadId, ann.id));
  assert.equal(annTasks.length, 1, "follow-up task missing");
  const replyRows = await db.select().from(interactions).where(eq(interactions.leadId, ann.id));
  assert.ok(replyRows.some((i) => i.kind === "reply" && i.source === "engine"));
  console.log("✓ reply stops the sequence, logs once, creates a follow-up task; auto-reply doesn't stop it");

  // ---- Cat: SMS then LinkedIn task, then complete -------------------------------------------
  r = await runAt("2026-11-06T12:00:00Z");
  assert.equal(texts.length, 1);
  assert.equal(texts[0].to, "+447911123456");
  assert.equal(texts[0].body, "Hi Cat, it's Rep.");
  r = await runAt("2026-11-07T13:00:00Z");
  assert.equal(r.completed + r.tasks, 1);
  const catTasks = await db.select().from(tasks).where(eq(tasks.leadId, cat.id));
  assert.ok(catTasks.some((t) => t.title.startsWith("LinkedIn: message Cat")), "LinkedIn task missing");
  assert.equal((await enr(cat.id)).status, "completed");
  assert.equal(await stopOnTextReply(db, cat.id), 0, "finished enrolment was touched");
  console.log("✓ SMS step sends via the injected sender; LinkedIn step becomes a task; sequence completes");

  // ---- mailbox auth failure waits; bounce suppresses ----------------------------------------
  const fay = await lead("Fay", { email: "fay@buyer.test" });
  await enrollLeads(db, seq.id, [fay.id], { actorId: user.id, now: clock });
  failNext = new MailboxAuthError("invalid_grant");
  await runAt("2026-11-09T09:00:00Z");
  assert.equal((await db.select().from(mailboxes).where(eq(mailboxes.id, box.id)))[0].status, "error");
  assert.equal((await enr(fay.id)).status, "active", "auth failure failed the lead");
  await db.update(mailboxes).set({ status: "connected" }).where(eq(mailboxes.id, box.id));
  await runAt("2026-11-09T10:01:00Z");
  const fayMsg = (await db.select().from(outreachMessages).where(eq(outreachMessages.leadId, fay.id)))[0];
  assert.equal(fayMsg.status, "sent");
  ir = await applyInbound(db, box, [inbound({ providerId: "b1", threadId: null, references: [fayMsg.rfcMessageId!], from: "MAILER-DAEMON@buyer.test", subject: "Undeliverable: Hello" })], clock);
  assert.equal(ir.bounces, 1);
  assert.equal((await enr(fay.id)).status, "bounced");
  assert.equal((await enrollLeads(db, seq.id, [fay.id], { actorId: user.id })).skipped[0]?.reason, "suppressed (unsubscribed or bounced)");
  console.log("✓ mailbox auth failure waits (mailbox → error); bounce stops and suppresses");

  // ---- tracking + unsubscribe ---------------------------------------------------------------
  await recordOpen(db, annFirst.trackingToken);
  await recordOpen(db, annFirst.trackingToken);
  await recordClick(db, annFirst.trackingToken, "https://acme.test/x");
  const tracked = (await db.select().from(outreachMessages).where(eq(outreachMessages.id, annFirst.id)))[0];
  assert.equal(tracked.openCount, 2);
  assert.equal(tracked.clickCount, 1);
  assert.ok(verifySignature(`u:${annFirst.trackingToken}`, sign(`u:${annFirst.trackingToken}`)));
  assert.ok(!verifySignature(`u:${annFirst.trackingToken}`, "forged"));
  const gus = await lead("Gus", { email: "Gus@Buyer.test" });
  await enrollLeads(db, seq.id, [gus.id], { actorId: user.id, now: clock });
  await runAt("2026-11-09T11:00:00Z");
  const gusMsg = (await db.select().from(outreachMessages).where(eq(outreachMessages.leadId, gus.id)))[0];
  const u = await unsubscribeByToken(db, gusMsg.trackingToken);
  assert.equal(u?.email, "gus@buyer.test");
  assert.equal((await enr(gus.id)).status, "unsubscribed");
  assert.equal((await db.select().from(leads).where(eq(leads.id, gus.id)))[0].doNotContact, true);
  assert.ok((await db.select().from(suppressions).where(eq(suppressions.value, "gus@buyer.test"))).length === 1);
  await unsubscribeByToken(db, gusMsg.trackingToken); // idempotent
  console.log("✓ opens/clicks counted; signatures verify; unsubscribe suppresses, flags DNC, stops");

  // ---- no thread id from the provider: follow-up still threads by Message-ID ---------------
  noThread = true;
  const hal = await lead("Hal", { email: "hal@nothread.test" });
  await enrollLeads(db, seq.id, [hal.id], { actorId: user.id, now: clock });
  await runAt("2026-11-09T13:00:00Z");
  const halFirst = sent[sent.length - 1];
  assert.equal(halFirst.to, "hal@nothread.test");
  await runAt("2026-11-11T14:00:00Z");
  const halFollow = sent[sent.length - 1];
  assert.notEqual(halFollow, halFirst, "follow-up didn't send");
  assert.equal(halFollow.subject, "Re: Hello there");
  assert.equal(halFollow.inReplyTo, `<m${sent.indexOf(halFirst) + 1}@test>`);
  assert.equal(halFollow.threadId, null);
  assert.equal((await enr(hal.id)).status, "active");
  noThread = false;
  console.log("✓ without a provider thread id, the follow-up still threads (Re:, In-Reply-To)");

  // ---- reply triage + company pause ---------------------------------------------------------
  const ivy = await lead("Ivy", { email: "ivy@corp.test" });
  const jon = await lead("Jon", { email: "jon@corp.test" });
  const kim = await lead("Kim", { email: "kim@gmail.com" });
  const lou = await lead("Lou", { email: "lou@gmail.com" });
  const max = await lead("Max", { email: "max@later.test" });
  await enrollLeads(db, seq.id, [ivy.id, jon.id, kim.id, lou.id, max.id], { actorId: user.id, now: clock });
  await runAt("2026-11-16T09:00:00Z");
  const firstMsg = async (leadId: string) => (await db.select().from(outreachMessages).where(eq(outreachMessages.leadId, leadId)))[0];
  const replyFrom = async (l: { id: string; email: string | null }, text: string, id: string): Promise<InboundMail> => ({
    providerId: id, threadId: null, rfcMessageId: `<${id}@x>`, inReplyTo: null, references: [(await firstMsg(l.id)).rfcMessageId!],
    from: l.email!, subject: "Re: Hello there", text, date: null, autoSubmitted: false,
  });
  const throwing: ReplyClassifier = async () => { throw new Error("API down"); };
  await applyInbound(db, box, [await replyFrom(kim, "Who is this?", "kim-1")], clock, throwing).catch(() => assert.fail("classifier error escaped"));
  assert.equal((await enr(kim.id)).status, "replied", "failing classifier kept the sequence going");
  assert.equal((await enr(lou.id)).status, "active", "a gmail reply paused another gmail lead");
  const fixed = (category: string, revisitOn: string | null = null): ReplyClassifier => async () => ({ category: category as never, revisitOn, summary: "" });
  await applyInbound(db, box, [await replyFrom(ivy, "Yes, let's talk Thursday", "ivy-1")], clock, fixed("interested"));
  const jonE = await enr(jon.id);
  assert.equal(jonE.status, "paused", "colleague at the same company kept receiving");
  assert.equal(jonE.stopReason, "company replied (corp.test)");
  const ivyReply = (await db.select().from(interactions).where(eq(interactions.leadId, ivy.id))).find((i) => i.direction === "inbound")!;
  assert.equal(ivyReply.kind, "interested");
  assert.ok((await db.select().from(tasks).where(eq(tasks.leadId, ivy.id))).some((t) => t.title.includes("is interested")), "interested task missing");
  await applyInbound(db, box, [await replyFrom(max, "Try me again in January", "max-1")], clock, fixed("not_now", "2027-01-15"));
  const maxTasks = await db.select().from(tasks).where(eq(tasks.leadId, max.id));
  assert.equal(maxTasks.length, 1);
  assert.equal(maxTasks[0].dueAt!.toISOString(), "2027-01-15T09:00:00.000Z", "not-now task not due on the revisit date");
  const quoted = await replyFrom(jon, "Sounds good, call me.\n\nOn Mon, 16 Nov 2026 at 09:00, Rep <rep@acme.test> wrote:\n> Hi Jon\n> Unsubscribe: https://crm.test/u/x", "jon-1");
  await applyInbound(db, box, [quoted], clock, null);
  assert.equal((await db.select().from(leads).where(eq(leads.id, jon.id)))[0].doNotContact, false, "our quoted unsubscribe footer read as an opt-out");
  await applyInbound(db, box, [await replyFrom(lou, "Please remove me from your list.", "lou-1")], clock, null);
  assert.equal((await db.select().from(leads).where(eq(leads.id, lou.id)))[0].doNotContact, true, "opt-out phrase didn't flag DNC");
  assert.equal((await db.select().from(suppressions).where(eq(suppressions.value, "lou@gmail.com"))).length, 1);
  assert.equal((await db.select().from(tasks).where(eq(tasks.leadId, lou.id))).length, 0, "opt-out created a task");
  console.log("✓ triage labels replies; failing classifier still stops; company pause skips freemail; not-now and opt-out handled (quoted footer ignored)");

  // ---- pacing, send ceiling, bounce auto-pause ----------------------------------------------
  const [bulk] = await db.insert(sequences).values({ name: "Bulk", status: "active", timezone: "UTC", windowStart: "08:00", windowEnd: "18:00", sendDays: [1, 2, 3, 4, 5, 6, 7], maxSends: 21, maxNewPerDay: 15, ownerId: user.id }).returning();
  await db.insert(sequenceSteps).values({ sequenceId: bulk.id, position: 1, type: "email", delayDays: 0, subject: "Hi", body: "Hi {{firstName}}" });
  await db.insert(sequenceMailboxes).values({ sequenceId: bulk.id, mailboxId: box.id });
  const bulkLeads = await Promise.all(Array.from({ length: 25 }, (_, i) => lead(`B${i}`, { email: `b@bulk${i}.test` })));
  await enrollLeads(db, bulk.id, bulkLeads.map((l) => l.id), { actorId: user.id, now: clock });
  const bulkSent = async () => (await db.select().from(outreachMessages).where(eq(outreachMessages.status, "sent"))).filter((m) => bulkLeads.some((l) => l.id === m.leadId)).length;
  await runAt("2026-11-23T09:00:00Z");
  assert.equal(await bulkSent(), 15, "new-per-day pacing not applied");
  await runAt("2026-11-24T09:30:00Z");
  assert.equal(await bulkSent(), 21, "send ceiling not applied");
  let [bulkSeq] = await db.select().from(sequences).where(eq(sequences.id, bulk.id));
  assert.equal(bulkSeq.status, "paused");
  assert.match(bulkSeq.pausedReason ?? "", /send ceiling/);
  const bulkMsgs = (await db.select().from(outreachMessages).where(eq(outreachMessages.status, "sent"))).filter((m) => bulkLeads.some((l) => l.id === m.leadId));
  const bounce = (m: (typeof bulkMsgs)[number], i: number): InboundMail => ({ providerId: `bb${i}`, threadId: null, rfcMessageId: null, inReplyTo: null, references: [m.rfcMessageId!], from: "MAILER-DAEMON@x.test", subject: "Undeliverable: Hi", text: "", date: null, autoSubmitted: false });
  await db.update(sequences).set({ status: "active", pausedReason: null, maxSends: null }).where(eq(sequences.id, bulk.id));
  await applyInbound(db, box, bulkMsgs.slice(0, 2).map(bounce), clock);
  assert.equal((await db.select().from(mailboxes).where(eq(mailboxes.id, box.id)))[0].pausedReason !== null, true, "mailbox not bounce-paused");
  await applyInbound(db, box, bulkMsgs.slice(2, 3).map(bounce), clock);
  [bulkSeq] = await db.select().from(sequences).where(eq(sequences.id, bulk.id));
  assert.equal(bulkSeq.status, "paused", "sequence not bounce-paused");
  assert.match(bulkSeq.pausedReason ?? "", /bounced/);
  pollQueue.push(await replyFrom(bulkLeads.find((l) => l.id === bulkMsgs[5].leadId)!, "Interested", "bulk-reply"));
  const polled = await syncMailboxes(db, { mailProvider: () => fakeMail }, clock);
  assert.equal(polled.replies, 1, "a bounce-paused mailbox stopped reading replies");
  console.log("✓ first touches paced per day; send ceiling pauses; bounce rate pauses mailbox and sequence; paused mailbox still polled");

  // ---- new-mailbox ramp ---------------------------------------------------------------------
  const t0 = new Date("2026-11-02T09:00:00Z");
  const at = (d: number) => new Date(t0.getTime() + d * 86_400_000);
  assert.equal(effectiveCap(50, undefined, t0), 50, "ramp applied to a mailbox with ramp off");
  assert.equal(effectiveCap(50, null, t0), 5);
  assert.equal(effectiveCap(50, t0, at(4)), 10);
  assert.equal(effectiveCap(50, t0, at(7)), 20);
  assert.equal(effectiveCap(50, t0, at(10)), 50);
  assert.equal(effectiveCap(3, t0, at(1)), 3);
  console.log("✓ new mailboxes ramp 5 → 10 → 20 before their own cap");

  console.log("\nAll outreach engine checks passed.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

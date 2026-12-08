import Link from "next/link";
import { notFound } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { Hero, Badge, Sep } from "@/components/crm/primitives";
import { SequenceHeaderActions, SettingsCard, StepsCard, MailboxPicker, EnrolmentsCard, STATUS_COLOUR } from "@/components/crm/outreach/SequenceEditor";
import { getSequenceDetail, listMailboxes } from "@/lib/outreach/data";
import { getCurrentUser } from "@/lib/auth/dal";
import { atLeast } from "@/lib/auth/rbac";
import { hasDb } from "@/lib/db/client";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sequence — Nyra" };
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "—");

export default async function SequencePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!hasDb() || !/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [d, boxes, me] = await Promise.all([getSequenceDetail(id), listMailboxes(), getCurrentUser().catch(() => null)]);
  if (!d) notFound();
  const roles = { member: Boolean(me && atLeast(me.role, "Member")), manager: Boolean(me && atLeast(me.role, "Manager")), admin: Boolean(me && atLeast(me.role, "Admin")) };
  const { seq, stats } = d;
  return (
    <>
      <Hero
        eyebrow={<><Link href="/o/outreach">Sequences</Link> <Sep /> <Badge txt={seq.status} c={STATUS_COLOUR[seq.status] ?? "#969696"} /></>}
        lead={seq.name}
        res={seq.status === "active" ? "sending." : seq.status === "paused" ? "paused." : seq.status === "archived" ? "archived." : "not started."}
        stats={`${stats.active} in it now · ${stats.enrolled} enrolled · ${stats.sent} emails sent · ${pct(stats.replied, stats.enrolled)} replied · ${pct(stats.bounced, stats.sent)} bounced`}
        actions={<SequenceHeaderActions id={seq.id} status={seq.status} roles={roles} />}
      />
      {seq.status === "paused" && seq.pausedReason && (
        <div className="note" style={{ marginTop: 0, marginBottom: 16 }}>
          <Icon name="pause" />
          <span>Paused by the engine: {seq.pausedReason}. Start sending again once that&apos;s dealt with.</span>
        </div>
      )}
      {seq.status === "draft" && (
        <div className="note" style={{ marginTop: 0, marginBottom: 16 }}>
          <Icon name="sparkles" />
          <span>Nothing is sent until someone presses Start sending. You can enrol leads before that; they wait.</span>
        </div>
      )}
      <div style={{ display: "grid", gap: 16 }}>
        <StepsCard
          id={seq.id}
          initial={d.steps.map((s) => ({ id: s.id, type: s.type as never, delayDays: s.delayDays, subject: s.subject, body: s.body, subjectB: s.subjectB, bodyB: s.bodyB, replyInThread: s.replyInThread, taskTitle: s.taskTitle }))}
          stats={d.stepStats}
          roles={roles}
        />
        <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))" }}>
          <SettingsCard
            id={seq.id}
            initial={{ name: seq.name, timezone: seq.timezone, windowStart: seq.windowStart, windowEnd: seq.windowEnd, sendDays: seq.sendDays, stopOnReply: seq.stopOnReply, trackOpens: seq.trackOpens, trackClicks: seq.trackClicks, maxSends: seq.maxSends, maxNewPerDay: seq.maxNewPerDay }}
            roles={roles}
          />
          <MailboxPicker id={seq.id} all={boxes.map((b) => ({ id: b.id, email: b.email, status: b.status, owner: b.owner }))} chosen={d.mailboxIds} roles={roles} />
        </div>
        <EnrolmentsCard rows={d.enrolls.map((e) => ({ ...e, nextRunAt: e.nextRunAt?.toISOString() ?? null }))} roles={roles} />
      </div>
    </>
  );
}

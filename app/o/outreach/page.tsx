import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { Hero, Badge } from "@/components/crm/primitives";
import { NewSequenceButton, RunNowButton } from "@/components/crm/outreach/Controls";
import { STATUS_COLOUR } from "@/components/crm/outreach/SequenceEditor";
import { listSequences } from "@/lib/outreach/data";
import { getCurrentUser } from "@/lib/auth/dal";
import { atLeast } from "@/lib/auth/rbac";
import { hasDb } from "@/lib/db/client";

/* GTM Engine's own sequences (docs/outreach-engine.md) — no lemlist needed. */

export const dynamic = "force-dynamic";
export const metadata = { title: "Sequences — Nyra" };
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "—");

export default async function OutreachPage() {
  const me = await getCurrentUser().catch(() => null);
  const member = Boolean(me && atLeast(me.role, "Member"));
  const manager = Boolean(me && atLeast(me.role, "Manager"));
  const rows = hasDb() ? await listSequences() : [];
  return (
    <>
      <Hero
        lead="Sequences"
        stats="Schedule outreach and rep tasks. Replies stop the sequence and are recorded on the lead."
        actions={
          <>
            {manager && <RunNowButton />}
            <Link className="pillbtn" href="/o/outreach/mailboxes"><Icon name="mail" />Sending accounts</Link>
            {member && <NewSequenceButton />}
          </>
        }
      />
      <div style={{ height: 20 }} />
      {!hasDb() ? (
        <div className="note" style={{ marginTop: 0 }}><Icon name="sparkles" /><span>Sequences need a database.</span></div>
      ) : rows.length === 0 ? (
        <div className="note" style={{ marginTop: 0 }}><Icon name="sparkles" /><span>No sequences yet. Create one to schedule outreach.</span></div>
      ) : (
        <div className="card">
          <div className="tablewrap">
            <table style={{ fontSize: 12.5 }}>
              <thead><tr><th>Sequence</th><th>Status</th><th>In it now</th><th>Enrolled</th><th>Sent</th><th>Opened</th><th>Clicked</th><th>Replied</th><th>Bounced</th></tr></thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id}>
                    <td><Link href={`/o/outreach/${s.id}`} style={{ fontWeight: 600 }}>{s.name}</Link></td>
                    <td><Badge txt={s.status} c={STATUS_COLOUR[s.status] ?? "#969696"} /></td>
                    <td>{s.stats.active}</td>
                    <td>{s.stats.enrolled}</td>
                    <td>{s.stats.sent}</td>
                    <td>{s.trackOpens ? pct(s.stats.opened, s.stats.sent) : "off"}</td>
                    <td>{s.trackClicks ? pct(s.stats.clicked, s.stats.sent) : "off"}</td>
                    <td>{pct(s.stats.replied, s.stats.enrolled)}</td>
                    <td>{pct(s.stats.bounced, s.stats.sent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

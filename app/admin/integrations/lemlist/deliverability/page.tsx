import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { Hero, Badge, Sep } from "@/components/crm/primitives";
import { LemwarmRow, AlertsCard, PicturesRow } from "@/components/crm/lemlist/Compliance";
import { requireAdmin } from "@/lib/auth/dal";
import { lemlistConfigured } from "@/lib/lemlist/client";
import { lemlistMessage } from "@/lib/lemlist/campaigns";
import { getTeam, getUser } from "@/lib/lemlist/team";
import { listIncidents, listWarmupErrors, getLemwarm, listAlerts, getSenderPictures } from "@/lib/lemlist/compliance";

/* Admin → Integrations → Lemlist → Deliverability (Phase 6 of docs/lemlist-parity.md): open incidents, lemwarm
   errors, lemwarm per mailbox, alert rules and sender pictures. Connecting or disconnecting a
   mailbox stays in lemlist on purpose — it means SMTP/IMAP passwords, which this app shouldn't
   handle. One lemlist call per mailbox for lemwarm and per member for pictures; lemlistFetch
   retries a 429. */

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Lemlist deliverability — Nyra" };

const settle = <T,>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v })).catch((e: unknown) => ({ ok: false as const, error: lemlistMessage(e) }));

export default async function DeliverabilityPage() {
  await requireAdmin();
  const back = <Link href="/admin/integrations/lemlist" className="pillbtn"><Icon name="arrowleft" />Lemlist</Link>;
  if (!lemlistConfigured()) return <Hero eyebrow={<>Integrations <Sep /> Lemlist</>} lead="Deliverability," res="not connected." actions={back} />;
  const roles = { canEdit: true, canManage: true, isAdmin: true };

  const [team, incidents, warmErrors, alerts] = await Promise.all([settle(getTeam()), settle(listIncidents("active")), settle(listWarmupErrors()), settle(listAlerts())]);
  const users = team.ok ? await Promise.all(team.v.userIds.map((id) => settle(getUser(id)))) : [];
  const members = users.flatMap((u) => (u.ok ? [u.v] : []));
  const mailboxes = members.flatMap((u) => u.mailboxes.map((m) => ({ ...m, userId: u.id })));
  const [warm, pictures] = await Promise.all([
    Promise.all(mailboxes.map((m) => settle(getLemwarm(m.id)))),
    Promise.all(members.map((u) => settle(getSenderPictures(u.id)))),
  ]);

  return (
    <>
      <Hero
        eyebrow={<>Integrations <Sep /> Lemlist <Sep /> deliverability</>}
        lead="Land in the inbox,"
        res="not the spam folder."
        stats="Incidents, warmup, alert rules and sender pictures for every lemlist mailbox. Connect or disconnect mailboxes in lemlist itself."
        actions={back}
      />
      <div style={{ height: 16 }} />
      <div className="card">
        <div className="card-h"><h3>Open incidents</h3><div className="r">{incidents.ok && <span className="chip">{incidents.v.length}</span>}</div></div>
        <div style={{ padding: "6px 18px 14px", fontSize: 12.5 }}>
          {!incidents.ok ? incidents.error : incidents.v.length === 0 ? <span style={{ color: "var(--t55)" }}>Nothing open.</span> : incidents.v.map((i) => (
            <div key={i.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--hair)", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <Badge txt={i.type.replace(/([A-Z])/g, " $1").toLowerCase()} c="#EF4444" />
              <b>{i.email}</b>
              <span style={{ color: "var(--t55)" }}>{i.message}</span>
              <span style={{ marginLeft: "auto", color: "var(--t55)" }}>{i.openedAt ? new Date(i.openedAt).toLocaleString() : ""}</span>
            </div>
          ))}
        </div>
      </div>
      {warmErrors.ok && warmErrors.v.length > 0 && (
        <>
          <div style={{ height: 16 }} />
          <div className="card">
            <div className="card-h"><h3>Warmup problems</h3></div>
            <div style={{ padding: "6px 18px 14px", fontSize: 12.5 }}>
              {warmErrors.v.map((e) => (
                <div key={`${e.mailboxId}-${e.title}`} style={{ padding: "8px 0", borderBottom: "1px solid var(--hair)" }}>
                  <b>{e.email}</b> — {e.title}
                  <div style={{ color: "var(--t55)" }}>{e.whatHappened} {e.whatToCheck && <>Check: {e.whatToCheck}</>}</div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
      <div style={{ height: 16 }} />
      <div className="card">
        <div className="card-h"><h3>Lemwarm</h3><div className="r"><span className="chip">{mailboxes.length} mailboxes</span></div></div>
        <div style={{ padding: "0 18px 10px" }}>
          {mailboxes.length === 0 && <div style={{ padding: "10px 0", fontSize: 12.5, color: "var(--t55)" }}>No mailboxes found.</div>}
          {mailboxes.map((m, i) => {
            const w = warm[i];
            return <LemwarmRow key={m.id} mailboxId={m.id} email={m.email} settings={w.ok ? w.v : null} error={w.ok ? undefined : w.error} roles={roles} />;
          })}
        </div>
      </div>
      <div style={{ height: 16 }} />
      {alerts.ok ? <AlertsCard alerts={alerts.v} roles={roles} /> : <div className="note"><Icon name="sparkles" /><span>Couldn&apos;t load alerts: {alerts.error}</span></div>}
      <div style={{ height: 16 }} />
      <div className="card">
        <div className="card-h"><h3>Sender pictures</h3></div>
        <div style={{ padding: "0 18px 10px" }}>
          {members.map((u, i) => {
            const p = pictures[i];
            return p.ok ? <PicturesRow key={u.id} email={u.email} status={p.v} roles={roles} /> : <div key={u.id} style={{ padding: "10px 0", fontSize: 12.5 }}>{u.email}: {p.error}</div>;
          })}
        </div>
      </div>
      <div style={{ height: 24 }} />
    </>
  );
}

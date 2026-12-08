import Link from "next/link";
import { Icon, LemlistMark, LEMLIST_URL } from "@/components/crm/icons";
import { Hero, Badge, Sep } from "@/components/crm/primitives";
import { LinkedinLimitsButton, WebhooksCard } from "@/components/crm/lemlist/LemlistSettings";
import { requireAdmin } from "@/lib/auth/dal";
import { lemlistConfigured } from "@/lib/lemlist/client";
import { lemlistMessage } from "@/lib/lemlist/campaigns";
import { getTeam, getCredits, getUser, getUserChannels, listHooks, type LemlistUser } from "@/lib/lemlist/team";

/* Admin → Integrations → Lemlist (Phase 1 of docs/lemlist-parity.md): the connected workspace — credits, every
   sender with their mailboxes, LinkedIn status and limits, and the
   webhooks lemlist delivers to. One call per team member for their profile, run together; teams
   past ~15 members would brush the 20-per-2-seconds limit, which lemlistFetch retries. */

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Lemlist — Nyra" };

const settle = <T,>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v })).catch((e: unknown) => ({ ok: false as const, error: lemlistMessage(e) }));

function Note({ children }: { children: React.ReactNode }) {
  return (
    <div className="note" style={{ marginTop: 16 }}>
      <Icon name="sparkles" />
      <span>{children}</span>
    </div>
  );
}

const mailboxColor: Record<string, string> = { CONNECTED: "#3DD680", ERROR: "#EF4444", DISCONNECTED: "#E6B800" };

export default async function LemlistSettingsPage() {
  await requireAdmin();
  const back = (
    <Link href="/admin/integrations" className="pillbtn">
      <Icon name="arrowleft" />
      Integrations
    </Link>
  );
  if (!lemlistConfigured()) {
    return (
      <>
        <Hero eyebrow={<>Integrations <Sep /> Lemlist</>} lead="Lemlist," res="not connected yet." actions={back} />
        <Note>Set <code>LEMLIST_API_KEY</code> on this deployment to connect Lemlist. Set <code>LEMLIST_LEAD_OWNER_EMAIL</code> to assign new imports to a specific CRM user.</Note>
      </>
    );
  }


  const [team, credits, channels, hooks] = await Promise.all([
    settle(getTeam()),
    settle(getCredits()),
    settle(getUserChannels()),
    settle(listHooks()),
  ]);
  const users: { id: string; user: LemlistUser | null; error?: string }[] = team.ok
    ? await Promise.all(
        team.v.userIds.map(async (id) => {
          const r = await settle(getUser(id));
          return r.ok ? { id, user: r.v } : { id, user: null, error: r.error };
        })
      )
    : [];
  const mailboxes = users.flatMap((u) => u.user?.mailboxes ?? []);

  return (
    <>
      <Hero
        eyebrow={<>Integrations <Sep /> Lemlist</>}
        lead={team.ok ? team.v.name : "Lemlist"}
        res="wired in."
        stats={channels.ok && channels.v.plan ? `Plan: ${channels.v.plan}` : "The Lemlist workspace this CRM sends through."}
        actions={
          <>
            {back}
            <Link href="/admin/integrations/lemlist/deliverability" className="pillbtn"><Icon name="mail" />Deliverability</Link>
            <Link href="/admin/integrations/lemlist/unsubscribes" className="pillbtn"><Icon name="x" />Unsubscribes</Link>
            <Link href="/admin/integrations/lemlist/enrichment" className="pillbtn"><Icon name="sparkles" />Enrichment</Link>
            <a className="pillbtn" href={LEMLIST_URL} target="_blank" rel="noopener"><LemlistMark size={14} />Open in Lemlist</a>
          </>
        }
      />
      {!team.ok && <Note>Couldn&apos;t load the team: {team.error}</Note>}

      <div className="kpis" style={{ marginTop: 16 }}>
        {[
          { l: "Credits left", v: credits.ok ? credits.v.total : "—", m: credits.ok ? `${credits.v.subscription} plan · ${credits.v.paid} bought · ${credits.v.gifted} gifted` : credits.error, a: "var(--p)", i: "bolt" },
          { l: "Team members", v: team.ok ? team.v.userIds.length : "—", m: "in the Lemlist workspace", a: "var(--blue)", i: "users" },
          { l: "Mailboxes", v: mailboxes.length, m: `${mailboxes.filter((m) => m.status !== "CONNECTED").length} need attention`, a: "var(--mint)", i: "mail" },
          { l: "Webhooks", v: hooks.ok ? hooks.v.length : "—", m: "of 200 allowed", a: "var(--pk)", i: "link" },
        ].map((k) => (
          <div className="kpi" key={k.l} style={{ "--accent": k.a } as React.CSSProperties}>
            <div className="kpi-top">
              <span className="kpi-l">{k.l}</span>
              <span className="kpi-ic"><Icon name={k.i} /></span>
            </div>
            <div className="kpi-v">{k.v}</div>
            <div className="kpi-m">{k.m}</div>
          </div>
        ))}
      </div>

      <div style={{ height: 16 }} />
      <div className="card">
        <div className="card-h">
          <h3>Senders</h3>
          <div className="r"><span className="chip">{users.length} members</span></div>
        </div>
        {users.map(({ id, user, error }) => (
          <div key={id} style={{ padding: "12px 18px", borderBottom: "1px solid var(--hair)" }}>
            {!user ? (
              <div style={{ fontSize: 12.5, color: "var(--t55)" }}>{id}: {error}</div>
            ) : (
              <>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <span style={{ fontWeight: 600, fontSize: 13 }}>{user.email}</span>
                  {user.role && <span className="chip">{user.role}</span>}
                  <Badge txt={user.linkedin.connected ? "LinkedIn connected" : "LinkedIn not connected"} c={user.linkedin.connected ? "#1A8AF6" : "#969696"} />
                  <span style={{ marginLeft: "auto" }}>
                    <LinkedinLimitsButton userId={user.id} email={user.email} limits={user.linkedin.limits} canEdit />
                  </span>
                </div>
                {user.mailboxes.length > 0 && (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                    {user.mailboxes.map((m) => (
                      <Badge
                        key={m.id}
                        txt={`${m.email} · ${m.status.toLowerCase()}${m.dailyLimit ? ` · ${m.dailyLimit}/day` : ""}${m.lemwarm ? " · lemwarm" : ""}`}
                        c={mailboxColor[m.status] ?? "#969696"}
                      />
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        ))}
        {users.length === 0 && <div style={{ padding: "12px 18px", fontSize: 12.5, color: "var(--t55)" }}>No team members found.</div>}
      </div>

      <div style={{ height: 16 }} />
      {hooks.ok ? (
        <WebhooksCard hooks={hooks.v} isAdmin secretSet={Boolean(process.env.LEMLIST_WEBHOOK_SECRET)} />
      ) : (
        <Note>Couldn&apos;t load webhooks: {hooks.error}</Note>
      )}

      {channels.ok && (
        <>
          <div style={{ height: 16 }} />
          <div className="card">
            <div className="card-h"><h3>API key&apos;s own channels</h3></div>
            <div style={{ padding: "10px 18px 14px", fontSize: 12.5, lineHeight: 1.8 }}>
              <div>Email: {channels.v.email.connected ? channels.v.email.accounts.map((a) => `${a.email} (${a.provider})`).join(", ") || "connected" : "not connected"}</div>
              <div>LinkedIn: {channels.v.linkedin.connected ? "connected" : "not connected"}</div>
              <div>
                WhatsApp: {channels.v.whatsapp.connected ? channels.v.whatsapp.accounts.map((a) => a.label || a.phoneNumber).join(", ") || "connected" : "not connected"}
                {!channels.v.whatsapp.addonActive && " · add-on inactive"}
              </div>
            </div>
          </div>
        </>
      )}
      <div style={{ height: 24 }} />
    </>
  );
}

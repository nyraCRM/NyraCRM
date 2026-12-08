import { Icon, LemlistMark, LEMLIST_URL } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import { AgentsCard, SignalsFeed } from "@/components/crm/lemlist/Prospecting";
import { getCurrentUser } from "@/lib/auth/dal";
import { atLeast } from "@/lib/auth/rbac";
import { lemlistConfigured } from "@/lib/lemlist/client";
import { lemlistMessage } from "@/lib/lemlist/campaigns";
import { listAgents, listSignalTypes, listSignals } from "@/lib/lemlist/prospecting";

/* Signals (Phase 8 of docs/lemlist-parity.md): lemlist Signal Agents (hiring, funding, job changes,
   website visits, …) and the signals they find, to handle or ignore here. Agents feed campaigns
   through the "Signal triggers" card on a campaign page. */

export const dynamic = "force-dynamic";
export const metadata = { title: "Signals — Nyra" };

export default async function SignalsPage({ searchParams }: { searchParams: Promise<{ agent?: string }> }) {
  if (!lemlistConfigured()) return <Hero eyebrow={<>Signals <Sep /> lemlist</>} lead="Signals," res="not connected." />;
  const sp = await searchParams;
  const me = await getCurrentUser().catch(() => null);
  const roles = { canEdit: Boolean(me && atLeast(me.role, "Member")), canManage: Boolean(me && atLeast(me.role, "Manager")), isAdmin: Boolean(me && atLeast(me.role, "Admin")) };
  const [agents, types, signals] = await Promise.all([
    listAgents().then((v) => ({ ok: true as const, v })).catch((e: unknown) => ({ ok: false as const, error: lemlistMessage(e) })),
    listSignalTypes().catch(() => []),
    listSignals({ agentId: sp.agent }).catch(() => []),
  ]);
  return (
    <>
      <Hero
        eyebrow={<>Signals <Sep /> lemlist</>}
        lead="Reach out when"
        res="something just changed."
        stats="Hiring, funding, job changes, website visits and more, picked up by lemlist Signal Agents."
        actions={<a className="pillbtn" href={LEMLIST_URL} target="_blank" rel="noopener"><LemlistMark size={14} />Open in Lemlist</a>}
      />
      <div style={{ height: 16 }} />
      {agents.ok ? <AgentsCard agents={agents.v} types={types} roles={roles} /> : <div className="note"><Icon name="sparkles" /><span>{agents.error}</span></div>}
      <div style={{ height: 16 }} />
      <SignalsFeed signals={signals} roles={roles} />
      <div style={{ height: 24 }} />
    </>
  );
}

import { Icon, LemlistMark, LEMLIST_URL } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import { ProspectSearch, EnrichPerson } from "@/components/crm/lemlist/Prospecting";
import { Card } from "@/components/crm/lemlist/ui";
import { getCurrentUser } from "@/lib/auth/dal";
import { atLeast } from "@/lib/auth/rbac";
import { lemlistConfigured } from "@/lib/lemlist/client";
import { listSavedSearches, listPersonas } from "@/lib/lemlist/prospecting";
import { getCredits } from "@/lib/lemlist/team";

/* Prospecting (Phase 8 of docs/lemlist-parity.md): search lemlist's People and Companies database,
   save searches and personas, copy people into lemlist or this CRM, and enrich — every credit spend
   behind a confirmation that shows the credits left. */

export const dynamic = "force-dynamic";
export const metadata = { title: "Prospect — Nyra" };

export default async function ProspectPage() {
  if (!lemlistConfigured()) {
    return (
      <>
        <Hero eyebrow={<>Prospect <Sep /> lemlist database</>} lead="Prospecting," res="not connected." />
        <div className="note"><Icon name="sparkles" /><span>Set <code>LEMLIST_API_KEY</code> to search lemlist&apos;s people database here.</span></div>
      </>
    );
  }
  const me = await getCurrentUser().catch(() => null);
  const roles = { canEdit: Boolean(me && atLeast(me.role, "Member")), canManage: Boolean(me && atLeast(me.role, "Manager")), isAdmin: Boolean(me && atLeast(me.role, "Admin")) };
  const [saved, personas, credits] = await Promise.all([listSavedSearches().catch(() => []), listPersonas().catch(() => []), getCredits().then((c) => c.total).catch(() => null)]);
  return (
    <>
      <Hero
        eyebrow={<>Prospect <Sep /> lemlist database</>}
        lead="Find the right people,"
        res="before anyone else does."
        stats={credits != null ? `${credits.toLocaleString()} lemlist credits left — searching is free; finding emails, phones and buying committees spends credits.` : "Searching is free; finding emails, phones and buying committees spends lemlist credits."}
        actions={<a className="pillbtn" href={LEMLIST_URL} target="_blank" rel="noopener"><LemlistMark size={14} />Open in Lemlist</a>}
      />
      <div style={{ height: 16 }} />
      <ProspectSearch saved={saved} personas={personas} roles={roles} />
      <div style={{ height: 16 }} />
      <Card title="Enrich one person">
        <EnrichPerson roles={roles} />
      </Card>
      <div style={{ height: 24 }} />
    </>
  );
}

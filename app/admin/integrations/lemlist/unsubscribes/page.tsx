import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import { UnsubscribeTools } from "@/components/crm/lemlist/Compliance";
import { requireAdmin } from "@/lib/auth/dal";
import { lemlistConfigured } from "@/lib/lemlist/client";
import { lemlistMessage } from "@/lib/lemlist/campaigns";
import { listUnsubscribed } from "@/lib/lemlist/compliance";

/* Admin → Integrations → Lemlist → Unsubscribes (Phase 6 of docs/lemlist-parity.md): lemlist's team-wide list of
   emails, domains, LinkedIn URLs and phone numbers no campaign may contact. A lead flagged Do Not
   Contact in this CRM lands here automatically (lib/db/leads-write.ts's markLeadDoNotContact). */

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Lemlist unsubscribes — Nyra" };

export default async function UnsubscribesPage({ searchParams }: { searchParams: Promise<{ offset?: string }> }) {
  const offset = Math.max(0, Number((await searchParams).offset) || 0);
  await requireAdmin();
  const back = <Link href="/admin/integrations/lemlist" className="pillbtn"><Icon name="arrowleft" />Lemlist</Link>;
  if (!lemlistConfigured()) return <Hero eyebrow={<>Integrations <Sep /> Lemlist</>} lead="Unsubscribes," res="not connected." actions={back} />;
  const roles = { canEdit: true, canManage: true, isAdmin: true };
  const rows = await listUnsubscribed(offset, 100).then((v) => ({ ok: true as const, v })).catch((e: unknown) => ({ ok: false as const, error: lemlistMessage(e) }));
  return (
    <>
      <Hero
        eyebrow={<>Integrations <Sep /> Lemlist <Sep /> unsubscribes</>}
        lead="Nobody on this list"
        res="hears from us."
        stats="Emails, domains, LinkedIn URLs and phone numbers lemlist will never contact. Leads marked Do Not Contact here are added automatically."
        actions={
          <>
            {back}
            {roles.isAdmin && <a className="pillbtn" href="/api/lemlist/unsubscribes?kind=variables"><Icon name="download" />Export CSV</a>}
          </>
        }
      />
      <div style={{ height: 16 }} />
      {rows.ok ? (
        <>
          <UnsubscribeTools rows={rows.v} roles={roles} />
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            {offset > 0 && <Link className="pillbtn" href={`?offset=${Math.max(0, offset - 100)}`}>Previous</Link>}
            {rows.v.length === 100 && <Link className="pillbtn" href={`?offset=${offset + 100}`}>Next</Link>}
          </div>
        </>
      ) : (
        <div className="note"><Icon name="sparkles" /><span>Couldn&apos;t load the list: {rows.error}</span></div>
      )}
      <div style={{ height: 24 }} />
    </>
  );
}

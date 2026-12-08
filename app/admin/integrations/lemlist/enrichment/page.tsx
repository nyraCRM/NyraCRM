import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import { WaterfallsCard } from "@/components/crm/lemlist/Prospecting";
import { requireAdmin } from "@/lib/auth/dal";
import { lemlistConfigured } from "@/lib/lemlist/client";
import { listWaterfalls, listProviders } from "@/lib/lemlist/prospecting";

/* Admin → Integrations → Lemlist → Enrichment (Phase 8 of docs/lemlist-parity.md): which providers lemlist
   tries, in what order, for emails and phones. Changing it is Admin; connecting a provider's own
   API key stays in lemlist so the key never passes through this app. */

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Lemlist enrichment — Nyra" };

export default async function EnrichmentSettingsPage() {
  await requireAdmin();
  const back = <Link href="/admin/integrations/lemlist" className="pillbtn"><Icon name="arrowleft" />Lemlist</Link>;
  if (!lemlistConfigured()) return <Hero eyebrow={<>Integrations <Sep /> Lemlist</>} lead="Enrichment," res="not connected." actions={back} />;
  const roles = { canEdit: true, canManage: true, isAdmin: true };
  const [waterfalls, email, phone] = await Promise.all([listWaterfalls().catch(() => []), listProviders("email").catch(() => []), listProviders("phone").catch(() => [])]);
  const providers = [...new Map([...email, ...phone].map((p) => [p.id, p])).values()];
  return (
    <>
      <Hero eyebrow={<>Integrations <Sep /> Lemlist <Sep /> enrichment</>} lead="Who lemlist asks," res="and in what order." stats="Email and phone waterfalls: lemlist tries each provider in turn until one finds an answer." actions={back} />
      <div style={{ height: 16 }} />
      <WaterfallsCard waterfalls={waterfalls} providers={providers} roles={roles} />
    </>
  );
}

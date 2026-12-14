import Link from "next/link";
import { eq } from "drizzle-orm";
import { requireUser } from "@/lib/auth/dal";
import { canWrite, isAdmin } from "@/lib/auth/rbac";
import { hasDb } from "@/lib/db/client";
import { getDb } from "@/lib/db/client";
import { integrationApprovals, userIntegrationConnections } from "@/lib/db/schema";
import { providers } from "@/lib/integrations/providers";
import { ProviderTile } from "@/components/crm/integrations/ProviderTile";
import { credentialStatus } from "@/lib/integrations/credentials";
import "./style.css";
export const dynamic = "force-dynamic";
export const metadata = { title: "Integrations — Nyra" };
export default async function IntegrationsPage() {
  const user = await requireUser();
  const [approvals, connections] = hasDb() && !user.demo ? await Promise.all([
    getDb().select().from(integrationApprovals),
    getDb().select({ provider: userIntegrationConnections.provider }).from(userIntegrationConnections).where(eq(userIntegrationConnections.userId, user.id)),
  ]) : [[], []];
  const [treg, prospeo] = await Promise.all([credentialStatus("TREG_KEY"), credentialStatus("PROSPEO_KEY")]);
  return <main className="integrations-page">
    <header className="integrations-heading"><div><h1>Integrations</h1><p>Connect your sales tools to your Nyra workspace.</p></div>{isAdmin(user.role) && <Link className="pillbtn" href="/admin/integrations">Workspace settings</Link>}</header>
    <p className="integrations-intro">An admin approves each provider for the workspace. Once approved, connect your own account with its API key.</p>
    {user.demo && <p>Connect a database and enable authentication to manage integrations.</p>}
    <div className="integrations-grid">{providers.map(provider => <ProviderTile key={provider.id} provider={provider} approved={approvals.some(a => a.provider === provider.id && a.approved)} connected={connections.some(c => c.provider === provider.id)} admin={isAdmin(user.role) && !user.demo} canConnect={canWrite(user.role) && !user.demo} />)}</div>
    <section className="integrations-enrichment" aria-labelledby="enrichment-integrations">
      <h2 id="enrichment-integrations">Lead enrichment</h2>
      <p>These connections use a shared workspace key managed by an admin.</p>
      <div className="integrations-grid">{[
        { name: "Treg", domain: "treg.to", description: "Enrich leads and contacts through Treg’s Prospeo route.", status: treg },
        { name: "Prospeo", domain: "prospeo.io", description: "Enrich leads and contacts directly with Prospeo.", status: prospeo },
      ].map(provider => <article className="card integration-tile" key={provider.name}>
        <div className="integration-tile-top">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`https://www.google.com/s2/favicons?domain=${provider.domain}&sz=128`} width="44" height="44" alt="" />
          <span className="integration-status">{provider.status === "missing" ? "Not configured" : "Key configured"}</span>
        </div>
        <h3>{provider.name}</h3><p>{provider.description}</p>
        {isAdmin(user.role) && <Link className="pillbtn" href="/admin/integrations">Manage workspace key</Link>}
      </article>)}</div>
    </section>
  </main>;
}

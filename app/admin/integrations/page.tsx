import type { ReactNode } from "react";
import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { Badge, Hero } from "@/components/crm/primitives";
import { requireAdmin } from "@/lib/auth/dal";
import { integrations } from "@/lib/integrations/catalog";
import { credentialStatus } from "@/lib/integrations/credentials";
import { CredentialForm } from "@/components/crm/integrations/CredentialForm";

export const metadata = { title: "Admin · Integrations — Nyra" };
export const dynamic = "force-dynamic";

const connectionMethods = [
  { title: "MCP", description: "Issue agent keys with read or write access.", href: "/admin/agents", action: "Manage keys" },
  { title: "Inbound lead API", description: "Receive leads from forms and external tools.", href: "/o/docs#lead-webhook", action: "Read API docs" },
  { title: "Webhooks", description: "Manage inbound tokens and signed outbound webhooks.", href: "/admin/integrations/webhooks", action: "Manage webhooks" },
];

export default async function AdminIntegrationsPage() {
  await requireAdmin();

  const [prospeoStatus, tregStatus, xeStatus, lushaStatus, pdlStatus, floqerStatus, supermemoryStatus] = await Promise.all([credentialStatus("PROSPEO_KEY"), credentialStatus("TREG_KEY"), credentialStatus("XE_API_KEY"), credentialStatus("LUSHA_API_KEY"), credentialStatus("PDL_KEY"), credentialStatus("FLOQER_API_KEY"), credentialStatus("SUPERMEMORY_API_KEY")]);
  const groups = new Map<string, ReactNode[]>();
  function add(vendor: string, row: ReactNode) {
    const rows = groups.get(vendor) ?? [];
    rows.push(row);
    groups.set(vendor, rows);
  }

  for (const integration of integrations.filter(({ id }) => id !== "lemlist" && id !== "gojiberry")) {
    const connected = integration.connected();
    add(integration.vendor,
      <div className="assoc" key={integration.id} style={{ flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 180px" }}>
          <strong>{integration.name === integration.vendor ? "Workspace connection" : integration.name}</strong>
          <div style={{ fontSize: 12, color: "var(--t55)" }}>{integration.description}</div>
        </div>
        <Badge txt={connected ? "Connected" : "Not connected"} c={connected ? "#3DD680" : "#E6B800"} />
        {connected && integration.pages.map((page) => <Link key={page.href} href={page.href} className="pillbtn">{page.label}</Link>)}
        <Link href={integration.settingsHref} className="pillbtn">{connected ? "Manage" : "Set up"}</Link>
      </div>
    );
  }
  add("Anthropic", <ServiceStatus key="ask-nyra" name="Ask Nyra" description="Send questions and permitted record details to Claude for read-only answers." status={await credentialStatus("ASK_NYRA_API_KEY")} credential="ASK_NYRA_API_KEY" />);
  add("Supermemory", <ServiceStatus key="supermemory" name="Memory sync" description="Mirror leads, deals, accounts, contacts and manual timeline entries to Supermemory via the API." status={supermemoryStatus} credential="SUPERMEMORY_API_KEY" />);
  add("Prospeo", <ServiceStatus key="enrichment" name="Lead enrichment" description="Enrich contact and company details." status={prospeoStatus} credential="PROSPEO_KEY" />);
  add("Treg", <ServiceStatus key="enrichment" name="Person enrichment" description="Use Treg's Prospeo person enrichment route." status={tregStatus} credential="TREG_KEY" />);
  add("Lusha", <ServiceStatus key="enrichment" name="Lead enrichment" description="Enrich contact details." status={lushaStatus} credential="LUSHA_API_KEY" />);
  add("People Data Labs", <ServiceStatus key="enrichment" name="Company enrichment" description="Enrich company details." status={pdlStatus} credential="PDL_KEY" />);
  add("Floqer", <ServiceStatus key="enrichment" name="Lead enrichment" description="Enrich leads from LinkedIn." status={floqerStatus} credential="FLOQER_API_KEY" />);
  add("Xe", <ServiceStatus key="exchange" name="Exchange rates" description="Convert currencies for Deals." status={xeStatus} credential="XE_API_KEY" />);
  for (const [vendor, service] of [["Google", "Gmail"], ["Microsoft", "Microsoft 365"]]) {
    add(vendor, <div className="assoc" key={service}>
      <span className="vlogo" style={{ background: "var(--blue)" }}><Icon name="mail" /></span>
      <div style={{ flex: 1 }}>
        <strong>{service}</strong>
        <div style={{ fontSize: 12, color: "var(--t55)" }}>Sending accounts for local sequences.</div>
      </div>
      <Link href="/o/outreach/mailboxes" className="pillbtn">Manage</Link>
    </div>);
  }
  for (const method of connectionMethods) {
    add("Nyra", <div className="assoc" key={method.href}>
      <div style={{ flex: 1 }}>
        <strong>{method.title}</strong>
        <div style={{ fontSize: 12, color: "var(--t55)" }}>{method.description}</div>
      </div>
      <Link href={method.href} className="pillbtn">{method.action}</Link>
    </div>);
  }

  return (
    <>
      <Hero lead="Integrations" stats="Manage workspace connections by vendor." />
      {Array.from(groups).sort(([a], [b]) => a.localeCompare(b)).map(([vendor, rows]) => (
        <section className="card" key={vendor} style={{ marginTop: 16 }}>
          <div className="card-h"><h3>{vendor}</h3></div>
          {rows}
        </section>
      ))}
    </>
  );
}

function ServiceStatus({ name, description, status, credential }: { name: string; description: string; status: "admin" | "environment" | "missing"; credential: string }) {
  return <>
    <div className="assoc">
      <span className="vlogo" style={{ background: "var(--blue)" }}><Icon name="link" /></span>
      <div style={{ flex: 1 }}><div style={{ fontWeight: 600 }}>{name}</div><div style={{ fontSize: 12, color: "var(--t55)" }}>{description}</div></div>
      <Badge txt={status === "missing" ? "Not configured" : "Configured"} c={status === "missing" ? "#E6B800" : "#3DD680"} />
    </div>
    <CredentialForm name={credential} status={status} />
  </>;
}

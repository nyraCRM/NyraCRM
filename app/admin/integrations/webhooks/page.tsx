import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { Hero } from "@/components/crm/primitives";
import WebhookTokensAdmin from "@/components/admin/WebhookTokensAdmin";
import OutboundWebhooksAdmin from "@/components/admin/OutboundWebhooksAdmin";
import { authEnabled } from "@/lib/auth/config";
import { requireAdmin } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { listWebhookTokens } from "@/lib/webhooks/tokens";
import { listOutboundWebhooks, EVENT_NAMES } from "@/lib/webhooks/outbound";

export const metadata = { title: "Admin · Webhooks — Nyra" };
export const dynamic = "force-dynamic";

export default async function AdminWebhooksPage() {
  const back = <Link href="/admin/integrations" className="pillbtn">Back to integrations</Link>;
  if (!authEnabled()) {
    return (
      <>
        <Hero
          lead="Webhooks"
          actions={back}
          stats="Issue a token, POST a lead from anywhere. Available once the workspace is in production mode."
        />
        <div style={{ height: 20 }} />
        <div className="note">
          <Icon name="sparkles" />
          <span>
            The admin console is live in <b>production mode</b> only. Connect a database and set{" "}
            <code>SESSION_SECRET</code>, then sign in — webhook tokens appear here.
          </span>
        </div>
      </>
    );
  }

  await requireAdmin();
  const db = getDb();
  const tokens = await listWebhookTokens(db);
  const outbound = await listOutboundWebhooks(db);

  return (
    <>
      <Hero
        lead="Webhooks"
        actions={back}
        stats="Inbound: a generic endpoint anything can POST a lead to — a website form, Zapier, Typeform, a bespoke script. Outbound: every record change POSTed to your own systems, so a Notion CRM or an ops tool stays in sync without polling."
      />
      <div style={{ height: 18 }} />
      <WebhookTokensAdmin tokens={tokens} endpoint="/api/webhooks/lead" />
      <div style={{ height: 18 }} />
      <OutboundWebhooksAdmin hooks={outbound} eventNames={EVENT_NAMES} />
    </>
  );
}

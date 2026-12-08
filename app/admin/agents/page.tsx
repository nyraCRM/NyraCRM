import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import McpKeysAdmin from "@/components/admin/McpKeysAdmin";
import { authEnabled } from "@/lib/auth/config";
import { requireAdmin } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import { eq, asc } from "drizzle-orm";
import { loadObjectAccess, needsMcpAccessReview, objectNames } from "@/lib/mcp/object-access";
import { listMcpKeys } from "@/lib/mcp/keys";

export const metadata = { title: "Admin · Agents — Nyra" };
export const dynamic = "force-dynamic";

export default async function AdminAgentsPage() {
  if (!authEnabled()) {
    return (
      <>
        <Hero eyebrow={<>Agents <Sep /> MCP</>} lead="Let agents" res="work the CRM." stats="Available once the workspace is in production mode." />
        <div style={{ height: 20 }} />
        <div className="note">
          <Icon name="sparkles" />
          <span>The admin console is live in <b>production mode</b> only. Sign in to issue agent keys.</span>
        </div>
      </>
    );
  }

  await requireAdmin();
  const db = getDb();
  const [keys, people, policies] = await Promise.all([
    listMcpKeys(db),
    db.select({ email: users.email, name: users.name }).from(users).where(eq(users.active, true)).orderBy(asc(users.name)),
    loadObjectAccess(db),
  ]);
  const awaitingReview = objectNames.filter((object) => needsMcpAccessReview(object, policies[object])).length;

  return (
    <>
      <Hero
        eyebrow={<>Agents <Sep /> MCP</>}
        lead="Let agents"
        res="work the CRM."
        stats="Issue keys and manage what assistants can access for each CRM role."
        actions={<Link href="/admin/agents/access" className="pillbtn">{awaitingReview ? `Review MCP access (${awaitingReview})` : "Manage MCP access"}</Link>}
      />
      <div style={{ height: 18 }} />
      <McpKeysAdmin keys={keys} people={people} endpoint="/api/mcp" />
    </>
  );
}

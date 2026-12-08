import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import SourcesAdmin, { type AdminLeadSource } from "@/components/admin/SourcesAdmin";
import { authEnabled } from "@/lib/auth/config";
import { requireAdmin } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { listLeadSourceRows } from "@/lib/db/lead-sources";

export const metadata = { title: "Admin · Sources — Nyra" };
export const dynamic = "force-dynamic";

export default async function AdminSourcesPage() {
  if (!authEnabled()) {
    return (
      <>
        <Hero
          eyebrow={<>Sources <Sep /> where they came from</>}
          lead="Track the"
          res="origin."
          stats="Rename, reorder, and add lead/opportunity sources. Available once the workspace is in production mode."
        />
        <div style={{ height: 20 }} />
        <div className="note">
          <Icon name="sparkles" />
          <span>
            The admin console is live in <b>production mode</b> only. Connect a database and set{" "}
            <code>SESSION_SECRET</code>, then sign in — source management appears here.
          </span>
        </div>
      </>
    );
  }

  await requireAdmin();
  const db = getDb();
  const rows = await listLeadSourceRows(db);
  const sources: AdminLeadSource[] = rows.map((r) => ({ id: r.id, label: r.label, position: r.position }));

  return (
    <>
      <Hero
        eyebrow={<>Sources <Sep /> where they came from</>}
        lead="Track the"
        res="origin."
        stats="Where a Lead or Opportunity came from — one shared list, rename and reorder freely, used by both objects."
      />
      <div style={{ height: 18 }} />
      <SourcesAdmin sources={sources} />
    </>
  );
}

import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import DuplicatesAdmin from "@/components/admin/DuplicatesAdmin";
import { authEnabled } from "@/lib/auth/config";
import { requireAdmin } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { findLeadDuplicateGroups, findContactDuplicateGroups } from "@/lib/db/duplicates";

export const metadata = { title: "Admin · Duplicates — Nyra" };
export const dynamic = "force-dynamic";

export default async function AdminDuplicatesPage() {
  if (!authEnabled()) {
    return (
      <>
        <Hero
          eyebrow={<>Duplicates <Sep /> find and merge</>}
          lead="Keep the"
          res="brain clean."
          stats="Find Leads and Contacts that already exist twice, and merge them. Available once the workspace is in production mode."
        />
        <div style={{ height: 20 }} />
        <div className="note">
          <Icon name="sparkles" />
          <span>
            The admin console is live in <b>production mode</b> only. Connect a database and set{" "}
            <code>SESSION_SECRET</code>, then sign in — duplicate detection appears here.
          </span>
        </div>
      </>
    );
  }

  await requireAdmin();
  const db = getDb();
  const [leadGroups, contactGroups] = await Promise.all([findLeadDuplicateGroups(db), findContactDuplicateGroups(db)]);

  return (
    <>
      <Hero
        eyebrow={<>Duplicates <Sep /> find and merge</>}
        lead="Keep the"
        res="brain clean."
        stats="Leads matched by email, Contacts matched by email within their Account — the same natural keys the create-time warning already uses."
      />
      <div style={{ height: 18 }} />
      <DuplicatesAdmin leadGroups={leadGroups} contactGroups={contactGroups} />
    </>
  );
}

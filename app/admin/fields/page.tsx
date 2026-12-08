import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import FieldsAdmin, { type AdminFieldDef } from "@/components/admin/FieldsAdmin";
import BuiltinFieldsTable from "@/components/admin/BuiltinFieldsTable";
import { authEnabled } from "@/lib/auth/config";
import { requireAdmin } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { listFieldDefs, listDiscoveredFields } from "@/lib/db/custom-fields";
import { BUILTIN_FIELDS } from "@/lib/db/builtin-fields";

export const dynamic = "force-dynamic";

export default async function AdminFieldsPage() {
  if (!authEnabled()) {
    return (
      <>
        <Hero
          eyebrow={<>Fields <Sep /> object schema</>}
          lead="Shape the"
          res="data model."
          stats="Add, edit, and delete fields across Leads, Accounts, Contacts, Opportunities, Products, and Documents. Available once the workspace is in production mode."
        />
        <div style={{ height: 20 }} />
        <div className="note">
          <Icon name="sparkles" />
          <span>
            The admin console is live in <b>production mode</b> only. Connect a database and set{" "}
            <code>SESSION_SECRET</code>, then sign in — field management appears here.
          </span>
        </div>
      </>
    );
  }

  await requireAdmin();
  const db = getDb();
  const [fields, discovered] = await Promise.all([
    listFieldDefs(db) as Promise<AdminFieldDef[]>,
    listDiscoveredFields(db),
  ]);

  return (
    <>
      <Hero
        eyebrow={<>Fields <Sep /> object schema</>}
        lead="Shape the"
        res="data model."
        stats="Every field on Leads, Accounts, Contacts, Opportunities, Products, and Documents — add one, attach it to any combination of objects, and set validation. Nothing is hardcoded anymore."
      />
      <div style={{ height: 18 }} />
      <FieldsAdmin fields={fields} discovered={discovered} />
      <div style={{ height: 16 }} />
      <BuiltinFieldsTable fields={BUILTIN_FIELDS} />
    </>
  );
}

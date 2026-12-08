import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import { listDealContacts, listAccounts } from "@/lib/data/deals";
import NewRecord from "@/components/deals/NewRecord";
import ContactsTable from "@/components/deals/ContactsTable";
import { createContact } from "@/app/d/actions";
import { hasDb, getDb } from "@/lib/db/client";
import { listFieldDefs, toFieldCfgs, canSeeField } from "@/lib/db/custom-fields";
import { getCurrentUser } from "@/lib/auth/dal";
import { isAdmin, canEditAny } from "@/lib/auth/rbac";
import type { Role } from "@/lib/auth/config";
import { listActiveUsers } from "@/lib/auth/users";
import { getListColumnPrefs } from "@/lib/db/user-prefs-write";
import { listSavedViews } from "@/lib/db/saved-views";
import { buildConditionCandidates, CONTACT_LIST_CANDIDATES } from "@/lib/logic/record-facts";

export const metadata = { title: "Deals · Contacts — Nyra" };
export const dynamic = "force-dynamic";

export default async function DealsContactsPage() {
  const [rows, accounts, rawFieldDefs, user] = await Promise.all([
    listDealContacts(),
    listAccounts(),
    hasDb() ? listFieldDefs(getDb(), "contact") : Promise.resolve([]),
    getCurrentUser().catch(() => null),
  ]);
  // M128 — field-level permission chokepoint (see app/o/leads/[id]/page.tsx's identical comment).
  const role: Role = user?.role ?? "Read-only";
  const fieldDefs = rawFieldDefs.filter((f) => canSeeField(role, f));
  const admin = Boolean(user && isAdmin(user.role));
  const canReassign = Boolean(user && canEditAny(user.role));
  const activeUsers = hasDb() ? await listActiveUsers(getDb()) : [];
  const columnPrefs = hasDb() && user ? await getListColumnPrefs(getDb(), user.id, "contacts") : [];
  const savedViews = hasDb() ? await listSavedViews(getDb(), "contact", user?.id ?? null) : [];
  const viewCandidates = buildConditionCandidates(CONTACT_LIST_CANDIDATES, fieldDefs, []);
  const accOpts = accounts.map((a) => ({ value: a.id, label: a.name }));
  return (
    <>
      <Hero
        eyebrow={<>Contacts <Sep /> {rows.length} people</>}
        lead="The people"
        res="behind the deals."
        stats="Contacts live under their account, associated to opportunities."
        actions={
          <NewRecord
            button="Add contact"
            title="New contact"
            subtitle="A person under an account"
            icon="users"
            submitLabel="Add contact"
            action={createContact}
            disabledReason={accOpts.length === 0 ? "Add an account first — contacts live under an account." : undefined}
            fields={[
              { name: "firstName", label: "First name", required: true, placeholder: "Eleanor" },
              { name: "lastName", label: "Last name", placeholder: "Vance" },
              { name: "accountId", label: "Account", type: "select", required: true, options: accOpts },
              { name: "email", label: "Email", type: "email", required: true, placeholder: "name@company.com" },
              ...toFieldCfgs(fieldDefs),
            ]}
          />
        }
      />
      <div className="kpis">
        <div className="kpi" style={{ "--accent": "var(--p)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Contacts</span>
            <span className="kpi-ic"><Icon name="users" /></span>
          </div>
          <div className="kpi-v">{rows.length}</div>
          <div className="kpi-m">people tracked</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--blue)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">On an opportunity</span>
            <span className="kpi-ic"><Icon name="handshake" /></span>
          </div>
          <div className="kpi-v">{rows.filter((p) => p.oppCount > 0).length}</div>
          <div className="kpi-m">linked to a deal</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--mint)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Accounts represented</span>
            <span className="kpi-ic"><Icon name="building" /></span>
          </div>
          <div className="kpi-v">{new Set(rows.map((p) => p.account)).size}</div>
          <div className="kpi-m">unique companies</div>
        </div>
      </div>
      <ContactsTable
        rows={rows}
        isAdmin={admin}
        currentUserId={hasDb() ? (user?.id ?? null) : null}
        canReassign={canReassign}
        users={activeUsers}
        availableColumns={fieldDefs.map((f) => ({ key: f.key, label: f.label }))}
        initialColumns={columnPrefs}
        savedViews={savedViews}
        viewCandidates={viewCandidates}
      />
    </>
  );
}

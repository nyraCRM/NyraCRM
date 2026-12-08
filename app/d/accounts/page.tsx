import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import { money, ACCOUNT_LIFECYCLE_STATUSES } from "@/lib/crm-data";
import { listAccounts } from "@/lib/data/deals";
import NewRecord, { type FieldCfg } from "@/components/deals/NewRecord";
import AccountsTable from "@/components/deals/AccountsTable";
import { createAccount } from "@/app/d/actions";
import { getCurrentUser } from "@/lib/auth/dal";
import { canEditAny } from "@/lib/auth/rbac";
import { listActiveUsers } from "@/lib/auth/users";
import { hasDb, getDb } from "@/lib/db/client";
import { listFieldDefs, toFieldCfgs, canSeeField } from "@/lib/db/custom-fields";
import { getListColumnPrefs } from "@/lib/db/user-prefs-write";
import { getCurrentCurrency } from "@/lib/db/org-settings";
import { listSavedViews } from "@/lib/db/saved-views";
import { buildConditionCandidates, ACCOUNT_LIST_CANDIDATES } from "@/lib/logic/record-facts";

export const metadata = { title: "Deals · Accounts — Nyra" };
export const dynamic = "force-dynamic";

const LIFECYCLE = ACCOUNT_LIFECYCLE_STATUSES.map((v) => ({ value: v, label: v }));

export default async function DealsAccountsPage() {
  const [rows, me, currency] = await Promise.all([listAccounts(), getCurrentUser(), getCurrentCurrency()]);
  const users = hasDb() ? await listActiveUsers(getDb()) : [];
  const role = me?.role ?? "Read-only";
  // M128 — field-level permission chokepoint (see app/o/leads/[id]/page.tsx's identical comment).
  const fieldDefs = (hasDb() ? await listFieldDefs(getDb(), "account") : []).filter((f) => canSeeField(role, f));
  const columnPrefs = hasDb() && me ? await getListColumnPrefs(getDb(), me.id, "accounts") : [];
  const savedViews = hasDb() ? await listSavedViews(getDb(), "account", me?.id ?? null) : [];
  const viewCandidates = buildConditionCandidates(ACCOUNT_LIST_CANDIDATES, fieldDefs, [...ACCOUNT_LIFECYCLE_STATUSES]);

  const fields: FieldCfg[] = [
    { name: "name", label: "Company name", required: true, full: true, placeholder: "Halton & Merrow LLP" },
    { name: "domain", label: "Domain", placeholder: "company.com" },
    { name: "lifecycleStatus", label: "Status", type: "select", options: LIFECYCLE },
    // Managers/Admins may assign a new account to any member; Members own what they create.
    ...(canEditAny(role) && users.length
      ? [{ name: "ownerId", label: "Owner", type: "select" as const, options: users.map((u) => ({ value: u.id, label: u.name })) }]
      : []),
    ...toFieldCfgs(fieldDefs),
  ];

  return (
    <div className="record-list-page">
      <Hero
        eyebrow={<>Accounts <Sep /> {rows.length} organisations</>}
        lead="Every account,"
        res="one relationship."
        stats="The supreme parent — companies you have a deal with. The owner's book (contacts + opportunities) moves with it."
        actions={
          <NewRecord
            button="Add account"
            title="New account"
            subtitle="A company you have a deal with"
            icon="building"
            submitLabel="Add account"
            action={createAccount}
            fields={fields}
          />
        }
      />
      <div className="kpis">
        <div className="kpi" style={{ "--accent": "var(--p)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Accounts</span>
            <span className="kpi-ic"><Icon name="building" /></span>
          </div>
          <div className="kpi-v">{rows.length}</div>
          <div className="kpi-m">organisations</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--mint)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Customers</span>
            <span className="kpi-ic"><Icon name="star" /></span>
          </div>
          <div className="kpi-v">{rows.filter((c) => c.status === "Customer").length}</div>
          <div className="kpi-m">already closed</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--blue)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Open pipeline</span>
            <span className="kpi-ic"><Icon name="pipeline" /></span>
          </div>
          <div className="kpi-v">{money(rows.reduce((s, c) => s + (c.openValue ?? 0), 0), currency)}</div>
          <div className="kpi-m">across all accounts</div>
        </div>
      </div>
      <AccountsTable
        rows={rows}
        users={users}
        editableFor={hasDb() && me ? { role: me.role, id: me.id } : null}
        currency={currency}
        availableColumns={fieldDefs.map((f) => ({ key: f.key, label: f.label }))}
        initialColumns={columnPrefs}
        savedViews={savedViews}
        viewCandidates={viewCandidates}
      />
    </div>
  );
}

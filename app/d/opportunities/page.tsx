import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import { money, currencySymbol } from "@/lib/crm-data";
import { listOpps, listContactsWithAccounts, listStages, STAGNANT_DAYS } from "@/lib/data/deals";
import NewRecord from "@/components/deals/NewRecord";
import OpportunitiesBoard from "@/components/deals/OpportunitiesBoard";
import OpportunitiesListView from "@/components/deals/OpportunitiesListView";
import { createOpportunity } from "@/app/d/actions";
import { hasDb, getDb } from "@/lib/db/client";
import { listFieldDefs, toFieldCfgs, canSeeField } from "@/lib/db/custom-fields";
import { listLeadSourceRows } from "@/lib/db/lead-sources";
import { getCurrentCurrency } from "@/lib/db/org-settings";
import { getCurrentUser } from "@/lib/auth/dal";
import { isAdmin, canEditAny } from "@/lib/auth/rbac";
import type { Role } from "@/lib/auth/config";
import { listActiveUsers } from "@/lib/auth/users";
import { getListColumnPrefs } from "@/lib/db/user-prefs-write";
import { listSavedViews } from "@/lib/db/saved-views";
import { buildConditionCandidates, OPPORTUNITY_LIST_CANDIDATES } from "@/lib/logic/record-facts";

export const metadata = { title: "Deals · Opportunities — Nyra" };
export const dynamic = "force-dynamic";

export default async function OpportunitiesPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams;
  const isList = view === "list";
  const [all, contactChoices, rawFieldDefs, stages, user, currency, sourceRows] = await Promise.all([
    listOpps(),
    listContactsWithAccounts(),
    hasDb() ? listFieldDefs(getDb(), "opportunity") : Promise.resolve([]),
    listStages(),
    getCurrentUser().catch(() => null),
    getCurrentCurrency(),
    hasDb() ? listLeadSourceRows(getDb()) : Promise.resolve([]),
  ]);
  const sourceOpts = sourceRows.map((s) => ({ value: s.label, label: s.label }));
  // M128 — field-level permission chokepoint (see app/o/leads/[id]/page.tsx's identical comment).
  const role: Role = user?.role ?? "Read-only";
  const fieldDefs = rawFieldDefs.filter((f) => canSeeField(role, f));
  const admin = Boolean(user && isAdmin(user.role));
  const canReassign = Boolean(user && canEditAny(user.role));
  const activeUsers = hasDb() ? await listActiveUsers(getDb()) : [];
  const columnPrefs = hasDb() && user ? await getListColumnPrefs(getDb(), user.id, "opportunities") : [];
  const savedViews = hasDb() ? await listSavedViews(getDb(), "opportunity", user?.id ?? null) : [];
  const viewCandidates = buildConditionCandidates(OPPORTUNITY_LIST_CANDIDATES, fieldDefs, stages.map((s) => s.label));
  const contactOpts = contactChoices.map((c) => ({ value: c.id, label: c.name }));
  const open = all.filter((o) => o.stage !== "Closed Won" && o.stage !== "Closed Lost");
  const won = all.filter((o) => o.stage === "Closed Won");
  const total = open.reduce((s, o) => s + o.value, 0);
  const wonValue = won.reduce((s, o) => s + o.value, 0);
  // M166 — was counting every account with ANY opportunity including Closed Lost, contradicting
  // this KPI's own "with an open or won deal" sub-label. Excludes Closed Lost now.
  const accountsInPlay = new Set(all.filter((o) => o.stage !== "Closed Lost").map((o) => o.accountId)).size;
  // M166 — stagnant redefined from days-in-stage to days-since-last-communication (see
  // lib/data/deals.ts's STAGNANT_DAYS comment).
  const stagnant = open.filter((o) => o.daysSinceActivity != null && o.daysSinceActivity >= STAGNANT_DAYS);

  return (
    <>
      <Hero
        eyebrow={<>Opportunities <Sep /> {accountsInPlay} accounts in play</>}
        lead="Opportunities"
        stats="Every opportunity, as a board or a list. A booked demo in Outreach lands a deal here."
        actions={
          <NewRecord
            button="New opportunity"
            title="New opportunity"
            subtitle="The contact you pick becomes the primary contact"
            icon="handshake"
            submitLabel="Create opportunity"
            action={createOpportunity}
            disabledReason={contactOpts.length === 0 ? "Add a contact on an account first — an opportunity belongs to a contact." : undefined}
            fields={[
              { name: "name", label: "Opportunity name", required: true, full: true, placeholder: "Cognitive OS rollout" },
              { name: "primaryContactId", label: "Primary contact", type: "select", required: true, options: contactOpts },
              { name: "stageLabel", label: "Stage", type: "select", options: stages.map((s) => ({ value: s.label, label: s.label })) },
              { name: "sourceLabel", label: "Source", type: "select", options: sourceOpts },
              { name: "estimatedValue", label: `Estimated value (${currencySymbol(currency)})`, type: "number", placeholder: "25000" },
              ...toFieldCfgs(fieldDefs),
            ]}
          />
        }
      />
      <div className="kpis">
        <div className="kpi" style={{ "--accent": "var(--p)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Open pipeline</span>
            <span className="kpi-ic"><Icon name="pipeline" /></span>
          </div>
          <div className="kpi-v">{money(total, currency)}</div>
          <div className="kpi-m">{open.length} opportunities</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--mint)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Won (closed)</span>
            <span className="kpi-ic"><Icon name="star" /></span>
          </div>
          <div className="kpi-v">{money(wonValue, currency)}</div>
          <div className="kpi-m">{won.length} deals</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--blue)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Active accounts in play</span>
            <span className="kpi-ic"><Icon name="building" /></span>
          </div>
          <div className="kpi-v">{accountsInPlay}</div>
          <div className="kpi-m">with an open or won deal</div>
        </div>
        {hasDb() && (
          <div className="kpi" style={{ "--accent": stagnant.length ? "var(--red)" : "var(--mint)" } as React.CSSProperties}>
            <div className="kpi-top">
              <span className="kpi-l">Stagnant</span>
              <span className="kpi-ic"><Icon name="clock" /></span>
            </div>
            <div className="kpi-v">{stagnant.length}</div>
            <div className="kpi-m">{STAGNANT_DAYS}+ days since last activity</div>
          </div>
        )}
      </div>
      <div style={{ height: 18 }} />
      <div className="tabs">
        <Link href="/d/opportunities?view=board" className={"tab" + (!isList ? " on" : "")}>Board</Link>
        <Link href="/d/opportunities?view=list" className={"tab" + (isList ? " on" : "")}>List</Link>
      </div>
      <div style={{ height: 4 }} />
      {isList ? (
        <OpportunitiesListView
          all={all}
          isAdmin={admin}
          currentUserId={hasDb() ? (user?.id ?? null) : null}
          canReassign={canReassign}
          users={activeUsers}
          currency={currency}
          availableColumns={[{ key: "source", label: "Source" }, { key: "next_step", label: "Next step" }, ...fieldDefs.map((f) => ({ key: f.key, label: f.label }))]}
          initialColumns={columnPrefs}
          savedViews={savedViews}
          viewCandidates={viewCandidates}
          canShareViews={canReassign}
        />
      ) : (
        <OpportunitiesBoard
          rows={all}
          columns={stages}
          disabled={!hasDb()}
          disabledReason="Connect a database to move deals."
          stagnantDays={STAGNANT_DAYS}
          currentUserId={hasDb() ? (user?.id ?? null) : null}
          currency={currency}
        />
      )}
    </>
  );
}

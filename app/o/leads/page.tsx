import { connectedIntegrations } from "@/lib/integrations/catalog";
import { IntegrationActions } from "@/components/crm/integrations/Actions";
import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import LeadsTable from "@/components/crm/LeadsTable";
import LeadsBoard from "@/components/crm/LeadsBoard";
import NewLead from "@/components/crm/NewLead";
import CsvImportModal from "@/components/crm/CsvImportModal";
import { listLeadViews, listLeadStatuses } from "@/lib/data/leads";
import { hasDb, getDb } from "@/lib/db/client";
import { listFieldDefs, canSeeField } from "@/lib/db/custom-fields";
import { listLeadSourceRows } from "@/lib/db/lead-sources";
import { getCurrentUser } from "@/lib/auth/dal";
import { isAdmin, canEditAny } from "@/lib/auth/rbac";
import type { Role } from "@/lib/auth/config";
import { listActiveUsers } from "@/lib/auth/users";
import { getListColumnPrefs } from "@/lib/db/user-prefs-write";
import { listSavedViews } from "@/lib/db/saved-views";
import { buildConditionCandidates, LEAD_LIST_CANDIDATES } from "@/lib/logic/record-facts";

// Read per-request so DB leads (and CSV imports) show live; never queried at build.
export const dynamic = "force-dynamic";
// "Import from Lemlist" hydrates each enrolled lead individually (lib/lemlist/client.ts's
// hydrateLeads), rate-limited to lemlist's documented 20-requests-per-2-seconds cap: 15 per
// chunk, 2.1s sleep between chunks. For a 100-lead campaign (getCampaignLeads' default limit)
// that's 6 mandatory sleeps = 12.6s on sleeps alone, before any fetch time — already past
// Vercel's 10s default Function timeout (Hobby plan), so importing from any campaign with
// roughly 75+ enrolled leads would reliably time out. Server Actions inherit maxDuration from
// the route they're called from, so raise it here rather than truncating how many leads a
// campaign can show.
export const maxDuration = 60;

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams;
  const isBoard = view === "board";
  const [rows, allFieldDefs, statuses, user, sourceRows] = await Promise.all([
    listLeadViews(),
    hasDb() ? listFieldDefs(getDb(), "lead") : Promise.resolve([]),
    listLeadStatuses(),
    getCurrentUser().catch(() => null),
    hasDb() ? listLeadSourceRows(getDb()) : Promise.resolve([]),
  ]);
  const sourceLabels = sourceRows.map((s) => s.label);
  const admin = Boolean(user && isAdmin(user.role));
  const canReassign = Boolean(user && canEditAny(user.role));
  const activeUsers = hasDb() ? await listActiveUsers(getDb()) : [];
  const columnPrefs = hasDb() && user ? await getListColumnPrefs(getDb(), user.id, "leads") : [];
  const savedViews = hasDb() ? await listSavedViews(getDb(), "lead", user?.id ?? null) : [];
  // "territory" (state + country combined) was merged into "country" (M87) — both used to show up
  // as separate, overlapping fields on every lead form. Never offered here going forward; existing
  // territory data on old leads still surfaces via the Country field's own fallback, see the Lead
  // detail page's own comment.
  // M128 — field-level permission chokepoint (see app/o/leads/[id]/page.tsx's identical comment).
  const role: Role = user?.role ?? "Read-only";
  const fieldDefs = allFieldDefs.filter((f) => f.key !== "territory" && canSeeField(role, f));
  const viewCandidates = buildConditionCandidates(LEAD_LIST_CANDIDATES, fieldDefs, statuses.map((s) => s.label));
  // "In sequence" always reflects the count of leads in the real "Working" pipeline status
  // (leadStatuses, M37+) — it used to filter on the legacy outreachStatus field ("In sequence"),
  // which nothing has ever written past its "Not started" default, so this KPI was always 0.
  // Matched on statusRole (not statusLabel) so this survives Admin → Pipeline renaming "Working".
  const inSequence = rows.filter((l) => l.statusRole === "working").length;
  const replied = rows.filter((l) => l.status === "Replied").length;
  // M166 — was l.status === "Meeting booked", which can never match: the real status vocabulary is
  // "Demo Booked" (lib/db/lead-statuses.ts), so this KPI was always 0. Same class of bug as "In
  // sequence" above — matched on statusRole so an Admin → Pipeline rename can't re-break it. Kept
  // as "Demo booked" (not "Demos completed" — that relabel is the Outreach dashboard's separate
  // Lemlist-sourced KPI below, a different number): this one counts leads whose status has reached
  // Demo Booked, not Lemlist's own completed-meeting stat.
  const demoBooked = rows.filter((l) => l.statusRole === "demo_booked").length;
  return (
    <div className="record-list-page">
      <Hero
        eyebrow={
          <>
            Leads <Sep /> enriched, then worked
          </>
        }
        lead="Enrich,"
        res="then reach."
        stats="Qualify leads, review activity, and add them to outreach sequences."
        actions={
          <>
            <NewLead sources={sourceLabels} />
            <CsvImportModal label="Import CSV" dark={false} />
            <IntegrationActions slot="importLeads" />
          </>
        }
      />
      <div className="kpis">
        <div className="kpi" style={{ "--accent": "var(--p)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Total leads</span>
            <span className="kpi-ic"><Icon name="users" /></span>
          </div>
          <div className="kpi-v">{rows.length}</div>
          <div className="kpi-m">in the pipeline</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--blue)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">In sequence</span>
            <span className="kpi-ic"><Icon name="pipeline" /></span>
          </div>
          <div className="kpi-v">{inSequence}</div>
          <div className="kpi-m">actively worked</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--pk)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Replied</span>
            <span className="kpi-ic"><Icon name="mail" /></span>
          </div>
          <div className="kpi-v">{replied}</div>
          <div className="kpi-m">awaiting action</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--mint)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Demo booked</span>
            <span className="kpi-ic"><Icon name="star" /></span>
          </div>
          <div className="kpi-v">{demoBooked}</div>
          <div className="kpi-m">ready to convert</div>
        </div>
      </div>
      <div className="tabs">
        <Link href="/o/leads?view=list" className={"tab" + (!isBoard ? " on" : "")}>List</Link>
        <Link href="/o/leads?view=board" className={"tab" + (isBoard ? " on" : "")}>Board</Link>
      </div>
      <div style={{ height: 4 }} />
      {isBoard ? (
        <LeadsBoard rows={rows} columns={statuses} currentUserId={hasDb() ? (user?.id ?? null) : null} />
      ) : (
        <LeadsTable
          rows={rows}
          integrationIds={connectedIntegrations().map(({ id }) => id)}
          isAdmin={admin}
          currentUserId={hasDb() ? (user?.id ?? null) : null}
          canReassign={canReassign}
          users={activeUsers}
          availableColumns={[{ key: "source", label: "Source" }, ...fieldDefs.map((f) => ({ key: f.key, label: f.label }))]}
          initialColumns={columnPrefs}
          savedViews={savedViews}
          viewCandidates={viewCandidates}
          canShareViews={canReassign}
        />
      )}
      {!hasDb() && (
        <div className="note">
          <Icon name="sparkles" />
          <span>
            Showing <b>demo leads</b>. Connect a Postgres database (set <code>DATABASE_URL</code>)
            and these become live records — CSV imports and enrichment then persist here.
          </span>
        </div>
      )}
    </div>
  );
}

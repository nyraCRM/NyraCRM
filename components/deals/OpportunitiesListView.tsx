"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { AvG, StageBadge, DocChip } from "@/components/crm/primitives";
import { Icon } from "@/components/crm/icons";
import RecordSearch from "@/components/crm/RecordSearch";
import OwnerScopeToggle, { type OwnerScope } from "@/components/crm/OwnerScopeToggle";
import { useRowSelection } from "@/components/crm/useRowSelection";
import BulkActionBar from "@/components/crm/BulkActionBar";
import ConfirmModal from "@/components/crm/ConfirmModal";
import ColumnPicker, { type ColumnOption } from "@/components/crm/ColumnPicker";
import SavedViewsBar from "@/components/crm/SavedViewsBar";
import BulkOwnerSelect from "@/components/crm/BulkOwnerSelect";
import { bulkDeleteOpportunities, bulkSetOpportunityOwnerAction } from "@/app/d/actions";
import { money } from "@/lib/crm-data";
import type { OppView } from "@/lib/data/deals";
import { oppRowFacts } from "@/lib/logic/list-row-facts";
import { evaluateConditionTree } from "@/lib/logic/condition-tree";
import type { ConditionCandidate } from "@/components/admin/ConditionTreeEditor";
import type { SavedViewRow } from "@/lib/db/saved-views";
import { MorphAvatar, MorphName } from "@/components/crm/RecordMorph";

const PAGE_SIZE = 25;

export default function OpportunitiesListView({
  all,
  isAdmin,
  currentUserId,
  canReassign,
  users,
  currency,
  availableColumns,
  initialColumns,
  savedViews,
  viewCandidates,
  canShareViews,
}: {
  all: OppView[];
  isAdmin: boolean;
  /** Signed-in user's id, for the "My records" scope toggle — null hides the toggle (demo mode). */
  currentUserId?: string | null;
  /** Manager/Admin — gates the Mass Update "Set owner" bulk action. */
  canReassign?: boolean;
  users?: { id: string; name: string }[];
  currency: string;
  availableColumns: ColumnOption[];
  initialColumns: string[];
  savedViews: SavedViewRow[];
  viewCandidates: ConditionCandidate[];
  canShareViews: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<OwnerScope>("all");
  const [page, setPage] = useState(1);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [activeColumns, setActiveColumns] = useState<string[]>(initialColumns);
  const [selectedViewId, setSelectedViewId] = useState<string | null>(() => searchParams.get("sv"));
  const activeView = selectedViewId ? savedViews.find((v) => v.id === selectedViewId) ?? null : null;

  function selectView(id: string | null) {
    setSelectedViewId(id);
    const view = id ? savedViews.find((v) => v.id === id) : null;
    if (view) setActiveColumns(view.columns);
    const params = new URLSearchParams(searchParams.toString());
    if (id) params.set("sv", id);
    else params.delete("sv");
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }

  const scoped = useMemo(() => {
    if (scope !== "mine" || !currentUserId) return all;
    return all.filter((o) => o.ownerId === currentUserId);
  }, [all, scope, currentUserId]);
  const viewed = useMemo(() => {
    const conditions = activeView?.conditions;
    if (!conditions) return scoped;
    return scoped.filter((o) => evaluateConditionTree(conditions, oppRowFacts(o)));
  }, [scoped, activeView]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return viewed;
    return viewed.filter((o) =>
      [o.name, o.account, o.stage, o.primaryName].filter(Boolean).join(" ").toLowerCase().includes(q)
    );
  }, [viewed, query]);

  const { selected, toggle, toggleAll, clear, isAllSelected } = useRowSelection(filtered.map((o) => o.id));

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  function confirmDelete() {
    setConfirmingDelete(false);
    setError(null);
    start(async () => {
      const res = await bulkDeleteOpportunities(Array.from(selected));
      if (res.ok) {
        clear();
        router.refresh();
      } else {
        setError(res.error);
      }
    });
  }

  function setOwner(ownerId: string) {
    setError(null);
    start(async () => {
      const res = await bulkSetOpportunityOwnerAction(Array.from(selected), ownerId);
      if (res.ok) {
        clear();
        router.refresh();
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <div className="card">
      <div style={{ padding: "16px 18px 0", display: "flex", gap: 10, alignItems: "center" }}>
        <div style={{ flex: 1 }}>
          <RecordSearch
            value={query}
            onChange={(v) => {
              setQuery(v);
              setPage(1);
            }}
            placeholder="Search opportunities…"
          />
        </div>
        <OwnerScopeToggle scope={scope} onChange={setScope} hidden={!currentUserId} />
        <SavedViewsBar
          entity="opportunity"
          views={savedViews}
          selectedId={selectedViewId}
          onSelect={selectView}
          candidates={viewCandidates}
          activeColumns={activeColumns}
          canShare={Boolean(canShareViews)}
          onChanged={() => router.refresh()}
        />
        <ColumnPicker entity="opportunities" available={availableColumns} selected={activeColumns} onSaved={setActiveColumns} />
      </div>
      {error && (
        <div style={{ padding: "0 18px" }}>
          <span className="err">{error}</span>
        </div>
      )}
      {(isAdmin || canReassign) && selected.size > 0 && (
        <div style={{ padding: "10px 18px 0" }}>
          <BulkActionBar count={selected.size} onClear={clear}>
            {canReassign && <BulkOwnerSelect users={users ?? []} onApply={setOwner} disabled={pending} />}
            {isAdmin && (
              <button type="button" className="pillbtn danger" onClick={() => setConfirmingDelete(true)} disabled={pending}>
                <Icon name="trash" />
                Delete
              </button>
            )}
          </BulkActionBar>
        </div>
      )}
      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              <th className="selectcol">
                <input type="checkbox" checked={isAllSelected} onChange={toggleAll} aria-label="Select all opportunities" />
              </th>
              <th>Opportunity</th>
              <th>Account</th>
              <th>Stage</th>
              <th>Value</th>
              <th>Primary</th>
              <th>Document</th>
              <th>Opened</th>
              <th>Last Activity</th>
              <th>Created By</th>
              {activeColumns.map((key) => (
                <th key={key}>{availableColumns.find((c) => c.key === key)?.label ?? key}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {all.length === 0 && (
              <tr><td colSpan={10 + activeColumns.length} style={{ color: "var(--t40)", fontSize: 12 }}>No opportunities yet — they are created when a lead converts.</td></tr>
            )}
            {all.length > 0 && filtered.length === 0 && (
              <tr><td colSpan={10 + activeColumns.length} style={{ color: "var(--t40)", fontSize: 12 }}>{query ? <>No opportunities match &ldquo;{query}&rdquo;.</> : "No opportunities assigned to you."}</td></tr>
            )}
            {paged.map((o, i) => (
              <tr key={o.id}>
                <td className="selectcol">
                  <input type="checkbox" checked={selected.has(o.id)} onChange={() => toggle(o.id)} aria-label={`Select ${o.name}`} />
                </td>
                <td>
                  <Link href={`/d/opportunities/${o.id}`} style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 600 }}>
                    <MorphAvatar kind="opportunity" id={o.id}><AvG name={o.name} i={i} s={26} /></MorphAvatar>
                    <MorphName kind="opportunity" id={o.id}><span>{o.name}</span></MorphName>
                  </Link>
                </td>
                <td style={{ color: "var(--t55)" }}>{o.account}</td>
                <td><StageBadge s={o.stage} /></td>
                <td className="num" style={{ fontFamily: "var(--mono)" }}>
                  {money(o.value, currency)}{o.estimated && <span style={{ fontSize: 9.5, color: "var(--t40)" }}> est.</span>}
                </td>
                <td style={{ color: "var(--t55)" }}>{o.primaryName ?? "—"}</td>
                <td>{o.docStatus ? <DocChip d={o.docStatus} label={o.docNo ?? undefined} /> : <span style={{ color: "var(--t40)" }}>—</span>}</td>
                <td style={{ color: "var(--t55)" }}>{o.opened}</td>
                <td style={{ color: "var(--t55)" }}>{o.last}</td>
                <td style={{ color: o.createdByName ? undefined : "var(--t40)" }}>{o.createdByName ?? "—"}</td>
                {activeColumns.map((key) => {
                  // M147/M169 — "source"/"next_step" are real OppView fields, not custom fields;
                  // see LeadsTable.tsx's identical special-case for the same reasoning.
                  const v = key === "source" ? o.sourceLabel : key === "next_step" ? o.nextStep : o.customFields?.[key];
                  return (
                    <td key={key} style={{ color: v == null || v === "" ? "var(--t40)" : undefined }}>
                      {v == null || v === "" ? "—" : String(v)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {filtered.length > PAGE_SIZE && (
        <div className="pager">
          <span>{filtered.length} opportunities</span>
          <span className="sp" />
          <button className="pillbtn" style={{ padding: "5px 11px" }} onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage <= 1}>
            <Icon name="arrowleft" />
          </button>
          <span>Page {safePage} of {pageCount}</span>
          <button className="pillbtn" style={{ padding: "5px 11px" }} onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={safePage >= pageCount}>
            <Icon name="arrowright" />
          </button>
        </div>
      )}
      {confirmingDelete && (
        <ConfirmModal
          title={`Delete ${selected.size} opportunit${selected.size === 1 ? "y" : "ies"}?`}
          description="These opportunities are hidden from the Opportunities list immediately. This can be reversed by an Admin, but there's no restore button yet — ask for help if you need one back."
          pending={pending}
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={confirmDelete}
        />
      )}
    </div>
  );
}

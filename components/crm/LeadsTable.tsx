"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { Av, Badge } from "@/components/crm/primitives";
import { Icon } from "@/components/crm/icons";
import RecordSearch from "@/components/crm/RecordSearch";
import OwnerScopeToggle, { type OwnerScope } from "@/components/crm/OwnerScopeToggle";
import { useRowSelection } from "@/components/crm/useRowSelection";
import BulkActionBar from "@/components/crm/BulkActionBar";
import ConfirmModal from "@/components/crm/ConfirmModal";
import ColumnPicker, { type ColumnOption } from "@/components/crm/ColumnPicker";
import SavedViewsBar from "@/components/crm/SavedViewsBar";
import BulkOwnerSelect from "@/components/crm/BulkOwnerSelect";
import { BulkEnrollment } from "./integrations/BulkEnrollment";
import { EnrollInEngineModal } from "@/components/crm/outreach/Controls";
import { formatPhoneDisplay } from "@/lib/leads/phone";
import { bulkDeleteLeads, bulkSetLeadOwnerAction } from "@/app/o/leads/actions";
import { bulkAddLeadsToQueue } from "@/app/o/calls/queue-actions";
import type { LeadView } from "@/lib/data/leads";
import { leadRowFacts } from "@/lib/logic/list-row-facts";
import { evaluateConditionTree } from "@/lib/logic/condition-tree";
import type { ConditionCandidate } from "@/components/admin/ConditionTreeEditor";
import type { SavedViewRow } from "@/lib/db/saved-views";
import { MorphAvatar, MorphName } from "@/components/crm/RecordMorph";

const PAGE_SIZE = 25;

export default function LeadsTable({
  rows,
  isAdmin,
  currentUserId,
  canReassign,
  users,
  availableColumns,
  initialColumns,
  savedViews,
  viewCandidates,
  canShareViews,
  integrationIds,
}: {
  rows: LeadView[];
  isAdmin: boolean;
  /** Signed-in user's id, for the "My records" scope toggle — null hides the toggle (demo mode). */
  currentUserId?: string | null;
  /** Manager/Admin — gates the Mass Update "Set owner" bulk action. */
  canReassign?: boolean;
  users?: { id: string; name: string }[];
  availableColumns: ColumnOption[];
  initialColumns: string[];
  savedViews: SavedViewRow[];
  viewCandidates: ConditionCandidate[];
  canShareViews: boolean;
  integrationIds: string[];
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
    if (scope !== "mine" || !currentUserId) return rows;
    return rows.filter((l) => l.ownerId === currentUserId);
  }, [rows, scope, currentUserId]);
  const viewed = useMemo(() => {
    const conditions = activeView?.conditions;
    if (!conditions) return scoped;
    return scoped.filter((l) => evaluateConditionTree(conditions, leadRowFacts(l)));
  }, [scoped, activeView]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return viewed;
    return viewed.filter((l) =>
      [l.name, l.account, l.email, l.phone, l.statusLabel]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [viewed, query]);

  const { selected, toggle, toggleAll, clear, isAllSelected } = useRowSelection(filtered.map((l) => l.key));

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  function addToQueue() {
    setError(null);
    start(async () => {
      const res = await bulkAddLeadsToQueue(Array.from(selected));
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
      const res = await bulkSetLeadOwnerAction(Array.from(selected), ownerId);
      if (res.ok) {
        clear();
        router.refresh();
      } else {
        setError(res.error);
      }
    });
  }

  function confirmDelete() {
    setConfirmingDelete(false);
    setError(null);
    start(async () => {
      const res = await bulkDeleteLeads(Array.from(selected));
      if (res.ok) {
        clear();
        router.refresh();
      } else {
        setError(res.error);
      }
    });
  }

  if (!rows.length) {
    return (
      <div className="card">
        <div className="empty">
          No leads yet. Add a lead or import a CSV to get started.
        </div>
      </div>
    );
  }
  return (
    <div className="card">
      <div className="record-list-toolbar">
        <div className="record-list-search">
          <RecordSearch
            value={query}
            onChange={(v) => {
              setQuery(v);
              setPage(1);
            }}
            placeholder="Search leads…"
          />
        </div>
        <OwnerScopeToggle scope={scope} onChange={setScope} hidden={!currentUserId} />
        <SavedViewsBar
          entity="lead"
          views={savedViews}
          selectedId={selectedViewId}
          onSelect={selectView}
          candidates={viewCandidates}
          activeColumns={activeColumns}
          canShare={Boolean(canShareViews)}
          onChanged={() => router.refresh()}
        />
        <ColumnPicker entity="leads" available={availableColumns} selected={activeColumns} onSaved={setActiveColumns} />
      </div>
      {error && (
        <div style={{ padding: "0 18px" }}>
          <span className="err">{error}</span>
        </div>
      )}
      {selected.size > 0 && (
        <div style={{ padding: "10px 18px 0" }}>
          <BulkActionBar count={selected.size} onClear={clear}>
            <button type="button" className="pillbtn dark" onClick={addToQueue} disabled={pending}>
              <Icon name="bolt" />
              Add to queue
            </button>
            <EnrollInEngineModal leadIds={Array.from(selected)} disabled={pending} />
            <BulkEnrollment integrations={integrationIds} leadIds={Array.from(selected)} disabled={pending} />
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
      {filtered.length === 0 && (
        <div className="empty">
          {query ? <>No leads match &ldquo;{query}&rdquo;.</> : "No leads assigned to you."}
        </div>
      )}
      {filtered.length > 0 && (
      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              <th className="selectcol">
                <input
                  type="checkbox"
                  checked={isAllSelected}
                  onChange={toggleAll}
                  aria-label="Select all leads"
                />
              </th>
              <th>Name</th>
              <th>Organization</th>
              <th>Email</th>
              <th>Phone</th>
              <th>Last Activity</th>
              <th>Created By</th>
              {activeColumns.map((key) => (
                <th key={key}>{availableColumns.find((c) => c.key === key)?.label ?? key}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {paged.map((l) => (
              <tr
                key={l.key}
                className="rowlink"
                onClick={() => router.push(`/o/leads/${l.key}`)}
              >
                <td className="selectcol" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={selected.has(l.key)}
                    onChange={() => toggle(l.key)}
                    aria-label={`Select ${l.name || "lead"}`}
                  />
                </td>
                <td>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <MorphAvatar kind="lead" id={l.key}><Av name={l.name || "—"} i={l.avatarSeed} /></MorphAvatar>
                    <MorphName kind="lead" id={l.key}><div style={{ fontWeight: 600 }}>{l.name || "—"}</div></MorphName>
                    {l.doNotContact && <Badge txt="Do Not Contact" c="#EF4444" />}
                  </div>
                </td>
                <td style={{ color: l.account === "—" ? "var(--t40)" : undefined }}>{l.account}</td>
                <td>
                  {l.email ?? <span style={{ color: "var(--t40)" }}>—</span>}
                </td>
                <td>
                  {l.phone ? formatPhoneDisplay(l.phone) : <span style={{ color: "var(--t40)" }}>—</span>}
                </td>
                <td style={{ color: "var(--t55)", fontFamily: "var(--mono)", fontSize: 11 }}>
                  {l.last}
                </td>
                <td style={{ color: l.createdByName ? undefined : "var(--t40)" }}>{l.createdByName ?? "—"}</td>
                {activeColumns.map((key) => {
                  // M147 — "source" is a real LeadView field, not a custom field, so it's special-
                  // cased ahead of the generic customFields lookup every other pickable column uses.
                  const v = key === "source" ? l.sourceLabel : l.customFields?.[key];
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
      )}
      {filtered.length > PAGE_SIZE && (
        <div className="pager">
          <span>{filtered.length} leads</span>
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
          title={`Delete ${selected.size} lead${selected.size === 1 ? "" : "s"}?`}
          description="These leads are hidden from the Leads list immediately. This can be reversed by an Admin, but there's no restore button yet — ask for help if you need one back."
          pending={pending}
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={confirmDelete}
        />
      )}
    </div>
  );
}

"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { AvG, Chip, Ring, StatusBadge } from "@/components/crm/primitives";
import { Icon } from "@/components/crm/icons";
import RecordSearch from "@/components/crm/RecordSearch";
import OwnerScopeToggle, { type OwnerScope } from "@/components/crm/OwnerScopeToggle";
import OwnerCell from "@/components/deals/OwnerCell";
import { useRowSelection } from "@/components/crm/useRowSelection";
import BulkActionBar from "@/components/crm/BulkActionBar";
import ConfirmModal from "@/components/crm/ConfirmModal";
import ColumnPicker, { type ColumnOption } from "@/components/crm/ColumnPicker";
import SavedViewsBar from "@/components/crm/SavedViewsBar";
import BulkOwnerSelect from "@/components/crm/BulkOwnerSelect";
import { bulkDeleteAccounts, bulkSetAccountOwnerAction } from "@/app/d/actions";
import { money } from "@/lib/crm-data";
import { canEditRecord, canEditAny, isAdmin } from "@/lib/auth/rbac";
import type { Role } from "@/lib/auth/config";
import type { AccountView } from "@/lib/data/deals";
import { accountRowFacts } from "@/lib/logic/list-row-facts";
import { evaluateConditionTree } from "@/lib/logic/condition-tree";
import type { ConditionCandidate } from "@/components/admin/ConditionTreeEditor";
import type { SavedViewRow } from "@/lib/db/saved-views";
import { MorphAvatar, MorphName } from "@/components/crm/RecordMorph";

const PAGE_SIZE = 25;

export default function AccountsTable({
  rows,
  users,
  editableFor,
  currency,
  availableColumns,
  initialColumns,
  savedViews,
  viewCandidates,
}: {
  rows: AccountView[];
  users: { id: string; name: string }[];
  /** Who's signed in, so each row can compute canEditRecord() client-side without passing a
   *  function prop across the server/client boundary. Null when there's no DB or no user. */
  editableFor: { role: Role; id: string } | null;
  currency: string;
  availableColumns: ColumnOption[];
  initialColumns: string[];
  savedViews: SavedViewRow[];
  viewCandidates: ConditionCandidate[];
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
  const admin = Boolean(editableFor && isAdmin(editableFor.role));
  const canReassign = Boolean(editableFor && canEditAny(editableFor.role));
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
    if (scope !== "mine" || !editableFor) return rows;
    return rows.filter((c) => c.ownerId === editableFor.id);
  }, [rows, scope, editableFor]);
  const viewed = useMemo(() => {
    const conditions = activeView?.conditions;
    if (!conditions) return scoped;
    return scoped.filter((c) => evaluateConditionTree(conditions, accountRowFacts(c)));
  }, [scoped, activeView]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return viewed;
    return viewed.filter((c) =>
      [c.name, c.sector, c.hq, c.status, c.ownerName].filter(Boolean).join(" ").toLowerCase().includes(q)
    );
  }, [viewed, query]);

  const { selected, toggle, toggleAll, clear, isAllSelected } = useRowSelection(filtered.map((c) => c.id));

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  function confirmDelete() {
    setConfirmingDelete(false);
    setError(null);
    start(async () => {
      const res = await bulkDeleteAccounts(Array.from(selected));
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
      const res = await bulkSetAccountOwnerAction(Array.from(selected), ownerId);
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
      <div className="record-list-toolbar">
        <div className="record-list-search">
          <RecordSearch
            value={query}
            onChange={(v) => {
              setQuery(v);
              setPage(1);
            }}
            placeholder="Search accounts…"
          />
        </div>
        <OwnerScopeToggle scope={scope} onChange={setScope} hidden={!editableFor} />
        <SavedViewsBar
          entity="account"
          views={savedViews}
          selectedId={selectedViewId}
          onSelect={selectView}
          candidates={viewCandidates}
          activeColumns={activeColumns}
          canShare={canReassign}
          onChanged={() => router.refresh()}
        />
        <ColumnPicker entity="accounts" available={availableColumns} selected={activeColumns} onSaved={setActiveColumns} />
      </div>
      {error && (
        <div style={{ padding: "0 18px" }}>
          <span className="err">{error}</span>
        </div>
      )}
      {(admin || canReassign) && selected.size > 0 && (
        <div style={{ padding: "10px 18px 0" }}>
          <BulkActionBar count={selected.size} onClear={clear}>
            {canReassign && <BulkOwnerSelect users={users} onApply={setOwner} disabled={pending} />}
            {admin && (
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
                <input type="checkbox" checked={isAllSelected} onChange={toggleAll} aria-label="Select all accounts" />
              </th>
              <th>Company</th>
              <th>Sector</th>
              <th>Owner</th>
              <th className="num">People</th>
              <th className="num">Open opps</th>
              <th className="num">Open value</th>
              <th>Fit</th>
              <th>Status</th>
              <th>Last Activity</th>
              <th>Created By</th>
              {activeColumns.map((key) => (
                <th key={key}>{availableColumns.find((c) => c.key === key)?.label ?? key}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={11 + activeColumns.length} style={{ color: "var(--t40)", fontSize: 12 }}>No accounts yet — they are created when a lead converts.</td></tr>
            )}
            {rows.length > 0 && filtered.length === 0 && (
              <tr><td colSpan={11 + activeColumns.length} style={{ color: "var(--t40)", fontSize: 12 }}>{query ? <>No accounts match &ldquo;{query}&rdquo;.</> : "No accounts assigned to you."}</td></tr>
            )}
            {paged.map((c, i) => (
              <tr key={c.id}>
                <td className="selectcol">
                  <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} aria-label={`Select ${c.name}`} />
                </td>
                <td>
                  <Link href={`/d/accounts/${c.id}`} style={{ display: "flex", alignItems: "center", gap: 11 }}>
                    <MorphAvatar kind="account" id={c.id}><AvG name={c.name} i={i} s={30} /></MorphAvatar>
                    <MorphName kind="account" id={c.id}><span style={{ fontWeight: 600, color: "var(--text)" }}>{c.name}</span></MorphName>
                  </Link>
                </td>
                <td><Chip>{c.sector}</Chip></td>
                <td>
                  <OwnerCell
                    accountId={c.id}
                    ownerId={c.ownerId}
                    ownerName={c.ownerName}
                    users={users}
                    editable={Boolean(editableFor && canEditRecord(editableFor.role, editableFor.id, c.ownerId))}
                  />
                </td>
                <td className="num">{c.people}</td>
                <td className="num">{c.openOpps}</td>
                <td className="num" style={{ fontFamily: "var(--mono)" }}>{c.openValue ? money(c.openValue, currency) : "—"}</td>
                <td><Ring sc={c.score} /></td>
                <td><StatusBadge s={c.status} /></td>
                <td style={{ color: "var(--t55)" }}>{c.last}</td>
                <td style={{ color: c.createdByName ? undefined : "var(--t40)" }}>{c.createdByName ?? "—"}</td>
                {activeColumns.map((key) => {
                  const v = c.customFields?.[key];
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
          <span>{filtered.length} accounts</span>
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
          title={`Delete ${selected.size} account${selected.size === 1 ? "" : "s"}?`}
          description="These accounts are hidden from the Accounts list immediately — their contacts and opportunities are untouched and remain independently visible. This can be reversed by an Admin, but there's no restore button yet — ask for help if you need one back."
          pending={pending}
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={confirmDelete}
        />
      )}
    </div>
  );
}

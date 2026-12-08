"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { AvG, Chip } from "@/components/crm/primitives";
import { Icon } from "@/components/crm/icons";
import RecordSearch from "@/components/crm/RecordSearch";
import OwnerScopeToggle, { type OwnerScope } from "@/components/crm/OwnerScopeToggle";
import { useRowSelection } from "@/components/crm/useRowSelection";
import BulkActionBar from "@/components/crm/BulkActionBar";
import ConfirmModal from "@/components/crm/ConfirmModal";
import ColumnPicker, { type ColumnOption } from "@/components/crm/ColumnPicker";
import SavedViewsBar from "@/components/crm/SavedViewsBar";
import BulkOwnerSelect from "@/components/crm/BulkOwnerSelect";
import { bulkDeleteContacts, bulkSetContactOwnerAction } from "@/app/d/actions";
import type { ContactRowView } from "@/lib/data/deals";
import { contactRowFacts } from "@/lib/logic/list-row-facts";
import { evaluateConditionTree } from "@/lib/logic/condition-tree";
import type { ConditionCandidate } from "@/components/admin/ConditionTreeEditor";
import type { SavedViewRow } from "@/lib/db/saved-views";
import { MorphAvatar, MorphName } from "@/components/crm/RecordMorph";

const PAGE_SIZE = 25;

export default function ContactsTable({
  rows,
  isAdmin,
  currentUserId,
  canReassign,
  users,
  availableColumns,
  initialColumns,
  savedViews,
  viewCandidates,
}: {
  rows: ContactRowView[];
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
    return rows.filter((p) => p.ownerId === currentUserId);
  }, [rows, scope, currentUserId]);
  const viewed = useMemo(() => {
    const conditions = activeView?.conditions;
    if (!conditions) return scoped;
    return scoped.filter((p) => evaluateConditionTree(conditions, contactRowFacts(p)));
  }, [scoped, activeView]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return viewed;
    return viewed.filter((p) => [p.name, p.role, p.account].filter(Boolean).join(" ").toLowerCase().includes(q));
  }, [viewed, query]);

  const { selected, toggle, toggleAll, clear, isAllSelected } = useRowSelection(filtered.map((p) => p.id));

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  function confirmDelete() {
    setConfirmingDelete(false);
    setError(null);
    start(async () => {
      const res = await bulkDeleteContacts(Array.from(selected));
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
      const res = await bulkSetContactOwnerAction(Array.from(selected), ownerId);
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
            placeholder="Search contacts…"
          />
        </div>
        <OwnerScopeToggle scope={scope} onChange={setScope} hidden={!currentUserId} />
        <SavedViewsBar
          entity="contact"
          views={savedViews}
          selectedId={selectedViewId}
          onSelect={selectView}
          candidates={viewCandidates}
          activeColumns={activeColumns}
          canShare={Boolean(canReassign)}
          onChanged={() => router.refresh()}
        />
        <ColumnPicker entity="contacts" available={availableColumns} selected={activeColumns} onSaved={setActiveColumns} />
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
                <input type="checkbox" checked={isAllSelected} onChange={toggleAll} aria-label="Select all contacts" />
              </th>
              <th>Name</th>
              <th>Role</th>
              <th>Account</th>
              <th>Opportunities</th>
              <th>Last touch</th>
              <th>Created By</th>
              {activeColumns.map((key) => (
                <th key={key}>{availableColumns.find((c) => c.key === key)?.label ?? key}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={7 + activeColumns.length} style={{ color: "var(--t40)", fontSize: 12 }}>No contacts yet — they are created when a lead converts.</td></tr>
            )}
            {rows.length > 0 && filtered.length === 0 && (
              <tr><td colSpan={7 + activeColumns.length} style={{ color: "var(--t40)", fontSize: 12 }}>{query ? <>No contacts match &ldquo;{query}&rdquo;.</> : "No contacts assigned to you."}</td></tr>
            )}
            {paged.map((p, i) => (
              <tr key={p.id}>
                <td className="selectcol">
                  <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggle(p.id)} aria-label={`Select ${p.name}`} />
                </td>
                <td>
                  <Link href={`/d/contacts/${p.id}`} style={{ display: "flex", alignItems: "center", gap: 11 }}>
                    <MorphAvatar kind="contact" id={p.id}><AvG name={p.name} i={i} s={30} /></MorphAvatar>
                    <MorphName kind="contact" id={p.id}><span style={{ fontWeight: 600 }}>{p.name}</span></MorphName>
                  </Link>
                </td>
                <td style={{ color: "var(--t55)" }}>{p.role}</td>
                <td><Chip>{p.account}</Chip></td>
                <td className="num">{p.oppCount}</td>
                <td style={{ color: "var(--t55)" }}>{p.last}</td>
                <td style={{ color: p.createdByName ? undefined : "var(--t40)" }}>{p.createdByName ?? "—"}</td>
                {activeColumns.map((key) => {
                  const v = p.customFields?.[key];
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
          <span>{filtered.length} contacts</span>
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
          title={`Delete ${selected.size} contact${selected.size === 1 ? "" : "s"}?`}
          description="These contacts are hidden from the Contacts list immediately. This can be reversed by an Admin, but there's no restore button yet — ask for help if you need one back."
          pending={pending}
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={confirmDelete}
        />
      )}
    </div>
  );
}

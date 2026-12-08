"use client";
/* Saved Views (M158) — same portal-popover-off-a-pillbtn shape as ColumnPicker.tsx (position:fixed
   into document.body so a .tablewrap { overflow-x: auto } can't clip it), and the same
   `.assoc` row + text "Edit"/trash-icon pillbtn convention components/admin/RecordLayoutAdmin.tsx
   already uses for its own named-list CRUD. Fully controlled on selection (selectedId/onSelect,
   same pattern OwnerScopeToggle.tsx uses for scope/onChange) — the parent table owns the URL
   (?sv=<id>) and its own filter memo; this component only owns its own popover open/create/edit/
   delete state, the same split ColumnPicker has with its parent table's activeColumns. */
import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons";
import ConfirmModal from "./ConfirmModal";
import ConditionTreeEditor, { type ConditionCandidate } from "@/components/admin/ConditionTreeEditor";
import { createSavedViewAction, updateSavedViewAction, deleteSavedViewAction } from "@/app/actions/saved-views";
import type { SavedViewRow } from "@/lib/db/saved-views";
import type { RecordLayoutEntity } from "@/lib/record-layout/types";
import type { ConditionGroup } from "@/lib/logic/condition-tree";

export default function SavedViewsBar({
  entity,
  views,
  selectedId,
  onSelect,
  candidates,
  activeColumns,
  canShare,
  onChanged,
}: {
  entity: RecordLayoutEntity;
  views: SavedViewRow[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  candidates: ConditionCandidate[];
  /** Captured as the view's `columns` on save — whatever the table's ColumnPicker currently shows. */
  activeColumns: string[];
  /** Manager/Admin — only they may mark a view "shared" (also re-checked server-side). */
  canShare: boolean;
  /** Called after a successful create/update/delete — the caller's own router.refresh() re-fetches
   *  `views` server-side (revalidatePath already invalidated it), same round trip
   *  OpportunitiesListView.tsx's bulk delete/reassign already use. */
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);
  const [mode, setMode] = useState<"list" | "form">("list");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [conditions, setConditions] = useState<ConditionGroup | null>(null);
  const [shared, setShared] = useState(false);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocMouseDown(e: MouseEvent) {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const active = selectedId ? views.find((v) => v.id === selectedId) ?? null : null;

  function toggleOpen() {
    if (open) {
      setOpen(false);
      return;
    }
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    setCoords({ left: r.left, top: r.bottom + 8 });
    setMode("list");
    setError(null);
    setOpen(true);
  }

  function startCreate() {
    setEditingId(null);
    setName("");
    setConditions(null);
    setShared(false);
    setError(null);
    setMode("form");
  }

  function startEdit(v: SavedViewRow) {
    setEditingId(v.id);
    setName(v.name);
    setConditions(v.conditions);
    setShared(v.shared);
    setError(null);
    setMode("form");
  }

  function save() {
    setError(null);
    start(async () => {
      const input = { name, conditions, columns: activeColumns, shared };
      const res = editingId ? await updateSavedViewAction(entity, editingId, input) : await createSavedViewAction(entity, input);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const id = editingId ?? res.id ?? null;
      onChanged();
      setMode("list");
      setOpen(false);
      if (id) onSelect(id);
    });
  }

  function confirmDelete() {
    const id = confirmingDeleteId;
    setConfirmingDeleteId(null);
    if (!id) return;
    start(async () => {
      const res = await deleteSavedViewAction(entity, id);
      if (res.ok) {
        if (selectedId === id) onSelect(null);
        onChanged();
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <>
      <button type="button" ref={btnRef} className="pillbtn" onClick={toggleOpen}>
        <Icon name="layers" />
        {active ? active.name : "All"}
      </button>
      {open &&
        coords &&
        createPortal(
          <div
            ref={panelRef}
            style={{
              position: "fixed",
              left: coords.left,
              top: coords.top,
              minWidth: 280,
              maxWidth: 380,
              background: "var(--card)",
              border: "1px solid var(--border)",
              borderRadius: "var(--r-md)",
              boxShadow: "var(--shadow-lg)",
              padding: 12,
              zIndex: 200,
            }}
          >
            {mode === "list" ? (
              <>
                <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 280, overflowY: "auto" }}>
                  <div className="assoc" style={{ cursor: "pointer" }} onClick={() => { onSelect(null); setOpen(false); }}>
                    <span style={{ flex: 1, fontWeight: selectedId === null ? 600 : 400, fontSize: 12.5 }}>All</span>
                  </div>
                  {views.map((v) => (
                    <div key={v.id} className="assoc" style={{ cursor: "default" }}>
                      <span
                        style={{ flex: 1, fontWeight: selectedId === v.id ? 600 : 400, fontSize: 12.5, cursor: "pointer" }}
                        onClick={() => { onSelect(v.id); setOpen(false); }}
                      >
                        {v.name}
                        {v.shared && <span style={{ fontSize: 9.5, color: "var(--t40)", marginLeft: 6 }}>Shared</span>}
                      </span>
                      <button type="button" className="pillbtn" onClick={() => startEdit(v)}>
                        Edit
                      </button>
                      <button type="button" className="pillbtn" aria-label={`Delete ${v.name}`} onClick={() => setConfirmingDeleteId(v.id)}>
                        <Icon name="trash" />
                      </button>
                    </div>
                  ))}
                </div>
                <button type="button" className="pillbtn dark" style={{ marginTop: 10 }} onClick={startCreate}>
                  <Icon name="plus" /> New view
                </button>
              </>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="View name" style={{ width: "100%" }} />
                <ConditionTreeEditor candidates={candidates} value={conditions} onChange={setConditions} />
                {canShare && (
                  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
                    <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
                    Share with everyone
                  </label>
                )}
                {error && <span className="err">{error}</span>}
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                  <button type="button" className="pillbtn" onClick={() => setMode("list")} disabled={pending}>
                    Cancel
                  </button>
                  <button type="button" className="pillbtn dark" onClick={save} disabled={pending || !name.trim()}>
                    {pending ? "Saving…" : "Save"}
                  </button>
                </div>
              </div>
            )}
          </div>,
          document.body
        )}
      {confirmingDeleteId && (
        <ConfirmModal
          title="Delete this view?"
          description="This removes it for everyone if it's shared. This can't be undone."
          pending={pending}
          onCancel={() => setConfirmingDeleteId(null)}
          onConfirm={confirmDelete}
        />
      )}
    </>
  );
}

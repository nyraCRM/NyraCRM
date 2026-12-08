"use client";
/* "Columns" trigger + popover for a list view's optional (custom-field) columns — portal-rendered
   into document.body with `position: fixed` coordinates from the trigger's own
   getBoundingClientRect(), same convention components/auth/AccountMenu.tsx and
   components/crm/RailTip.tsx already use: a nested position:absolute popover here would get
   clipped by the table's own .tablewrap { overflow-x: auto }. Baseline columns (Name, Email, ...)
   always render and aren't part of this picker — it only controls which additional custom-field
   columns join them, so a table can never end up with zero identifying columns. */
import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons";
import { saveListColumnPrefs } from "@/app/actions/list-column-prefs";
import type { ListEntity } from "@/lib/db/user-prefs-write";

export type ColumnOption = { key: string; label: string };

export default function ColumnPicker({
  entity,
  available,
  selected,
  onSaved,
}: {
  entity: ListEntity;
  available: ColumnOption[];
  /** Currently-persisted extra column keys. */
  selected: string[];
  /** Called with the newly-saved column keys so the table can update its own render state
   *  immediately, without a full page refresh. */
  onSaved: (columns: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set(selected));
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

  function toggleOpen() {
    if (open) {
      setOpen(false);
      return;
    }
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    setCoords({ left: r.left, top: r.bottom + 8 });
    setChecked(new Set(selected));
    setOpen(true);
  }

  function toggleKey(key: string) {
    setChecked((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function save() {
    const columns = Array.from(checked);
    start(async () => {
      const res = await saveListColumnPrefs(entity, columns);
      if (res.ok) {
        setOpen(false);
        onSaved(columns);
      }
    });
  }

  return (
    <>
      <button type="button" ref={btnRef} className="pillbtn" onClick={toggleOpen}>
        <Icon name="columns" />
        Columns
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
              minWidth: 220,
              background: "var(--card)",
              border: "1px solid var(--border)",
              borderRadius: "var(--r-md)",
              boxShadow: "var(--shadow-lg)",
              padding: 12,
              zIndex: 200,
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 600, color: "var(--t55)", marginBottom: 8, textTransform: "uppercase", letterSpacing: "0.04em" }}>
              Show extra columns
            </div>
            {available.length === 0 && (
              <div style={{ fontSize: 12, color: "var(--t55)" }}>No custom fields defined yet.</div>
            )}
            <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 260, overflowY: "auto" }}>
              {available.map((c) => (
                <label key={c.key} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, cursor: "pointer" }}>
                  <input type="checkbox" checked={checked.has(c.key)} onChange={() => toggleKey(c.key)} />
                  {c.label}
                </label>
              ))}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
              <button type="button" className="pillbtn" onClick={() => setOpen(false)} disabled={pending}>
                Cancel
              </button>
              <button type="button" className="pillbtn dark" onClick={save} disabled={pending}>
                {pending ? "Saving…" : "Save"}
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

"use client";
/* Opportunity "Commercial" card's product multi-select (M169, items 9-10) — a checkbox list, not
   an EditableCard field (products are a real relation, opportunity_products, not a custom field
   the generic field-form can drive). Same self-contained edit-toggle shape as AttachmentsCard's
   "Additional fields" section: read-only chips, an Edit button that swaps in the form, Save/
   Cancel, router.refresh() on success. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { EditPencil } from "@/components/crm/EditPencil";

type Result = { ok: true; message?: string } | { ok: false; error: string };
type ProductOption = { id: string; sku: string; name: string };

export default function OpportunityProductsPicker({
  opportunityId,
  selected,
  available,
  editable,
  onSave,
}: {
  opportunityId: string;
  selected: ProductOption[];
  /** Active products only — a deactivated product a deal already has stays visible via
   *  `selected` even though it can't be picked here again. */
  available: ProductOption[];
  editable: boolean;
  onSave: (opportunityId: string, productIds: string[]) => Promise<Result>;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set(selected.map((p) => p.id)));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // Options must include every currently-selected product even if it's since gone inactive, or
  // opening the editor would silently drop it from the checkbox list (and the next Save would
  // remove it) without the user ever unchecking anything.
  const options = [...available, ...selected.filter((s) => !available.some((a) => a.id === s.id))];

  function toggle(id: string) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function save() {
    setError(null);
    start(async () => {
      const res = await onSave(opportunityId, [...checked]);
      if (res.ok) {
        setEditing(false);
        router.refresh();
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
        <div className="fld-l" style={{ marginBottom: 0 }}>Products</div>
        {editable && !editing && (
          <button type="button" className="tab editbtn" onClick={() => { setChecked(new Set(selected.map((p) => p.id))); setError(null); setEditing(true); }}>
            <EditPencil /> Edit
          </button>
        )}
      </div>

      {editing ? (
        <div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 180, overflowY: "auto" }}>
            {options.length === 0 && <span style={{ fontSize: 12, color: "var(--t40)" }}>No active products in the catalog.</span>}
            {options.map((p) => (
              <label key={p.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
                <input type="checkbox" checked={checked.has(p.id)} onChange={() => toggle(p.id)} />
                {p.name} <span style={{ fontFamily: "var(--mono)", fontSize: 10.5, color: "var(--t40)" }}>{p.sku}</span>
              </label>
            ))}
          </div>
          {error && (
            <div style={{ marginTop: 10 }}>
              <span className="err">{error}</span>
            </div>
          )}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
            <button type="button" className="pillbtn" onClick={() => setEditing(false)} disabled={pending}>Cancel</button>
            <button type="button" className="pillbtn dark" onClick={save} disabled={pending}>{pending ? "Saving…" : "Save"}</button>
          </div>
        </div>
      ) : selected.length === 0 ? (
        <span style={{ fontSize: 12, color: "var(--t55)" }}>No products linked to this opportunity yet.</span>
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {selected.map((p) => (
            <span key={p.id} className="chip" style={{ fontSize: 11 }}>{p.name}</span>
          ))}
        </div>
      )}
    </div>
  );
}

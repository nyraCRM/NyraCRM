"use client";
/* Small "N extra fields, click to edit" block for a card that already has its own interactive
   content (e.g. Timeline's Log Activity button + per-item edit/delete) and so can't just wrap
   EditableCard the way Overview/MEDDPICC/Commercial do. Same read/edit-toggle shape
   components/deals/AttachmentsCard.tsx already has inline for its own extra fields, factored out
   here since this card's chrome lives directly in each entity's page.tsx (a Server Component,
   can't hold this toggle's state itself). */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { EditPencil } from "./EditPencil";
import { FieldInput, type FieldCfg } from "./FieldInput";
import CustomFieldsCard from "./CustomFieldsCard";
import type { FieldDef } from "./CustomFieldInputs";

type Result = { ok: true; message?: string } | { ok: false; error: string };

export default function ExtraFieldsSection({
  fieldDefs,
  fieldCfgs,
  values,
  editable,
  onSave,
}: {
  fieldDefs: FieldDef[];
  fieldCfgs: FieldCfg[];
  values: Record<string, unknown> | null | undefined;
  editable: boolean;
  onSave: (fd: FormData) => Promise<Result>;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (fieldDefs.length === 0 && !editing) return null;

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    start(async () => {
      const res = await onSave(fd);
      if (res.ok) {
        setEditing(false);
        router.refresh();
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <div style={{ padding: "12px 18px 16px", borderTop: "1px solid var(--hair)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: "var(--t55)" }}>Additional fields</div>
        {editable && !editing && (
          <button type="button" className="tab editbtn" onClick={() => { setError(null); setEditing(true); }}>
            <EditPencil /> Edit
          </button>
        )}
      </div>
      {editing ? (
        <form onSubmit={submit}>
          <div className="fieldgrid">
            {fieldCfgs.map((f) => <FieldInput key={f.name} f={f} />)}
          </div>
          {error && (
            <div style={{ marginTop: 10 }}>
              <span className="err">{error}</span>
            </div>
          )}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
            <button type="button" className="pillbtn" onClick={() => { setError(null); setEditing(false); }} disabled={pending}>
              Cancel
            </button>
            <button type="submit" className="pillbtn dark" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      ) : (
        <CustomFieldsCard fieldDefs={fieldDefs} values={values} padding="0" />
      )}
    </div>
  );
}

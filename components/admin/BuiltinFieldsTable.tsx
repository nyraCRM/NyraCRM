"use client";
import { useMemo, useState } from "react";
import type { BuiltinField } from "@/lib/db/builtin-fields";

const OBJECTS = [
  { value: "lead", label: "Leads" },
  { value: "account", label: "Accounts" },
  { value: "contact", label: "Contacts" },
  { value: "opportunity", label: "Opportunities" },
  { value: "product", label: "Products" },
  { value: "document", label: "Documents" },
] as const;

const editTone: Record<BuiltinField["editableBy"], string> = {
  "Anyone with write access": "var(--t55)",
  "Admin only": "var(--pkdeep)",
  System: "var(--t40)",
};

export default function BuiltinFieldsTable({ fields }: { fields: BuiltinField[] }) {
  const [entity, setEntity] = useState<(typeof OBJECTS)[number]["value"]>("lead");
  const visible = useMemo(() => fields.filter((f) => f.entityType === entity), [fields, entity]);

  return (
    <div className="card">
      <div className="card-h">
        <h3>Built-in fields</h3>
        <div className="r">
          <span className="chip">{visible.length} on {OBJECTS.find((o) => o.value === entity)?.label}</span>
        </div>
      </div>
      <div style={{ padding: "12px 18px 0", display: "flex", gap: 8, flexWrap: "wrap" }}>
        {OBJECTS.map((o) => (
          <button
            key={o.value}
            className={"tab" + (entity === o.value ? " on" : "")}
            onClick={() => setEntity(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginTop: 8 }}>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--t55)", fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.05em" }}>
              <th style={{ padding: "10px 18px" }}>Field</th>
              <th style={{ padding: "10px 12px" }}>Editable by</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((f) => (
              <tr key={f.label} style={{ borderTop: "1px solid var(--hair)" }}>
                <td style={{ padding: "11px 18px" }}>
                  <div style={{ fontWeight: 600 }}>{f.label}</div>
                  {f.note && <div style={{ color: "var(--t40)", fontSize: 11 }}>{f.note}</div>}
                </td>
                <td style={{ padding: "11px 12px", color: editTone[f.editableBy], fontWeight: f.editableBy === "Admin only" ? 600 : 400 }}>
                  {f.editableBy}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

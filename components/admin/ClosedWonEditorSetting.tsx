"use client";
/* /o/settings' "Closed Won editor" row — clone of CurrencySetting.tsx's pattern (Admin-editable,
   read-only for everyone else, applies immediately). M168 — Sachin/Rakesh review item 15: once an
   opportunity reaches Closed Won, only this one named user may edit it (Admins always can). */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Select } from "@/components/crm/Select";
import { setClosedWonEditorUserIdAction } from "@/app/o/settings/actions";

const NONE = "__none__";

export default function ClosedWonEditorSetting({
  userId,
  users,
  editable,
}: {
  userId: string | null;
  users: { id: string; name: string }[];
  editable: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const current = userId ?? NONE;
  const label = (id: string) => (id === NONE ? "None — Admins only" : users.find((u) => u.id === id)?.name ?? "Unknown user");

  if (!editable) {
    return <span className="v">{label(current)}</span>;
  }

  return (
    <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end", gap: 2 }}>
      <Select
        value={current}
        disabled={pending}
        ariaLabel="Closed Won editor"
        size="sm"
        style={{ minWidth: 190 }}
        options={[{ value: NONE, label: "None — Admins only" }, ...users.map((u) => ({ value: u.id, label: u.name }))]}
        onChange={(value) => {
          if (!value || value === current) return;
          setErr(null);
          start(async () => {
            const r = await setClosedWonEditorUserIdAction(value === NONE ? null : value);
            if (r.ok) router.refresh();
            else setErr(r.error);
          });
        }}
      />
      {err && <span style={{ fontSize: 10, color: "var(--red)" }}>{err}</span>}
    </span>
  );
}

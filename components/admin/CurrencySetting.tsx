"use client";
/* /o/settings' "Region · currency" row — Admin-editable, read-only for everyone else. Applies
   selecting a value immediately (no separate Save step), same one-step pattern OwnerCell and
   BulkOwnerSelect already use for this kind of small inline reassignment. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Select } from "@/components/crm/Select";
import { setDefaultCurrencyAction } from "@/app/o/settings/actions";

export default function CurrencySetting({
  currency,
  options,
  editable,
}: {
  currency: string;
  options: { code: string; label: string }[];
  editable: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);

  if (!editable) {
    return <span className="v">{options.find((o) => o.code === currency)?.label ?? currency}</span>;
  }

  return (
    <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end", gap: 2 }}>
      <Select
        value={currency}
        disabled={pending}
        ariaLabel="Workspace default currency"
        size="sm"
        style={{ minWidth: 190 }}
        options={options.map((o) => ({ value: o.code, label: o.label }))}
        onChange={(code) => {
          if (!code || code === currency) return;
          setErr(null);
          start(async () => {
            const r = await setDefaultCurrencyAction(code);
            if (r.ok) router.refresh();
            else setErr(r.error);
          });
        }}
      />
      {err && <span style={{ fontSize: 10, color: "var(--red)" }}>{err}</span>}
    </span>
  );
}

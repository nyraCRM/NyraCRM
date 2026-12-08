"use client";
/* /o/settings' "Fiscal year start" row — clone of CurrencySetting.tsx's pattern (Admin-editable,
   read-only for everyone else, applies immediately). Drives lib/data/deals.ts's
   getClosedArrSummary() QTD/FYTD split on the Deals dashboard. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Select } from "@/components/crm/Select";
import { setFiscalYearStartMonthAction } from "@/app/o/settings/actions";

export default function FiscalYearSetting({
  month,
  options,
  editable,
}: {
  month: number;
  options: { value: string; label: string }[];
  editable: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const monthStr = String(month);

  if (!editable) {
    return <span className="v">{options.find((o) => o.value === monthStr)?.label ?? monthStr}</span>;
  }

  return (
    <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end", gap: 2 }}>
      <Select
        value={monthStr}
        disabled={pending}
        ariaLabel="Workspace fiscal year start month"
        size="sm"
        style={{ minWidth: 190 }}
        options={options}
        onChange={(value) => {
          if (!value || value === monthStr) return;
          setErr(null);
          start(async () => {
            const r = await setFiscalYearStartMonthAction(Number(value));
            if (r.ok) router.refresh();
            else setErr(r.error);
          });
        }}
      />
      {err && <span style={{ fontSize: 10, color: "var(--red)" }}>{err}</span>}
    </span>
  );
}

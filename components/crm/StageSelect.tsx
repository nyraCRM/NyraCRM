"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateOpportunityStage } from "@/app/d/actions";
import { type StageOption } from "@/lib/data/deals";
import { Select } from "./Select";

export default function StageSelect({
  opportunityId,
  currentStageId,
  stages,
}: {
  opportunityId: string;
  currentStageId: string | null;
  stages: StageOption[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function onChange(newStageId: string) {
    setError(null);
    start(async () => {
      const res = await updateOpportunityStage(opportunityId, newStageId);
      if (res.ok) router.refresh();
      else setError(res.error);
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
      <Select
        value={currentStageId ?? ""}
        onChange={onChange}
        disabled={pending}
        options={stages.map((s) => ({ value: s.id, label: s.label }))}
        style={{ fontSize: 12, fontWeight: 600, padding: "6px 10px", borderRadius: 8, width: "auto" }}
      />
      {error && <span className="err">{error}</span>}
    </div>
  );
}

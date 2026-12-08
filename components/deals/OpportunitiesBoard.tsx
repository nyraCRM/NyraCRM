"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import KanbanBoard, { type KanbanCard } from "@/components/board/KanbanBoard";
import { buildOpportunityStageRules } from "@/lib/pipeline/transitions";
import { AvG } from "@/components/crm/primitives";
import RecordSearch from "@/components/crm/RecordSearch";
import OwnerScopeToggle, { type OwnerScope } from "@/components/crm/OwnerScopeToggle";
import { money } from "@/lib/crm-data";
import { updateOpportunityStage } from "@/app/d/actions";
import type { OppView, StageOption } from "@/lib/data/deals";
import { MorphName } from "@/components/crm/RecordMorph";

type OppCard = OppView & KanbanCard;

export default function OpportunitiesBoard({
  rows,
  columns,
  disabled,
  disabledReason,
  stagnantDays,
  currentUserId,
  currency,
}: {
  rows: OppView[];
  columns: StageOption[];
  disabled: boolean;
  disabledReason?: string;
  stagnantDays: number;
  currentUserId?: string | null;
  currency: string;
}) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<OwnerScope>("all");
  const scoped = useMemo(() => {
    if (scope !== "mine" || !currentUserId) return rows;
    return rows.filter((o) => o.ownerId === currentUserId);
  }, [rows, scope, currentUserId]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return scoped;
    return scoped.filter((o) =>
      [o.name, o.account, o.stage, o.primaryName].filter(Boolean).join(" ").toLowerCase().includes(q)
    );
  }, [scoped, query]);

  const cards: OppCard[] = filtered.map((r) => ({
    ...r,
    id: r.id,
    columnId: r.stageId ?? r.stage,
    columnLabel: r.stage,
  }));

  return (
    <>
    <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
      <div style={{ flex: 1 }}>
        <RecordSearch value={query} onChange={setQuery} placeholder="Search opportunities…" />
      </div>
      <OwnerScopeToggle scope={scope} onChange={setScope} hidden={!currentUserId} />
    </div>
    <KanbanBoard
      pipeline="opportunity"
      columns={columns.map((c) => ({ id: c.id, label: c.label, color: c.color }))}
      rules={buildOpportunityStageRules(columns)}
      cards={cards}
      disabled={disabled}
      disabledReason={disabledReason}
      onMove={(id, toColumnId) => updateOpportunityStage(id, toColumnId)}
      renderColumnMeta={(inColumn) => `${inColumn.length} · ${money(inColumn.reduce((s, o) => s + o.value, 0), currency)}`}
      renderCard={(o, i, color) => (
        <Link href={`/d/opportunities/${o.id}`} className="card link" style={{ padding: 13, display: "block", borderLeft: `2px solid ${color}` }}>
          <MorphName kind="opportunity" id={o.id}><div style={{ fontWeight: 650, fontSize: 12.5, marginBottom: 6 }}>{o.name}</div></MorphName>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 9 }}>
            <AvG name={o.account} i={i} s={20} />
            <span style={{ fontSize: 11, color: "var(--t55)" }}>{o.account}</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontFamily: "var(--mono)", fontWeight: 700, fontSize: 12.5 }}>{money(o.value, currency)}</span>
            {o.estimated && <span style={{ fontSize: 9.5, color: "var(--t40)" }}>est.</span>}
            {o.primaryName && <span style={{ marginLeft: "auto", fontSize: 10, color: "var(--t40)" }}>{o.primaryName.split(" ")[0]}</span>}
          </div>
          {o.fromOutreach && <div style={{ marginTop: 8, fontSize: 9.5, color, fontWeight: 600 }}>↑ from Outreach</div>}
          {/* M166 — stagnant redefined from days-in-stage to days-since-last-communication. */}
          {o.daysSinceActivity != null && o.daysSinceActivity >= stagnantDays && (
            <div style={{ marginTop: 8, fontSize: 9.5, color: "var(--red)", fontWeight: 600 }}>
              Stagnant · {o.daysSinceActivity}d no activity
            </div>
          )}
        </Link>
      )}
    />
    </>
  );
}

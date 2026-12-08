"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import KanbanBoard, { type KanbanCard, type MoveOutcome } from "@/components/board/KanbanBoard";
import { AvG, Badge } from "@/components/crm/primitives";
import RecordSearch from "@/components/crm/RecordSearch";
import OwnerScopeToggle, { type OwnerScope } from "@/components/crm/OwnerScopeToggle";
import type { LeadView } from "@/lib/data/leads";
import type { LeadStatusOption } from "@/lib/data/leads";

type LeadCard = LeadView & KanbanCard;

// M91, direct ask: status is now driven entirely by what's on the record — first logged activity
// (promoteLeadToWorking), demo_date + product_type both on file (promoteLeadToDemoBooked), and the
// Outcome picker on the Lead's own page (setDemoOutcome) — so dragging a card is never the right
// way to change status anymore. Board stays as a read-only pipeline overview; disabled is always
// true here (not threaded from the page — there's no state where dragging should ever turn back
// on) rather than reusing KanbanBoard's own drag machinery for something that can never fire.
const BOARD_DISABLED_REASON =
  "Status now updates automatically — log an activity, fill in a demo date + product, or record an outcome on the lead itself. Drag is disabled.";
// KanbanBoard requires an onMove handler even when disabled=true blocks every drag from ever
// starting (dnd-kit's useDraggable({disabled}) — onDragStart never fires, so this can't be called
// in practice); a real server round-trip here would be dead code, so this just says why.
async function dragDisabled(): Promise<MoveOutcome> {
  return { ok: false, error: BOARD_DISABLED_REASON };
}

// Synthetic terminal column (M90) — a converted lead's statusId/statusLabel stay frozen at
// whatever they were right before qualifying (convertLeadToOpportunity only ever sets
// leads.converted, never touches statusId — see LeadView's own comment), so without this every
// qualified lead just sat invisibly mixed into whatever column it happened to be in, indistinguish
// -able from one still awaiting a decision. Not a real leadStatuses row — validateTransition's
// unknownOrigin/unknownTarget rules (lib/pipeline/transitions.ts) reject any drag into or out of
// it, so this is a display-only bucket, not a draggable pipeline stage.
const QUALIFIED_COLUMN_ID = "qualified";
const QUALIFIED_COLUMN_LABEL = "Qualified";
const QUALIFIED_COLOR = "#3DD680"; // mint — matches CONVERTED_COLOR in lib/data/leads.ts's own funnel

export default function LeadsBoard({
  rows,
  columns,
  currentUserId,
}: {
  rows: LeadView[];
  columns: LeadStatusOption[];
  currentUserId?: string | null;
}) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<OwnerScope>("all");
  const scoped = useMemo(() => {
    if (scope !== "mine" || !currentUserId) return rows;
    return rows.filter((l) => l.ownerId === currentUserId);
  }, [rows, scope, currentUserId]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return scoped;
    return scoped.filter((l) =>
      [l.name, l.account, l.email, l.phone, l.statusLabel]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [scoped, query]);

  const cards: LeadCard[] = filtered.map((r) => ({
    ...r,
    id: r.key,
    columnId: r.converted ? QUALIFIED_COLUMN_ID : (r.statusId ?? r.statusLabel),
    columnLabel: r.converted ? QUALIFIED_COLUMN_LABEL : r.statusLabel,
  }));

  return (
    <>
    <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
      <div style={{ flex: 1 }}>
        <RecordSearch value={query} onChange={setQuery} placeholder="Search leads…" />
      </div>
      <OwnerScopeToggle scope={scope} onChange={setScope} hidden={!currentUserId} />
    </div>
    <KanbanBoard
      pipeline="lead"
      columns={[...columns.map((c) => ({ id: c.id, label: c.label, color: c.color })), { id: QUALIFIED_COLUMN_ID, label: QUALIFIED_COLUMN_LABEL, color: QUALIFIED_COLOR }]}
      cards={cards}
      disabled
      disabledReason={BOARD_DISABLED_REASON}
      onMove={dragDisabled}
      renderColumnMeta={(inColumn) => inColumn.length}
      renderCard={(card, i) => (
        <Link
          href={card.converted && card.convertedOpportunityId ? `/d/opportunities/${card.convertedOpportunityId}` : `/o/leads/${card.key}`}
          className="card link"
          style={{ padding: 13, display: "block" }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 9 }}>
            <AvG name={card.name || "—"} i={i} s={22} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 650, fontSize: 12.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {card.name || "—"}
              </div>
              <div style={{ fontSize: 10.5, color: "var(--t40)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {card.account}
              </div>
            </div>
          </div>
          {card.doNotContact && <Badge txt="Do Not Contact" c="#EF4444" />}
        </Link>
      )}
    />
    </>
  );
}

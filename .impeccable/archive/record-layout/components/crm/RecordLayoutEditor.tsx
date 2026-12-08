"use client";
/* Configurator mode's shared drag-and-drop card layout editor — used both by the admin console's
   named-layout library (components/admin/RecordLayoutAdmin.tsx) and each record detail page's own
   per-user override. Deliberately action-agnostic: the caller supplies `onSave`/`onReset`, so this
   component has no opinion on which layer (role default vs. per-user) it's editing.

   Reordering is drag-and-drop (@dnd-kit/sortable — @dnd-kit/core is already used elsewhere in this
   app for the Kanban board, but that's a drag-between-named-columns pattern; sortable's
   SortableContext/useSortable/arrayMove is the purpose-built primitive for reordering one list).
   Placement is NOT drag-based — span is a discrete Main · Side choice (main column or side rail,
   see lib/record-layout/types.ts's isRailSpan), not a continuous
   value, so a segmented control is the right UI for it, not a corner-drag handle.

   M149: cards can be removed from the layout (not just reordered/resized) and re-added from a
   picker of everything not currently included — the fixed system cards for this entity
   (RECORD_LAYOUT_CARD_IDS) plus any custom bubbles the caller passes via `extraCards`. Removing the
   last remaining card is blocked — a record page with zero cards is a real footgun, not a valid
   configuration. */
import { useState, useTransition } from "react";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Icon } from "@/components/crm/icons";
import { RECORD_LAYOUT_CARD_IDS, RECORD_LAYOUT_CARD_LABELS, SPAN_PRESETS, isRailSpan, type LayoutEntry, type RecordLayoutEntity } from "@/lib/record-layout/types";

type Result = { ok: true; message?: string } | { ok: false; error: string };
export type ExtraCard = { cardId: string; label: string };

function Row({
  entry,
  label,
  removable,
  onSpanChange,
  onRemove,
}: {
  entry: LayoutEntry;
  label: string;
  removable: boolean;
  onSpanChange: (cardId: string, span: number) => void;
  onRemove: (cardId: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: entry.cardId });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "10px 12px",
        border: "1px solid var(--hair)",
        borderRadius: 10,
        background: "var(--surface)",
        marginBottom: 8,
      }}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Drag to reorder ${label}`}
        style={{
          background: "none",
          border: "none",
          cursor: "grab",
          display: "flex",
          alignItems: "center",
          color: "var(--t55)",
          padding: 4,
          touchAction: "none",
          fontSize: 14,
          letterSpacing: "-1px",
          lineHeight: 1,
        }}
      >
        ⠿
      </button>
      <div style={{ flex: 1, fontSize: 13, fontWeight: 600 }}>{label}</div>
      <div style={{ display: "flex", gap: 4 }}>
        {SPAN_PRESETS.map((p) => (
          <button
            key={p.span}
            type="button"
            className={"tab" + (isRailSpan(entry.span) === isRailSpan(p.span) ? " on" : "")}
            onClick={() => onSpanChange(entry.cardId, p.span)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => onRemove(entry.cardId)}
        disabled={!removable}
        aria-label={`Remove ${label} from this layout`}
        title={removable ? "Remove from this layout" : "A layout needs at least one card"}
        style={{ background: "none", border: "none", cursor: removable ? "pointer" : "not-allowed", color: "var(--t55)", display: "flex", opacity: removable ? 1 : 0.35 }}
      >
        <Icon name="x" className="attach-ic" />
      </button>
    </div>
  );
}

export default function RecordLayoutEditor({
  entity,
  initialLayout,
  extraCards = [],
  onSave,
  onReset,
  resetLabel = "Reset to app default",
}: {
  entity: RecordLayoutEntity;
  initialLayout: LayoutEntry[];
  /** Cards beyond the fixed system set for this entity — custom bubbles (M149), supplied by the
   *  caller since bubble definitions live in the DB, not this component. */
  extraCards?: ExtraCard[];
  onSave: (entity: RecordLayoutEntity, layout: LayoutEntry[]) => Promise<Result>;
  onReset?: (entity: RecordLayoutEntity) => Promise<Result>;
  resetLabel?: string;
}) {
  const [layout, setLayout] = useState(initialLayout);
  // Re-sync local edit state when the server hands us a fresh layout — after a save/reset
  // round-trips through router.refresh(), or the caller switches which entity/layout is being
  // edited. Adjusted during render rather than in an effect, since this project's
  // `set-state-in-effect` eslint rule flags that — React's own documented pattern for "reset state
  // when a prop changes".
  const [prevInitialLayout, setPrevInitialLayout] = useState(initialLayout);
  if (initialLayout !== prevInitialLayout) {
    setPrevInitialLayout(initialLayout);
    setLayout(initialLayout);
  }
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const labelFor = (cardId: string) => extraCards.find((c) => c.cardId === cardId)?.label ?? RECORD_LAYOUT_CARD_LABELS[cardId] ?? cardId;
  const allCardIds = [...RECORD_LAYOUT_CARD_IDS[entity], ...extraCards.map((c) => c.cardId)];
  const includedIds = new Set(layout.map((c) => c.cardId));
  const availableToAdd = allCardIds.filter((id) => !includedIds.has(id));

  const sensors = useSensors(useSensor(PointerSensor), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  function handleDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    setLayout((cur) => {
      const oldIndex = cur.findIndex((c) => c.cardId === active.id);
      const newIndex = cur.findIndex((c) => c.cardId === over.id);
      if (oldIndex === -1 || newIndex === -1) return cur;
      return arrayMove(cur, oldIndex, newIndex);
    });
  }

  function handleSpanChange(cardId: string, span: number) {
    setLayout((cur) => cur.map((c) => (c.cardId === cardId ? { ...c, span } : c)));
  }

  function handleRemove(cardId: string) {
    setLayout((cur) => (cur.length <= 1 ? cur : cur.filter((c) => c.cardId !== cardId)));
  }

  function handleAdd(cardId: string) {
    setLayout((cur) => [...cur, { cardId, span: 6 }]);
  }

  function save() {
    setError(null);
    setMessage(null);
    start(async () => {
      const res = await onSave(entity, layout);
      if (res.ok) setMessage(res.message ?? "Saved.");
      else setError(res.error);
    });
  }

  function reset() {
    if (!onReset) return;
    setError(null);
    setMessage(null);
    start(async () => {
      const res = await onReset(entity);
      if (!res.ok) setError(res.error);
    });
  }

  return (
    <div>
      {/* Explicit stable id: @dnd-kit's internal aria-describedby id otherwise falls back to a
          module-level auto-incrementing counter (not React's useId()), which drifts between the
          server render and the client's first render and causes a hydration mismatch — same fix
          components/board/KanbanBoard.tsx already needed for the same reason. `entity` is already a
          fixed, known string. */}
      <DndContext id={`record-layout-${entity}`} sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={layout.map((c) => c.cardId)} strategy={verticalListSortingStrategy}>
          {layout.map((entry) => (
            <Row
              key={entry.cardId}
              entry={entry}
              label={labelFor(entry.cardId)}
              removable={layout.length > 1}
              onSpanChange={handleSpanChange}
              onRemove={handleRemove}
            />
          ))}
        </SortableContext>
      </DndContext>

      {availableToAdd.length > 0 && (
        <div style={{ marginTop: 4, marginBottom: 4, display: "flex", flexWrap: "wrap", gap: 6 }}>
          {availableToAdd.map((id) => (
            <button key={id} type="button" className="chip" style={{ cursor: "pointer" }} onClick={() => handleAdd(id)}>
              <Icon name="plus" /> {labelFor(id)}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div style={{ marginTop: 8 }}>
          <span className="err">{error}</span>
        </div>
      )}
      {message && !error && (
        <div style={{ marginTop: 8, fontSize: 12, color: "var(--t55)" }}>{message}</div>
      )}

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
        {onReset && (
          <button type="button" className="pillbtn" onClick={reset} disabled={pending}>
            {resetLabel}
          </button>
        )}
        <button type="button" className="pillbtn dark" onClick={save} disabled={pending}>
          {pending ? "Saving…" : "Save layout"}
        </button>
      </div>
    </div>
  );
}

"use client";
import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  DndContext,
  DragOverlay,
  useDraggable,
  useDroppable,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  closestCorners,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { validateTransition, allowedTargets, type Pipeline, type PipelineRules } from "@/lib/pipeline/transitions";
import BoardToast from "./BoardToast";

export type KanbanColumn = { id: string; label: string; color: string };
export type KanbanCard = { id: string; columnId: string; columnLabel: string };
export type MoveOutcome = { ok: true; message?: string } | { ok: false; error: string };

function DraggableCard({ card, disabled, children }: { card: KanbanCard; disabled?: boolean; children: ReactNode }) {
  const { setNodeRef, listeners, attributes, transform, isDragging } = useDraggable({ id: card.id, disabled });
  const style = transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`, zIndex: 1 } : undefined;
  return (
    <div ref={setNodeRef} style={style} {...listeners} {...attributes} className={"bcard" + (isDragging ? " dragging" : "")}>
      {children}
    </div>
  );
}

function DroppableColumn({ column, blocked, children }: { column: KanbanColumn; blocked: boolean; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id, disabled: blocked });
  return (
    <div ref={setNodeRef} className={"bcol" + (blocked ? " drop-blocked" : "") + (isOver && !blocked ? " drop-ok" : "")}>
      {children}
    </div>
  );
}

/** Generic drag-and-drop Kanban board shared by Leads and Opportunities. Client-side validates a
 *  drag against lib/pipeline/transitions.ts (dimming disallowed columns, rejecting a drop there
 *  without ever calling the server) — the server action re-validates regardless, since the client
 *  check is only ever a UX nicety, not the source of truth. State pattern mirrors StageSelect.tsx
 *  (proven in this Next.js fork): a local mirror of `cards`, moved optimistically on drop, reverted
 *  on a server rejection. */
export default function KanbanBoard<T extends KanbanCard>({
  pipeline,
  columns,
  cards,
  renderCard,
  renderColumnMeta,
  onMove,
  disabled,
  disabledReason,
  rules,
}: {
  pipeline: Pipeline;
  columns: KanbanColumn[];
  cards: T[];
  renderCard: (card: T, index: number, color: string) => ReactNode;
  renderColumnMeta?: (inColumn: T[]) => ReactNode;
  onMove: (cardId: string, toColumnId: string) => Promise<MoveOutcome>;
  disabled?: boolean;
  disabledReason?: string;
  /** M159 — the pipeline's live, admin-editable stage/status list (see
   *  lib/pipeline/transitions.ts's buildOpportunityStageRules) — overrides the stale static
   *  fallback baked into transitions.ts. Omitted for Leads (permanently drag-disabled, see that
   *  file's own header on why it's safe to leave static there). */
  rules?: PipelineRules;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [localCards, setLocalCards] = useState<T[]>(cards);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ tone: "error" | "info"; text: string } | null>(null);

  // Resync the local mirror when fresh data arrives from the server (e.g. after router.refresh())
  // — the recommended "adjust state during render" pattern, not an effect, per React's own guidance
  // (an effect here would cause an extra render on every prop change).
  const [prevCards, setPrevCards] = useState(cards);
  if (cards !== prevCards) {
    setPrevCards(cards);
    setLocalCards(cards);
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor)
  );

  const activeCard = localCards.find((c) => c.id === activeId) ?? null;
  const allowedLabels = activeCard ? new Set(allowedTargets(pipeline, activeCard.columnLabel, rules)) : null;

  function onDragStart(e: DragStartEvent) {
    setActiveId(String(e.active.id));
  }

  function onDragEnd(e: DragEndEvent) {
    const cardId = String(e.active.id);
    setActiveId(null);
    if (!e.over) return;
    const toColumnId = String(e.over.id);
    const card = localCards.find((c) => c.id === cardId);
    if (!card || card.columnId === toColumnId) return;
    const toColumn = columns.find((c) => c.id === toColumnId);
    if (!toColumn) return;

    const check = validateTransition(pipeline, card.columnLabel, toColumn.label, rules);
    if (!check.ok) {
      setToast({ tone: "error", text: check.reason });
      return;
    }

    const prevCards = localCards;
    setLocalCards((cs) => cs.map((c) => (c.id === cardId ? { ...c, columnId: toColumnId, columnLabel: toColumn.label } : c)));
    setToast(null);
    startTransition(async () => {
      const res = await onMove(cardId, toColumnId);
      if (res.ok) {
        router.refresh();
      } else {
        setLocalCards(prevCards);
        setToast({ tone: "error", text: res.error });
      }
    });
  }

  return (
    <div>
      {disabled && disabledReason && (
        <div className="note" style={{ marginBottom: 12 }}>
          {disabledReason}
        </div>
      )}
      {/* Explicit stable id: @dnd-kit's internal aria-describedby id otherwise falls back to a
          module-level auto-incrementing counter (not React's useId()), which drifts between the
          server render and the client's first render (e.g. React Strict Mode's double-invoke in
          dev) and causes a hydration mismatch. Pipeline is already a fixed, known string. */}
      <DndContext id={`kanban-${pipeline}`} sensors={sensors} collisionDetection={closestCorners} onDragStart={onDragStart} onDragEnd={onDragEnd}>
        <div className="board">
          {columns.map((col) => {
            const inColumn = localCards.filter((c) => c.columnId === col.id);
            const blocked = Boolean(activeCard && allowedLabels && activeCard.columnId !== col.id && !allowedLabels.has(col.label));
            return (
              <DroppableColumn key={col.id} column={col} blocked={blocked}>
                <div className="bcol-h">
                  <span className="dot" style={{ background: col.color }} />
                  <span style={{ fontWeight: 700, fontSize: 12.5 }}>{col.label}</span>
                  <span style={{ marginLeft: "auto", fontFamily: "var(--mono)", fontSize: 10, color: "var(--t40)" }}>
                    {renderColumnMeta ? renderColumnMeta(inColumn) : inColumn.length}
                  </span>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {inColumn.length === 0 && (
                    <div style={{ fontSize: 11.5, color: "var(--t40)", padding: "16px 4px", textAlign: "center" }}>—</div>
                  )}
                  {inColumn.map((card, i) => (
                    <DraggableCard key={card.id} card={card} disabled={disabled}>
                      {renderCard(card, i, col.color)}
                    </DraggableCard>
                  ))}
                </div>
              </DroppableColumn>
            );
          })}
        </div>
        <DragOverlay>
          {activeCard
            ? (() => {
                const col = columns.find((c) => c.id === activeCard.columnId);
                return <div className="bcard dragging">{renderCard(activeCard, 0, col?.color ?? "#969696")}</div>;
              })()
            : null}
        </DragOverlay>
      </DndContext>
      {toast && <BoardToast tone={toast.tone} text={toast.text} onDismiss={() => setToast(null)} />}
    </div>
  );
}

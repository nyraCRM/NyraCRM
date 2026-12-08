"use client";
/* Admin → Layout's visual "design mode" for one named layout — a live preview in the same
   two-column main + side rail layout the record page renders (.recgrid2/.rcol/.cell, see
   RecordGrid.tsx) instead of RecordLayoutEditor's list-of-rows, so a card's on-screen size while
   editing matches its real size. Three independent drag/interaction surfaces:
   - Card reorder: @dnd-kit/sortable, one SortableContext across both columns, rectSortingStrategy
     since cards sit in two columns, not one list. Own DndContext (outer, one per designer).
     Dropping a card onto one in the other column moves it to that column too.
   - Column: a Main / Side toggle per card writing SPAN_PRESETS' span (same as RecordLayoutEditor).
   - Height resize: NOT dnd-kit — a raw pointer-drag on the bottom edge, snapped to
     ROW_HEIGHT_UNIT, is simpler than coercing dnd-kit's abstractions onto a continuous value.
   - Field management (M156): dragging a field chip from a shared palette onto a card was
     replaced with a per-card "+ Add field" button opening a searchable checklist
     (AddFieldPopover) plus drag-reorder of the fields already on that card. The reorder drag gets
     its OWN nested DndContext per card, fully independent of the outer card-reorder one — it's a
     different id-space (field ids, not card ids) and never needs to interact with the grid, so
     keeping them separate contexts is simpler than the old id-prefix-hack that used to tell a
     field-drag apart from a card-drag inside one shared context. */
import { useEffect, useState, useTransition } from "react";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, rectSortingStrategy, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Icon } from "@/components/crm/icons";
import Timeline from "@/components/crm/Timeline";
import CustomFieldsCard from "@/components/crm/CustomFieldsCard";
import AttachmentsCard from "@/components/deals/AttachmentsCard";
import OpportunityOverviewCard from "@/components/crm/cards/OpportunityOverviewCard";
import OpportunityMeddpiccCard from "@/components/crm/cards/OpportunityMeddpiccCard";
import ActivityTilesCard from "@/components/crm/cards/ActivityTilesCard";
import ActivityCommsTimeline from "@/components/crm/cards/ActivityCommsTimeline";
import OpportunityCommercialCard from "@/components/crm/cards/OpportunityCommercialCard";
import AccountContactsListCard from "@/components/crm/cards/AccountContactsListCard";
import OpportunitiesListCard from "@/components/crm/cards/OpportunitiesListCard";
import { msaMeta } from "@/lib/crm-data";
import type { FieldDef } from "@/components/crm/CustomFieldInputs";
import type { ExtraCard } from "@/components/crm/RecordLayoutEditor";
import {
  RECORD_LAYOUT_CARD_IDS,
  RECORD_LAYOUT_CARD_LABELS,
  RECORD_LAYOUT_ENTITY_LABELS,
  RECORD_LAYOUT_FIELD_SECTIONS,
  ROW_HEIGHT_UNIT,
  SPAN_PRESETS,
  isRailSpan,
  MIN_ROWS,
  MAX_ROWS,
  type LayoutEntry,
  type RecordLayoutEntity,
} from "@/lib/record-layout/types";

type Result = { ok: true; message?: string } | { ok: false; error: string };
export type FieldRow = { id: string; label: string; section: string | null; entityTypes: string[] };

const MIN_HEIGHT = MIN_ROWS * ROW_HEIGHT_UNIT;
const MAX_HEIGHT = MAX_ROWS * ROW_HEIGHT_UNIT;
const clampHeight = (n: number) => Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, n));

type Sensors = ReturnType<typeof useSensors>;

type SectionTarget = { kind: "section"; section: string } | { kind: "unassign" } | { kind: "invalid" };

/** Which customFieldDefs.section this card writes to when a field's added/removed — "invalid"
 *  for a card that doesn't hold arbitrary fields at all (none left among the 4 real entities as
 *  of M154, every card accepts fields; kept as a real case for defensiveness/future card types). */
function sectionTargetFor(entity: RecordLayoutEntity, cardId: string): SectionTarget {
  if (cardId.startsWith("custom:")) return { kind: "section", section: cardId };
  if (cardId === `${entity}.additional_details`) return { kind: "unassign" };
  if (RECORD_LAYOUT_FIELD_SECTIONS[entity].includes(cardId)) return { kind: "section", section: cardId };
  return { kind: "invalid" };
}

/** A field shared across multiple objects still only has one section string (M154/M155 — see
 *  lib/db/custom-fields.ts's validateFieldDefInput), so checking it in one card's Add Field
 *  popover places it there; it falls back to Additional details on every other object it's also
 *  used on. Used to annotate a shared field's row with which other objects it's used on. */
function otherEntityLabels(entityTypes: string[], self: RecordLayoutEntity): string {
  return entityTypes
    .filter((t) => t !== self)
    .map((t) => RECORD_LAYOUT_ENTITY_LABELS[t as RecordLayoutEntity] ?? t.charAt(0).toUpperCase() + t.slice(1))
    .join(", ");
}

function arraysEqual(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** One field already on a card — a drag handle to reorder it within the card, and a quick × to
 *  unassign it (back to Additional details) without opening the Add Field popover. */
function SortableFieldRow({ field, onRemove }: { field: FieldRow; onRemove: (fieldId: string) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: field.id });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
        display: "flex",
        alignItems: "center",
        gap: 6,
        padding: "3px 0",
      }}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Drag to reorder ${field.label}`}
        style={{ background: "none", border: "none", cursor: "grab", color: "var(--t40)", padding: 8, margin: -8, minWidth: 28, minHeight: 28, display: "flex", alignItems: "center", justifyContent: "center", touchAction: "none", fontSize: 12, lineHeight: 1, flexShrink: 0 }}
      >
        ⠿
      </button>
      <span style={{ flex: 1, fontSize: 11.5, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{field.label}</span>
      <button
        type="button"
        onClick={() => onRemove(field.id)}
        aria-label={`Remove ${field.label}`}
        title="Remove from this card"
        style={{ background: "none", border: "none", cursor: "pointer", color: "var(--t40)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, padding: 8, margin: -8, minWidth: 28, minHeight: 28 }}
      >
        <Icon name="x" />
      </button>
    </div>
  );
}

/** "+ Add field" popover — a searchable checklist (check what you want on this card, Save). All
 *  of the entity's fields are already loaded client-side (`allFields`), so search is a plain
 *  substring filter, no server round trip needed. Checking a field that currently lives on a
 *  DIFFERENT card moves it here on Save; unchecking one that's currently here sends it back to
 *  Additional details (`targetValue === null` means THIS card IS Additional details, so its own
 *  "currently checked" set is every field with no section at all). */
function AddFieldPopover({
  allFields,
  targetValue,
  entity,
  onAssignField,
  onClose,
}: {
  allFields: FieldRow[];
  targetValue: string | null;
  entity: RecordLayoutEntity;
  onAssignField: (fieldId: string, section: string | null) => Promise<Result>;
  onClose: () => void;
}) {
  const originallyChecked = new Set(allFields.filter((f) => f.section === targetValue).map((f) => f.id));
  const [query, setQuery] = useState("");
  const [checked, setChecked] = useState<Set<string>>(new Set(originallyChecked));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filtered = allFields.filter((f) => f.label.toLowerCase().includes(query.trim().toLowerCase()));

  function toggle(id: string) {
    setChecked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleSave() {
    const adds = [...checked].filter((id) => !originallyChecked.has(id));
    const removes = [...originallyChecked].filter((id) => !checked.has(id));
    if (adds.length === 0 && removes.length === 0) {
      onClose();
      return;
    }
    setSaving(true);
    setError(null);
    const results = await Promise.all([
      ...adds.map((id) => onAssignField(id, targetValue)),
      ...removes.map((id) => onAssignField(id, null)),
    ]);
    setSaving(false);
    const failed = results.find((r) => !r.ok) as { ok: false; error: string } | undefined;
    if (failed) {
      setError(failed.error);
      return;
    }
    onClose();
  }

  return (
    <div
      className="card"
      style={{ position: "absolute", top: "100%", left: 0, right: 0, zIndex: 10, marginTop: 4, padding: 10, maxHeight: 280, display: "flex", flexDirection: "column", gap: 8 }}
    >
      <input
        type="search"
        autoFocus
        placeholder="Search fields…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Search fields"
      />
      <div style={{ overflow: "auto", display: "flex", flexDirection: "column", gap: 2 }}>
        {filtered.length === 0 && <div style={{ fontSize: 12, color: "var(--t55)", padding: "4px 2px" }}>No fields match.</div>}
        {filtered.map((f) => (
          <label key={f.id} style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, padding: "3px 2px" }}>
            <input type="checkbox" checked={checked.has(f.id)} onChange={() => toggle(f.id)} />
            <span style={{ flex: 1, minWidth: 0 }}>{f.label}</span>
            {f.entityTypes.length > 1 && (
              <span style={{ fontSize: 9.5, color: "var(--t40)", flexShrink: 0 }}>also on {otherEntityLabels(f.entityTypes, entity)}</span>
            )}
          </label>
        ))}
      </div>
      {error && (
        <div>
          <span className="err">{error}</span>
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button type="button" className="pillbtn" onClick={onClose} disabled={saving}>
          Cancel
        </button>
        <button type="button" className="pillbtn dark" onClick={handleSave} disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}

function GridCard({
  entry,
  label,
  removable,
  sectionFields,
  entity,
  fields,
  sensors,
  onRemove,
  onSpanChange,
  onHeightResizeCommit,
  onAssignField,
  onReorderFields,
  previewContent,
}: {
  entry: LayoutEntry;
  label: string;
  removable: boolean;
  /** null = this card doesn't hold arbitrary fields at all (no Add Field affordance at all). */
  sectionFields: FieldRow[] | null;
  entity: RecordLayoutEntity;
  /** Every field for this entity — what the Add Field popover picks from. */
  fields: FieldRow[];
  /** Same sensors (pointer + keyboard) the outer card-reorder DndContext uses — reused here so
   *  this card's own field-reorder DndContext gets identical keyboard behavior. */
  sensors: Sensors;
  onRemove: (cardId: string) => void;
  onSpanChange: (cardId: string, span: number) => void;
  onHeightResizeCommit: (cardId: string, minHeight: number) => void;
  onAssignField: (fieldId: string, section: string | null) => Promise<Result>;
  onReorderFields: (orderedIds: string[]) => void;
  /** This card's real, read-only content with placeholder values (M153/M154) — what it looks
   *  like on the real record page, always shown regardless of field management below. */
  previewContent?: React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: entry.cardId });
  // Live-resize preview mirrors entry.minHeight until a drag changes it locally, then re-syncs once
  // the parent re-renders with the committed value — compare-during-render, not an effect, per this
  // app's own set-state-in-effect convention (see RecordLayoutEditor/KanbanBoard). Undefined until
  // a card's ever been dragged, meaning "auto" (this card's own content decides its height).
  const [prevHeight, setPrevHeight] = useState(entry.minHeight);
  const [liveHeight, setLiveHeight] = useState(entry.minHeight);
  if (entry.minHeight !== prevHeight) {
    setPrevHeight(entry.minHeight);
    setLiveHeight(entry.minHeight);
  }
  // Same pattern again for field order within this card — resyncs from the server-sorted
  // `sectionFields` prop whenever it actually changes (a save/refresh landed), but a local drag
  // updates it immediately without waiting on that round trip.
  const sectionFieldIds = sectionFields?.map((f) => f.id) ?? [];
  const [prevFieldIds, setPrevFieldIds] = useState(sectionFieldIds);
  const [liveFieldIds, setLiveFieldIds] = useState(sectionFieldIds);
  if (!arraysEqual(sectionFieldIds, prevFieldIds)) {
    setPrevFieldIds(sectionFieldIds);
    setLiveFieldIds(sectionFieldIds);
  }
  const fieldsById = new Map((sectionFields ?? []).map((f) => [f.id, f]));

  const [addingField, setAddingField] = useState(false);

  /** Bottom-edge handle, snapped to ROW_HEIGHT_UNIT so two cards resized to the same multiple always match exactly
   *  (the "symmetry" ask — there's no explicit row-track CSS to snap to, so the unit is the only
   *  source of alignment). Starts from the card's current rendered height when it's never been
   *  explicitly resized (entry.minHeight undefined), so the first drag doesn't jump. */
  function startResizeHeight(e: React.PointerEvent) {
    e.preventDefault();
    e.stopPropagation();
    const cardEl = (e.currentTarget as HTMLElement).closest(".card") as HTMLElement | null;
    const startY = e.clientY;
    const startHeight =
      entry.minHeight ?? Math.round((cardEl?.getBoundingClientRect().height ?? MIN_HEIGHT) / ROW_HEIGHT_UNIT) * ROW_HEIGHT_UNIT;
    function snap(deltaY: number) {
      return clampHeight(startHeight + Math.round(deltaY / ROW_HEIGHT_UNIT) * ROW_HEIGHT_UNIT);
    }
    function onMove(ev: PointerEvent) {
      setLiveHeight(snap(ev.clientY - startY));
    }
    function cleanup() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", cleanup);
    }
    function onUp(ev: PointerEvent) {
      cleanup();
      onHeightResizeCommit(entry.cardId, snap(ev.clientY - startY));
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", cleanup);
  }

  /** Keyboard alternative to the pointer-drag height handle — one row unit per arrow press. */
  function onResizeHeightKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const cardEl = (e.currentTarget as HTMLElement).closest(".card") as HTMLElement | null;
    const base = entry.minHeight ?? Math.round((cardEl?.getBoundingClientRect().height ?? MIN_HEIGHT) / ROW_HEIGHT_UNIT) * ROW_HEIGHT_UNIT;
    const next = clampHeight(base + (e.key === "ArrowDown" ? ROW_HEIGHT_UNIT : -ROW_HEIGHT_UNIT));
    setLiveHeight(next);
    onHeightResizeCommit(entry.cardId, next);
  }

  function handleFieldDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIndex = liveFieldIds.indexOf(String(active.id));
    const newIndex = liveFieldIds.indexOf(String(over.id));
    if (oldIndex === -1 || newIndex === -1) return;
    const next = arrayMove(liveFieldIds, oldIndex, newIndex);
    setLiveFieldIds(next);
    onReorderFields(next);
  }

  const targetValue = sectionTargetFor(entity, entry.cardId).kind === "unassign" ? null : entry.cardId;
  const isFieldTarget = sectionFields !== null;

  return (
    <div
      ref={setNodeRef}
      className="cell card"
      style={{
        minHeight: liveHeight,
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.4 : 1,
        position: "relative",
        padding: "12px 16px 12px 12px",
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Drag to reorder ${label}`}
          style={{ background: "none", border: "none", cursor: "grab", color: "var(--t55)", padding: 8, margin: -6, minWidth: 32, minHeight: 32, display: "flex", alignItems: "center", justifyContent: "center", touchAction: "none", fontSize: 13, lineHeight: 1, flexShrink: 0 }}
        >
          ⠿
        </button>
        <div style={{ flex: 1, fontSize: 12.5, fontWeight: 600, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</div>
        <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
          {SPAN_PRESETS.map((p) => (
            <button
              key={p.span}
              type="button"
              className={"tab" + (isRailSpan(entry.span) === isRailSpan(p.span) ? " on" : "")}
              aria-pressed={isRailSpan(entry.span) === isRailSpan(p.span)}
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
          aria-label={`Remove ${label}`}
          title={removable ? "Remove from this layout" : "A layout needs at least one card"}
          style={{ background: "none", border: "none", cursor: removable ? "pointer" : "not-allowed", color: "var(--t55)", display: "flex", alignItems: "center", justifyContent: "center", padding: 8, margin: -6, minWidth: 32, minHeight: 32, opacity: removable ? 1 : 0.35, flexShrink: 0 }}
        >
          <Icon name="x" />
        </button>
      </div>

      {previewContent && (
        <div style={{ flex: 1, minHeight: 0, maxHeight: 220, overflow: "auto", border: "1px solid var(--hair)", borderRadius: 8 }}>
          {previewContent}
        </div>
      )}

      {isFieldTarget && (
        <div style={{ position: "relative", borderTop: "1px solid var(--hair)", paddingTop: 6 }}>
          {liveFieldIds.length > 0 && (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleFieldDragEnd}>
              <SortableContext items={liveFieldIds} strategy={verticalListSortingStrategy}>
                {liveFieldIds.map((id) => {
                  const f = fieldsById.get(id);
                  return f ? <SortableFieldRow key={id} field={f} onRemove={(fieldId) => onAssignField(fieldId, null)} /> : null;
                })}
              </SortableContext>
            </DndContext>
          )}
          <button
            type="button"
            className="chip"
            style={{ cursor: "pointer", marginTop: 4 }}
            onClick={() => setAddingField(true)}
          >
            <Icon name="plus" /> Add field
          </button>
          {addingField && (
            <AddFieldPopover
              allFields={fields}
              targetValue={targetValue}
              entity={entity}
              onAssignField={onAssignField}
              onClose={() => setAddingField(false)}
            />
          )}
        </div>
      )}

      <button
        type="button"
        onPointerDown={startResizeHeight}
        onKeyDown={onResizeHeightKeyDown}
        aria-label={`Resize ${label} height. Use the up and down arrow keys.`}
        title="Drag to resize height, or use arrow keys"
        style={{ position: "absolute", left: 0, right: 0, bottom: -11, height: 22, cursor: "ns-resize", display: "flex", alignItems: "center", justifyContent: "center", touchAction: "none", background: "none", border: "none", padding: 0 }}
      >
        <div style={{ width: 22, height: 3, borderRadius: 2, background: "var(--border)" }} />
      </button>
    </div>
  );
}

export default function RecordLayoutDesigner({
  entity,
  initialLayout,
  extraCards = [],
  fields,
  onSave,
  onAssignField,
  onReorderFields,
  onDirtyChange,
}: {
  entity: RecordLayoutEntity;
  initialLayout: LayoutEntry[];
  extraCards?: ExtraCard[];
  fields: FieldRow[];
  onSave: (entity: RecordLayoutEntity, layout: LayoutEntry[]) => Promise<Result>;
  onAssignField: (fieldId: string, section: string | null) => Promise<Result>;
  onReorderFields: (orderedIds: string[]) => Promise<Result>;
  /** Reports whether `layout` has diverged from the last loaded/saved layout, so the parent can
   *  warn before discarding it (back button, switching entity tabs). */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [layout, setLayout] = useState(initialLayout);
  const [prevInitialLayout, setPrevInitialLayout] = useState(initialLayout);
  if (initialLayout !== prevInitialLayout) {
    setPrevInitialLayout(initialLayout);
    setLayout(initialLayout);
  }
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const dirty = JSON.stringify(layout) !== JSON.stringify(prevInitialLayout);
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);
  // Warns on tab close/refresh too, not just in-app navigation (which the parent's confirm covers).
  useEffect(() => {
    if (!dirty) return;
    function handler(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  // "At any point resembles the layout of the previous defaults" (M153, generalized to every
  // entity in M154) — no picker, no live record, no server round trip: every card renders its
  // real component with placeholder values, always, from the `fields` prop this component
  // already has.
  //
  // Two deliberate scope cuts (disclosed, not silent): a record's "primary details" card
  // (Lead's Contact details/Progression, Account's Details, Contact's Contact details) and Lead's
  // Research agents bubble embed genuinely live, record-specific widgets — DialerDrawer needs a
  // real phone number and an active Twilio/Telnyx session, FloqerEnrichButton calls a real
  // enrichment API, DemoOutcomeControl runs a real disqualify workflow, ResearchAgents fetches
  // mock feeds keyed to a real company name. None of that can be faked meaningfully with no
  // record selected, so these fall back to the same generic "assigned fields only" render
  // Additional Details/custom bubbles already use, same as every card does before it's ever
  // extracted into its own component. Every other card (Activity, Timeline, list cards, and
  // Opportunity's fully bespoke set) gets full real-component fidelity.
  /** Fields assigned to `section`, coerced into the minimal FieldDef shape the extracted card
   *  components need — real key/label so they show correctly, fieldType never matters since
   *  every value in this preview is empty (renderValue is only reached for non-empty values).
   *  A shared field's `section` (M154/M155) is just as real as any other field's here — it's
   *  filtered purely by section string, same as every entity's own live-page field filters are. */
  function placeholderDefs(section: string): FieldDef[] {
    return fields
      .filter((f) => f.section === section)
      .map((f) => ({ id: f.id, key: f.id, label: f.label, fieldType: "text", options: null, validation: null, required: false }));
  }

  /** A card with no dedicated preview component — just its assigned fields, generically. Covers
   *  the two scope cuts above, every entity's Additional Details, and any custom bubble. */
  function genericFallback(section: string) {
    return <CustomFieldsCard key={section} fieldDefs={placeholderDefs(section)} values={null} />;
  }

  const ZERO_TILES_3 = [
    { type: "email", label: "Email", icon: "mail" as const, c: "#1A8AF6", count: 0 },
    { type: "call", label: "Call", icon: "phone" as const, c: "#3DD680", count: 0 },
    { type: "meeting", label: "Meeting", icon: "calendar" as const, c: "#8B78F5", count: 0 },
  ];
  const ZERO_TILES_4 = [
    ...ZERO_TILES_3.slice(0, 2),
    { type: "sms", label: "Text", icon: "message" as const, c: "#5FC4F0", count: 0 },
    ZERO_TILES_3[2],
  ];

  function entityCardMap(): Record<string, React.ReactNode> {
    switch (entity) {
      case "lead":
        return {
          "lead.contact_details": genericFallback("lead.contact_details"),
          "lead.progression": genericFallback("lead.progression"),
          "lead.activity": <ActivityTilesCard tiles={ZERO_TILES_4} columns={4} />,
          "lead.research_agents": genericFallback("lead.research_agents"),
          "lead.timeline": <Timeline items={[]} />,
          "lead.additional_details": additionalDetailsFallback(),
        };
      case "account":
        return {
          "account.details": genericFallback("account.details"),
          "account.activity": <ActivityTilesCard tiles={ZERO_TILES_3} />,
          "account.contacts": <AccountContactsListCard items={[]} />,
          "account.opportunities": <OpportunitiesListCard items={[]} currency="USD" />,
          "account.timeline": <Timeline items={[]} />,
          "account.additional_details": additionalDetailsFallback(),
        };
      case "contact":
        return {
          "contact.contact_details": genericFallback("contact.contact_details"),
          "contact.activity": <ActivityTilesCard tiles={ZERO_TILES_3} />,
          "contact.opportunities": <OpportunitiesListCard items={[]} currency="USD" emptyText="No opportunity yet. A booked demo opens one." />,
          "contact.timeline": <Timeline items={[]} />,
          "contact.additional_details": additionalDetailsFallback(),
        };
      case "opportunity":
        return {
          "opportunity.overview": (
            <OpportunityOverviewCard
              name="Opportunity name"
              value="—"
              estimated
              sourceLabel={null}
              overviewFieldDefs={placeholderDefs("opportunity.overview")}
              customFields={null}
            />
          ),
          "opportunity.timeline": <Timeline items={[]} />,
          "opportunity.meddpicc": (
            <OpportunityMeddpiccCard
              rows={[
                { label: "Metrics", value: null, contactId: null, kind: "text" },
                { label: "Economic Buyer", value: null, contactId: null, kind: "contact" },
                { label: "Decision Criteria", value: null, contactId: null, kind: "text" },
                { label: "Decision Process", value: null, contactId: null, kind: "text" },
                { label: "Paper Process", value: null, contactId: null, kind: "text" },
                { label: "Identify Pain", value: null, contactId: null, kind: "text" },
                { label: "Champion", value: null, contactId: null, kind: "contact" },
                { label: "Competition", value: null, contactId: null, kind: "text" },
              ]}
              meddpiccFieldDefs={placeholderDefs("opportunity.meddpicc")}
              customFields={null}
            />
          ),
          "opportunity.activity": <ActivityCommsTimeline items={[]} />,
          "opportunity.commercial": (
            <OpportunityCommercialCard
              opportunityId=""
              docStatus={null}
              docNo={null}
              msa={null}
              msaMeta={msaMeta}
              commercialFieldDefs={placeholderDefs("opportunity.commercial")}
              customFields={null}
              selectedProducts={[]}
              availableProducts={[]}
              productsEditable={false}
              onSaveProducts={async () => ({ ok: false, error: "Preview only — edit fields from the record page." })}
            />
          ),
          "opportunity.attachments": (
            <AttachmentsCard
              opportunityId=""
              attachments={[]}
              createAction={async () => ({ ok: false, error: "Preview only — edit fields from the record page." })}
              deleteAction={async () => ({ ok: false, error: "Preview only — edit fields from the record page." })}
              editable={false}
              extraFieldDefs={placeholderDefs("opportunity.attachments")}
              extraFieldValues={null}
            />
          ),
          "opportunity.additional_details": additionalDetailsFallback(),
        };
    }
  }

  /** Every entity's Additional Details shows every field not claimed by one of its own sections —
   *  RECORD_LAYOUT_FIELD_SECTIONS[entity] is exactly that claimed-sections list already, and
   *  `extraCards` is this entity's own bubbles. A shared field's section (M154/M155) can now
   *  legitimately be a fixed section OR a bubble belonging to a DIFFERENT one of its objects —
   *  that's neither "claimed" nor "my own bubble", so it correctly falls through to here instead
   *  of the old blanket "any custom: section is somebody's bubble, hide it" rule, which would have
   *  made a field placed on a foreign bubble invisible everywhere. */
  function additionalDetailsFallback() {
    const claimed = new Set(RECORD_LAYOUT_FIELD_SECTIONS[entity]);
    const ownBubbleSections = new Set(extraCards.map((c) => c.cardId));
    return (
      <CustomFieldsCard
        fieldDefs={fields
          .filter((f) => !f.section || (!claimed.has(f.section) && !ownBubbleSections.has(f.section)))
          .map((f) => ({ id: f.id, key: f.id, label: f.label, fieldType: "text", options: null, validation: null, required: false }))}
        values={null}
        systemFields={[
          { label: "Created date", value: "—" },
          { label: "Created by", value: "—" },
          { label: "Activity", value: "—" },
        ]}
      />
    );
  }

  const previewCardMap: Record<string, React.ReactNode> = {
    ...entityCardMap(),
    ...Object.fromEntries(extraCards.map((c) => [c.cardId, genericFallback(c.cardId)])),
  };

  const labelFor = (cardId: string) => extraCards.find((c) => c.cardId === cardId)?.label ?? RECORD_LAYOUT_CARD_LABELS[cardId] ?? cardId;
  const allCardIds = [...RECORD_LAYOUT_CARD_IDS[entity], ...extraCards.map((c) => c.cardId)];
  const includedIds = new Set(layout.map((c) => c.cardId));
  const availableToAdd = allCardIds.filter((id) => !includedIds.has(id));

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  function handleDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    setLayout((cur) => {
      const oldIndex = cur.findIndex((c) => c.cardId === active.id);
      const newIndex = cur.findIndex((c) => c.cardId === over.id);
      if (oldIndex === -1 || newIndex === -1) return cur;
      // Dropped onto a card in the other column → take that card's column too.
      const target = cur[newIndex];
      const moved = arrayMove(cur, oldIndex, newIndex);
      return isRailSpan(cur[oldIndex].span) === isRailSpan(target.span)
        ? moved
        : moved.map((c) => (c.cardId === active.id ? { ...c, span: target.span } : c));
    });
  }

  async function handleAssignField(fieldId: string, section: string | null): Promise<Result> {
    setError(null);
    const res = await onAssignField(fieldId, section);
    if (!res.ok) setError(res.error);
    return res;
  }

  function handleReorderFields(orderedIds: string[]) {
    setError(null);
    start(async () => {
      const res = await onReorderFields(orderedIds);
      if (!res.ok) setError(res.error);
    });
  }

  function handleSpanChange(cardId: string, span: number) {
    setLayout((cur) => cur.map((c) => (c.cardId === cardId ? { ...c, span } : c)));
  }

  function handleHeightResizeCommit(cardId: string, minHeight: number) {
    setLayout((cur) => cur.map((c) => (c.cardId === cardId ? { ...c, minHeight } : c)));
  }

  function handleRemove(cardId: string) {
    setLayout((cur) => (cur.length <= 1 ? cur : cur.filter((c) => c.cardId !== cardId)));
  }

  function handleAdd(cardId: string) {
    setLayout((cur) => [...cur, { cardId, span: SPAN_PRESETS[0].span }]);
  }

  // Same split as RecordGrid: a card's span picks its column, each column stacks in layout order.
  const mainEntries = layout.filter((e) => !isRailSpan(e.span));
  const railEntries = layout.filter((e) => isRailSpan(e.span));

  function renderCard(entry: LayoutEntry) {
    const target = sectionTargetFor(entity, entry.cardId);
    const sectionFields =
      target.kind === "invalid" ? null : fields.filter((f) => (target.kind === "unassign" ? f.section === null : f.section === target.section));
    return (
      <GridCard
        key={entry.cardId}
        entry={entry}
        label={labelFor(entry.cardId)}
        removable={layout.length > 1}
        sectionFields={sectionFields}
        entity={entity}
        fields={fields}
        sensors={sensors}
        onRemove={handleRemove}
        onSpanChange={handleSpanChange}
        onHeightResizeCommit={handleHeightResizeCommit}
        onAssignField={handleAssignField}
        onReorderFields={handleReorderFields}
        previewContent={previewCardMap[entry.cardId]}
      />
    );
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

  return (
    <div>
      <DndContext id={`record-layout-designer-${entity}`} sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={[...mainEntries, ...railEntries].map((c) => c.cardId)} strategy={rectSortingStrategy}>
          <div className={"recgrid2" + (mainEntries.length && railEntries.length ? "" : " one")} style={{ marginTop: 0 }}>
            {mainEntries.length > 0 && <div className="rcol main">{mainEntries.map(renderCard)}</div>}
            {railEntries.length > 0 && <div className="rcol rail">{railEntries.map(renderCard)}</div>}
          </div>
        </SortableContext>

        {availableToAdd.length > 0 && (
          <div style={{ marginTop: 12, display: "flex", flexWrap: "wrap", gap: 6 }}>
            {availableToAdd.map((id) => (
              <button key={id} type="button" className="chip" style={{ cursor: "pointer" }} onClick={() => handleAdd(id)}>
                <Icon name="plus" /> {labelFor(id)}
              </button>
            ))}
          </div>
        )}
      </DndContext>

      {error && (
        <div style={{ marginTop: 10 }}>
          <span className="err">{error}</span>
        </div>
      )}
      {message && !error && <div style={{ marginTop: 10, fontSize: 12, color: "var(--t55)" }}>{message}</div>}

      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
        <button type="button" className="pillbtn dark" onClick={save} disabled={pending}>
          {pending ? "Saving…" : "Save layout"}
        </button>
      </div>
    </div>
  );
}

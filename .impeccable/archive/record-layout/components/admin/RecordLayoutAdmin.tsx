"use client";
/* Admin → Layout — named record-detail-page layout library + per-role default assignment (M149).
   An admin builds any number of named layouts per entity and assigns one as the default for each
   role; a signed-in user's own override, set from the record page itself, still wins over whichever
   role-layout applies — see lib/record-layout/resolve.ts. M150: editing a specific layout opens
   RecordLayoutDesigner's visual grid canvas (drag-to-reorder, drag-to-resize snapped to grid
   columns, and drag a Fields-tab field straight onto a card) instead of RecordLayoutEditor's list
   of rows — that simpler list editor is still what each record page's own per-user "Edit layout"
   toggle uses (RecordLayoutToggle.tsx), unchanged. */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "@/components/crm/icons";
import { type ExtraCard } from "@/components/crm/RecordLayoutEditor";
import RecordLayoutDesigner from "@/components/admin/RecordLayoutDesigner";
import {
  createRecordLayoutAction,
  renameRecordLayoutAction,
  updateRecordLayoutContentAction,
  deleteRecordLayoutAction,
  assignRoleLayoutAction,
  unassignRoleLayoutAction,
  createBubbleAction,
  deleteBubbleAction,
  assignFieldSectionAction,
  reorderFieldDefsAction,
} from "@/app/admin/actions";
import { DEFAULT_LAYOUTS } from "@/lib/record-layout/defaults";
import { RECORD_LAYOUT_ENTITIES, RECORD_LAYOUT_ENTITY_LABELS, type LayoutEntry, type RecordLayoutEntity } from "@/lib/record-layout/types";
import type { Role } from "@/lib/auth/constants";

type RecordLayoutRow = { id: string; entityType: RecordLayoutEntity; name: string; layout: LayoutEntry[] };
type RoleAssignment = { role: Role; layoutId: string };
type BubbleRow = { id: string; entityType: RecordLayoutEntity; title: string };
type FieldRow = { id: string; label: string; section: string | null; entityTypes: string[] };

const NO_ASSIGNMENT = "";

/** Mirrors lib/db/record-layout-bubbles.ts's bubbleSectionKey — inlined rather than imported since
 *  that module is server-only (pulls in the DB schema). */
function bubbleSectionKey(bubbleId: string): string {
  return `custom:${bubbleId}`;
}

/** A field shared across multiple objects still only has one section string (M154 follow-up —
 *  see lib/db/custom-fields.ts's validateFieldDefInput), so assigning it to this bubble places it
 *  here on THIS object; it falls back to Additional details on every other object it's also used
 *  on. Used to annotate a shared field's row with which other objects it's used on. */
function otherEntityLabels(entityTypes: string[], self: RecordLayoutEntity): string {
  return entityTypes
    .filter((t) => t !== self)
    .map((t) => RECORD_LAYOUT_ENTITY_LABELS[t as RecordLayoutEntity] ?? t.charAt(0).toUpperCase() + t.slice(1))
    .join(", ");
}

/** Inline field picker for one bubble — checking a field assigns it (`section = "custom:"+bubbleId`),
 *  unchecking sends it back to Additional details (`section = null`). Lets an admin assign fields to
 *  a bubble right here instead of round-tripping through Admin → Fields per field. */
function BubbleFieldPicker({ bubbleId, fields, entity }: { bubbleId: string; fields: FieldRow[]; entity: RecordLayoutEntity }) {
  const router = useRouter();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const sectionKey = bubbleSectionKey(bubbleId);

  async function toggle(field: FieldRow, checked: boolean) {
    setPendingId(field.id);
    await assignFieldSectionAction(field.id, checked ? sectionKey : null);
    setPendingId(null);
    router.refresh();
  }

  if (fields.length === 0) {
    return <div style={{ fontSize: 11.5, color: "var(--t40)", padding: "2px 0 8px" }}>No fields defined for this object yet — add one in Admin → Fields.</div>;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, padding: "2px 0 8px", maxWidth: 340 }}>
      {fields.map((f) => {
        const shared = f.entityTypes.length > 1;
        const assignedElsewhere = f.section && f.section !== sectionKey;
        return (
          <label key={f.id} style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, opacity: pendingId === f.id ? 0.5 : 1 }}>
            <input
              type="checkbox"
              checked={f.section === sectionKey}
              disabled={pendingId === f.id}
              onChange={(e) => toggle(f, e.target.checked)}
            />
            {f.label}
            {shared && <span style={{ color: "var(--t40)", fontSize: 10.5 }}>(shared with {otherEntityLabels(f.entityTypes, entity)})</span>}
            {assignedElsewhere && <span style={{ color: "var(--t40)", fontSize: 10.5 }}>(in another bubble)</span>}
          </label>
        );
      })}
    </div>
  );
}

export default function RecordLayoutAdmin({
  layouts,
  assignments,
  roles,
  bubbles,
  fields,
  extraCardsByEntity,
}: {
  layouts: Record<RecordLayoutEntity, RecordLayoutRow[]>;
  assignments: Record<RecordLayoutEntity, RoleAssignment[]>;
  roles: readonly Role[];
  bubbles: Record<RecordLayoutEntity, BubbleRow[]>;
  fields: Record<RecordLayoutEntity, FieldRow[]>;
  extraCardsByEntity: Record<RecordLayoutEntity, ExtraCard[]>;
}) {
  const router = useRouter();
  const [entity, setEntity] = useState<RecordLayoutEntity>("lead");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [creatingBubble, setCreatingBubble] = useState(false);
  const [newBubbleName, setNewBubbleName] = useState("");
  const [expandedBubbleId, setExpandedBubbleId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [designerDirty, setDesignerDirty] = useState(false);

  const entityLayouts = layouts[entity] ?? [];
  const entityAssignments = new Map((assignments[entity] ?? []).map((a) => [a.role, a.layoutId]));
  const entityBubbles = bubbles[entity] ?? [];
  const entityFields = fields[entity] ?? [];
  const selected = entityLayouts.find((l) => l.id === selectedId) ?? null;

  function selectEntity(e: RecordLayoutEntity) {
    if (selectedId && designerDirty && !window.confirm("You have unsaved layout changes. Discard them?")) return;
    setEntity(e);
    setSelectedId(null);
    setCreating(false);
    setCreatingBubble(false);
    setError(null);
    setDesignerDirty(false);
  }

  async function createLayout(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const name = newName.trim();
    if (!name) return;
    setPending(true);
    const res = await createRecordLayoutAction(entity, name, DEFAULT_LAYOUTS[entity]);
    setPending(false);
    if (!res.ok) return setError(res.error);
    setNewName("");
    setCreating(false);
    router.refresh();
  }

  async function deleteLayout(id: string) {
    setError(null);
    const res = await deleteRecordLayoutAction(id);
    if (!res.ok) return setError(res.error);
    if (selectedId === id) setSelectedId(null);
    router.refresh();
  }

  async function renameLayout(id: string, name: string) {
    setError(null);
    const res = await renameRecordLayoutAction(id, name);
    if (!res.ok) setError(res.error);
    router.refresh();
  }

  async function saveLayoutContent(_: RecordLayoutEntity, layout: LayoutEntry[]) {
    const res = await updateRecordLayoutContentAction(entity, selected!.id, layout);
    if (res.ok) router.refresh();
    return res;
  }

  async function assignField(fieldId: string, section: string | null) {
    const res = await assignFieldSectionAction(fieldId, section);
    if (res.ok) router.refresh();
    return res;
  }

  async function reorderFields(orderedIds: string[]) {
    const res = await reorderFieldDefsAction(orderedIds);
    if (res.ok) router.refresh();
    return res;
  }

  async function createBubble(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const title = newBubbleName.trim();
    if (!title) return;
    setPending(true);
    const res = await createBubbleAction(entity, title);
    setPending(false);
    if (!res.ok) return setError(res.error);
    setNewBubbleName("");
    setCreatingBubble(false);
    router.refresh();
  }

  async function deleteBubble(id: string) {
    setError(null);
    const res = await deleteBubbleAction(id);
    if (!res.ok) return setError(res.error);
    router.refresh();
  }

  async function onAssignChange(role: Role, layoutId: string) {
    setError(null);
    const res = layoutId ? await assignRoleLayoutAction(entity, role, layoutId) : await unassignRoleLayoutAction(entity, role);
    if (!res.ok) setError(res.error);
    router.refresh();
  }

  return (
    <div className="card">
      <div className="card-h">
        <h3>Record layouts</h3>
        <div className="r">
          {RECORD_LAYOUT_ENTITIES.map((e) => (
            <button key={e} type="button" className={"tab" + (entity === e ? " on" : "")} onClick={() => selectEntity(e)}>
              {RECORD_LAYOUT_ENTITY_LABELS[e]}
            </button>
          ))}
        </div>
      </div>

      <div style={{ padding: 16 }}>
        {error && (
          <div style={{ marginBottom: 12 }}>
            <span className="err">{error}</span>
          </div>
        )}

        {!selected ? (
          <>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>Role defaults</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 20 }}>
              {roles.map((role) => (
                <div key={role} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 12.5, width: 90, flexShrink: 0 }}>{role}</span>
                  <select
                    value={entityAssignments.get(role) ?? NO_ASSIGNMENT}
                    onChange={(e) => onAssignChange(role, e.target.value)}
                    style={{ flex: 1, maxWidth: 260 }}
                  >
                    <option value={NO_ASSIGNMENT}>— App default —</option>
                    {entityLayouts.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>Layouts</div>
            {entityLayouts.length === 0 && (
              <div style={{ fontSize: 12, color: "var(--t55)", marginBottom: 12 }}>No named layouts yet — every role uses the app default.</div>
            )}
            {entityLayouts.map((l) => (
              <div key={l.id} className="assoc" style={{ cursor: "default" }}>
                <span style={{ flex: 1, fontWeight: 600, fontSize: 12.5 }}>{l.name}</span>
                <button type="button" className="pillbtn" onClick={() => setSelectedId(l.id)}>
                  Edit
                </button>
                <button type="button" className="pillbtn" onClick={() => deleteLayout(l.id)}>
                  <Icon name="trash" />
                </button>
              </div>
            ))}

            <div style={{ marginTop: 14 }}>
              {creating ? (
                <form onSubmit={createLayout} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <input
                    autoFocus
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="e.g. Sales rep view"
                    style={{ flex: 1, maxWidth: 260 }}
                  />
                  <button type="button" className="pillbtn" onClick={() => { setCreating(false); setNewName(""); }} disabled={pending}>
                    Cancel
                  </button>
                  <button type="submit" className="pillbtn dark" disabled={pending}>
                    {pending ? "Creating…" : "Create"}
                  </button>
                </form>
              ) : (
                <button type="button" className="pillbtn dark" onClick={() => setCreating(true)}>
                  <Icon name="plus" /> New layout
                </button>
              )}
            </div>

            <div style={{ fontSize: 12, fontWeight: 600, margin: "20px 0 8px" }}>Custom bubbles</div>
            <div style={{ fontSize: 11.5, color: "var(--t55)", marginBottom: 10 }}>
              Admin-created cards — assign fields to one from Admin → Fields (its Section picker lists these too), then add it to a layout above.
            </div>
            {entityBubbles.length === 0 && (
              <div style={{ fontSize: 12, color: "var(--t55)", marginBottom: 12 }}>No custom bubbles yet.</div>
            )}
            {entityBubbles.map((b) => (
              <div key={b.id} style={{ marginBottom: 4 }}>
                <div className="assoc" style={{ cursor: "default" }}>
                  <span style={{ flex: 1, fontWeight: 600, fontSize: 12.5 }}>{b.title}</span>
                  <button type="button" className="pillbtn" onClick={() => setExpandedBubbleId((cur) => (cur === b.id ? null : b.id))}>
                    {expandedBubbleId === b.id ? "Hide fields" : "Assign fields"}
                  </button>
                  <button type="button" className="pillbtn" onClick={() => deleteBubble(b.id)}>
                    <Icon name="trash" />
                  </button>
                </div>
                {expandedBubbleId === b.id && (
                  <div style={{ padding: "6px 0 0 4px" }}>
                    <BubbleFieldPicker bubbleId={b.id} fields={entityFields} entity={entity} />
                  </div>
                )}
              </div>
            ))}
            <div style={{ marginTop: 10 }}>
              {creatingBubble ? (
                <form onSubmit={createBubble} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <input
                    autoFocus
                    value={newBubbleName}
                    onChange={(e) => setNewBubbleName(e.target.value)}
                    placeholder="e.g. Deal risk factors"
                    style={{ flex: 1, maxWidth: 260 }}
                  />
                  <button type="button" className="pillbtn" onClick={() => { setCreatingBubble(false); setNewBubbleName(""); }} disabled={pending}>
                    Cancel
                  </button>
                  <button type="submit" className="pillbtn dark" disabled={pending}>
                    {pending ? "Creating…" : "Create"}
                  </button>
                </form>
              ) : (
                <button type="button" className="pillbtn" onClick={() => setCreatingBubble(true)}>
                  <Icon name="plus" /> New bubble
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
              <button
                type="button"
                className="back"
                onClick={() => {
                  if (designerDirty && !window.confirm("You have unsaved layout changes. Discard them?")) return;
                  setSelectedId(null);
                  setDesignerDirty(false);
                }}
                style={{ padding: 0 }}
              >
                <Icon name="arrowleft" />
              </button>
              <input
                defaultValue={selected.name}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v && v !== selected.name) renameLayout(selected.id, v);
                }}
                style={{ fontWeight: 700, fontSize: 14, flex: 1, maxWidth: 320 }}
              />
            </div>
            <RecordLayoutDesigner
              key={selected.id}
              entity={entity}
              initialLayout={selected.layout}
              extraCards={extraCardsByEntity[entity]}
              fields={entityFields}
              onSave={saveLayoutContent}
              onAssignField={assignField}
              onReorderFields={reorderFields}
              onDirtyChange={setDesignerDirty}
            />
          </>
        )}
      </div>
    </div>
  );
}

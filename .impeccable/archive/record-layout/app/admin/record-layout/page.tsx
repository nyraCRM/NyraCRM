import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import RecordLayoutAdmin from "@/components/admin/RecordLayoutAdmin";
import { authEnabled } from "@/lib/auth/config";
import { requireAdmin } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { listRecordLayouts, listRoleAssignments } from "@/lib/db/record-layouts";
import { listCustomBubbles, bubbleSectionKey } from "@/lib/db/record-layout-bubbles";
import { listFieldDefs } from "@/lib/db/custom-fields";
import { RECORD_LAYOUT_ENTITIES, type RecordLayoutEntity } from "@/lib/record-layout/types";
import { ROLES } from "@/lib/auth/constants";

export const metadata = { title: "Admin · Layout — Nyra" };
export const dynamic = "force-dynamic";

export default async function AdminRecordLayoutPage() {
  if (!authEnabled()) {
    return (
      <>
        <Hero
          eyebrow={<>Layout <Sep /> record pages</>}
          lead="Shape the"
          res="record page."
          stats="Build named layouts and assign one as the default per role, for every Lead/Account/Contact/Opportunity detail page. Available once the workspace is in production mode."
        />
        <div style={{ height: 20 }} />
        <div className="note">
          <Icon name="sparkles" />
          <span>
            The admin console is live in <b>production mode</b> only. Connect a database and set{" "}
            <code>SESSION_SECRET</code>, then sign in — layout management appears here.
          </span>
        </div>
      </>
    );
  }

  await requireAdmin();
  const db = getDb();
  const [layoutsByEntity, assignmentsByEntity, bubblesByEntity, allFields] = await Promise.all([
    Promise.all(RECORD_LAYOUT_ENTITIES.map(async (entity) => [entity, await listRecordLayouts(db, entity)] as const)),
    Promise.all(RECORD_LAYOUT_ENTITIES.map(async (entity) => [entity, await listRoleAssignments(db, entity)] as const)),
    Promise.all(RECORD_LAYOUT_ENTITIES.map(async (entity) => [entity, await listCustomBubbles(db, entity)] as const)),
    listFieldDefs(db),
  ]);
  const layouts = Object.fromEntries(layoutsByEntity) as Record<RecordLayoutEntity, Awaited<ReturnType<typeof listRecordLayouts>>>;
  const assignments = Object.fromEntries(assignmentsByEntity) as Record<RecordLayoutEntity, Awaited<ReturnType<typeof listRoleAssignments>>>;
  const bubbles = Object.fromEntries(bubblesByEntity) as Record<RecordLayoutEntity, Awaited<ReturnType<typeof listCustomBubbles>>>;
  const extraCardsByEntity = Object.fromEntries(
    bubblesByEntity.map(([entity, b]) => [entity, b.map((row) => ({ cardId: bubbleSectionKey(row.id), label: row.title }))] as const)
  ) as Record<RecordLayoutEntity, { cardId: string; label: string }[]>;
  // Every field that applies to this entity, including ones shared with other objects too — a
  // shared field can't actually be placed in a specific card (validateFieldDefInput drops its
  // section back to null the moment entityTypes.length > 1, since e.g. "Contact details" is a
  // different card on Lead than on Contact), but it still needs to be visible here so an admin
  // isn't left wondering where the rest of their fields went. RecordLayoutAdmin/
  // RecordLayoutDesigner render a shared field as a locked, non-draggable chip instead of hiding
  // it outright.
  const fieldsByEntity = Object.fromEntries(
    RECORD_LAYOUT_ENTITIES.map((entity) => [
      entity,
      allFields
        .filter((f) => f.entityTypes.includes(entity))
        .map((f) => ({ id: f.id, label: f.label, section: f.section, entityTypes: f.entityTypes })),
    ] as const)
  ) as Record<RecordLayoutEntity, { id: string; label: string; section: string | null; entityTypes: string[] }[]>;

  return (
    <>
      <Hero
        eyebrow={<>Layout <Sep /> record pages</>}
        lead="Shape the"
        res="record page."
        stats="Build named layouts on a visual grid — drag to reorder, drag the edge to resize, drag a field from the list below straight onto a card — and assign one as the default per role. Any signed-in user can still further customize their own view from the record page itself."
      />
      <div style={{ height: 18 }} />
      <RecordLayoutAdmin layouts={layouts} assignments={assignments} roles={ROLES} bubbles={bubbles} fields={fieldsByEntity} extraCardsByEntity={extraCardsByEntity} />
    </>
  );
}

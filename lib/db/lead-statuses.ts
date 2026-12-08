/* Role-based lookups + admin CRUD for lead_statuses (M136-M139). Every place that used to hardcode
   ensureLeadStatus(db, "Open"/"Working"/"Demo Booked"/"Disqualified"/"Pending Qualification", ...)
   or compare a status's `.label` against one of those five strings now goes through the lookup
   half below instead, keyed by a stable role — so the CRUD half (createLeadStatus/
   updateLeadStatus/deleteLeadStatus/reorderLeadStatuses, wired into Admin → Pipeline by
   app/admin/actions.ts) can freely rename, recolor, and reorder any status without silently
   breaking the demo-qualification state machine or auto-promotion-on-activity. */
import { eq, ne, and, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { leadStatuses, leads } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export const LEAD_STATUS_ROLES = ["open", "working", "demo_booked", "pending_qualification", "disqualified"] as const;
export type LeadStatusRole = (typeof LEAD_STATUS_ROLES)[number];

export const LEAD_STATUS_ROLE_LABELS: Record<LeadStatusRole, string> = {
  open: "Open",
  working: "Working",
  demo_booked: "Demo Booked",
  pending_qualification: "Pending Qualification",
  disqualified: "Disqualified",
};

/** Roles that sit outside the ordered Open → Working → Demo Booked sequence — reachable/re-openable
 *  from anywhere, same concept lib/pipeline/transitions.ts already called "terminal" for the
 *  hardcoded label list this module replaces. */
export function isTerminalRole(role: string | null): boolean {
  return role === "pending_qualification" || role === "disqualified";
}

const ROLE_DEFAULTS: Record<LeadStatusRole, { label: string; color: string; position: number }> = {
  open: { label: "Open", color: "#969696", position: 0 },
  working: { label: "Working", color: "#1A8AF6", position: 1 },
  demo_booked: { label: "Demo Booked", color: "#3DD680", position: 2 },
  pending_qualification: { label: "Pending Qualification", color: "#8B78F5", position: 3 },
  disqualified: { label: "Disqualified", color: "#EF4444", position: 4 },
};

/** Find-or-create the status row currently tagged with this system role. A fresh/unseeded database
 *  (or one migrated before this role column existed and not yet backfilled — see
 *  0037_lead_status_system_role.sql) falls back to find-or-create by the role's default English
 *  label, tagging it with the role if a matching label already exists — same
 *  "resilient on an unseeded database" convention lib/db/reference.ts's ensureLeadStatus always
 *  used. Once a role is assigned, only the admin CRUD's reassignment path can move it; this
 *  function never steals a role away from whatever status already holds it. */
export async function getOrCreateStatusByRole(db: AnyPgDb, role: LeadStatusRole) {
  const [holder] = await db.select().from(leadStatuses).where(eq(leadStatuses.systemRole, role)).limit(1);
  if (holder) return holder;

  const def = ROLE_DEFAULTS[role];
  const [existingByLabel] = await db.select().from(leadStatuses).where(eq(leadStatuses.label, def.label)).limit(1);
  if (existingByLabel) {
    const [tagged] = await db
      .update(leadStatuses)
      .set({ systemRole: role })
      .where(eq(leadStatuses.id, existingByLabel.id))
      .returning();
    return tagged;
  }

  const [created] = await db.insert(leadStatuses).values({ ...def, systemRole: role }).returning();
  return created;
}

/* ============================ Admin CRUD (Admin → Pipeline) ============================ */

export async function listLeadStatusRows(db: AnyPgDb) {
  return db.select().from(leadStatuses).orderBy(leadStatuses.position);
}

export type NewLeadStatusInput = { label: string; color?: string | null };

/** New statuses are always plain, role-less rows — a role can only ever land on one of the 5
 *  seeded defaults (see ROLE_DEFAULTS above), never assigned through this generic create path. */
export async function createLeadStatus(db: AnyPgDb, input: NewLeadStatusInput) {
  const label = input.label.trim();
  if (!label) throw new Error("Label is required.");
  const [existing] = await db.select().from(leadStatuses).where(eq(leadStatuses.label, label)).limit(1);
  if (existing) throw new Error(`A status called "${label}" already exists.`);

  const [maxRow] = await db.select({ max: sql<number>`coalesce(max(${leadStatuses.position}), -1)` }).from(leadStatuses);
  const position = Number(maxRow?.max ?? -1) + 1;
  const [created] = await db.insert(leadStatuses).values({ label, color: input.color ?? null, position }).returning();
  return created;
}

export type UpdateLeadStatusInput = { label?: string; color?: string | null };

/** Rename/recolor — deliberately unrestricted, including for the 5 system-role statuses (that's
 *  the entire point of the role/label split: renaming "Working" doesn't touch its role, so
 *  automation keeps finding it). Position is reordered separately, see reorderLeadStatuses. */
export async function updateLeadStatus(db: AnyPgDb, id: string, input: UpdateLeadStatusInput) {
  const set: Record<string, unknown> = {};
  if (input.label !== undefined) {
    const label = input.label.trim();
    if (!label) throw new Error("Label is required.");
    const [dupe] = await db.select().from(leadStatuses).where(and(eq(leadStatuses.label, label), ne(leadStatuses.id, id))).limit(1);
    if (dupe) throw new Error(`A status called "${label}" already exists.`);
    set.label = label;
  }
  if (input.color !== undefined) set.color = input.color;
  if (Object.keys(set).length === 0) return;
  await db.update(leadStatuses).set(set).where(eq(leadStatuses.id, id));
}

/** Full reorder — the admin UI always sends the complete list in its new order (drag-to-reorder),
 *  so this just writes position = index for each id rather than accepting a partial delta. */
export async function reorderLeadStatuses(db: AnyPgDb, orderedIds: string[]) {
  for (let i = 0; i < orderedIds.length; i++) {
    await db.update(leadStatuses).set({ position: i }).where(eq(leadStatuses.id, orderedIds[i]));
  }
}

/** Blocked in exactly two cases: (1) the status holds a system role — deleting it would strand
 *  the automation that looks it up (getOrCreateStatusByRole would just recreate a duplicate under
 *  the default English label the moment it next ran, silently splitting the pipeline in two); (2)
 *  at least one lead still references it — leads.statusId is a NOT NULL FK, so Postgres would
 *  reject this anyway, but pre-checking gives a real error message instead of a raw constraint
 *  violation. Neither check applies to a plain custom status with zero leads on it. */
export async function deleteLeadStatus(db: AnyPgDb, id: string): Promise<void> {
  const [status] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, id)).limit(1);
  if (!status) return;

  if (status.systemRole) {
    const roleLabel = LEAD_STATUS_ROLE_LABELS[status.systemRole as LeadStatusRole] ?? status.systemRole;
    throw new Error(`"${status.label}" can't be deleted — it drives the pipeline's ${roleLabel} automation. Rename or recolor it instead.`);
  }

  const [{ count }] = await db.select({ count: sql<number>`count(*)` }).from(leads).where(eq(leads.statusId, id));
  if (Number(count) > 0) {
    const n = Number(count);
    throw new Error(`"${status.label}" is still on ${n} lead${n === 1 ? "" : "s"} — move ${n === 1 ? "it" : "them"} to another status first.`);
  }

  await db.delete(leadStatuses).where(eq(leadStatuses.id, id));
}

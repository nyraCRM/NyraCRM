/* Role-based lookups + admin CRUD for opportunity_stages (M159) — the opportunity-pipeline sibling
   of lib/db/lead-statuses.ts, same systemRole architecture verbatim (see that file's own header
   for the full reasoning): every place that used to hardcode a stage label
   (lib/pipeline/transitions.ts's PIPELINE_RULES.opportunity, app/d/page.tsx's STAGE_WEIGHT) now
   goes through the lookup half below instead, keyed by a stable role, so the CRUD half (wired
   into Admin → Pipeline by app/admin/actions.ts) can freely rename, recolor, reweight, and
   reorder any stage without breaking board-drag adjacency or the dashboard forecast. */
import { eq, ne, and, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { opportunityStages, opportunities } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export const OPPORTUNITY_STAGE_ROLES = [
  "demo_done",
  "qualified",
  "technical_validation",
  "proposal",
  "negotiation",
  "pending_payment",
  "closed_won",
  "closed_lost",
] as const;
export type OpportunityStageRole = (typeof OPPORTUNITY_STAGE_ROLES)[number];

export const OPPORTUNITY_STAGE_ROLE_LABELS: Record<OpportunityStageRole, string> = {
  demo_done: "Demo Done",
  qualified: "Qualified",
  technical_validation: "Technical Validation",
  proposal: "Proposal",
  negotiation: "Negotiation",
  pending_payment: "Pending Payment",
  closed_won: "Closed Won",
  closed_lost: "Closed Lost",
};

/** Roles that sit outside the ordered Demo Done → ... → Pending Payment sequence — reachable/
 *  re-openable from anywhere, same concept lib/pipeline/transitions.ts already calls "terminal". */
export function isTerminalRole(role: string | null): boolean {
  return role === "closed_won" || role === "closed_lost";
}

const ROLE_DEFAULTS: Record<OpportunityStageRole, { label: string; color: string; position: number; probability: number }> = {
  demo_done: { label: "Demo Done", color: "#E24AF2", position: 0, probability: 10 },
  qualified: { label: "Qualified", color: "#1A8AF6", position: 1, probability: 30 },
  technical_validation: { label: "Technical Validation", color: "#EC4899", position: 2, probability: 45 },
  proposal: { label: "Proposal", color: "#8B78F5", position: 3, probability: 60 },
  negotiation: { label: "Negotiation", color: "#F28B68", position: 4, probability: 75 },
  pending_payment: { label: "Pending Payment", color: "#E6B800", position: 5, probability: 90 },
  closed_won: { label: "Closed Won", color: "#3DD680", position: 6, probability: 100 },
  closed_lost: { label: "Closed Lost", color: "#EF4444", position: 7, probability: 0 },
};

/** Find-or-create the stage row currently tagged with this system role — same "resilient on an
 *  unseeded database" fallback as getOrCreateStatusByRole (lib/db/lead-statuses.ts): falls back to
 *  find-or-create by the role's default English label, tagging it with the role if a matching
 *  label already exists. Once a role is assigned, only the admin CRUD's reassignment path can move
 *  it; this function never steals a role away from whatever stage already holds it. Note: this
 *  fallback only self-heals when an existing row's label matches the role's *current* default
 *  label exactly — the one-time "Demo Booked" → "Demo Done" rename on a live database needed an
 *  explicit data migration instead (see drizzle/'s M159 data-migration SQL), since "Demo Booked"
 *  never matches this function's "Demo Done" default and would otherwise mint a duplicate row. */
export async function getOrCreateStageByRole(db: AnyPgDb, role: OpportunityStageRole) {
  const [holder] = await db.select().from(opportunityStages).where(eq(opportunityStages.systemRole, role)).limit(1);
  if (holder) return holder;

  const def = ROLE_DEFAULTS[role];
  const [existingByLabel] = await db.select().from(opportunityStages).where(eq(opportunityStages.label, def.label)).limit(1);
  if (existingByLabel) {
    const [tagged] = await db
      .update(opportunityStages)
      .set({ systemRole: role, probability: existingByLabel.probability ?? def.probability })
      .where(eq(opportunityStages.id, existingByLabel.id))
      .returning();
    return tagged;
  }

  const [created] = await db.insert(opportunityStages).values({ ...def, systemRole: role }).returning();
  return created;
}

/* ============================ Admin CRUD (Admin → Pipeline) ============================ */

export async function listStageRows(db: AnyPgDb) {
  return db.select().from(opportunityStages).orderBy(opportunityStages.position);
}

export type NewOpportunityStageInput = { label: string; color?: string | null; probability?: number | null };

/** New stages are always plain, role-less rows — a role can only ever land on one of the 8 seeded
 *  defaults (see ROLE_DEFAULTS above), never assigned through this generic create path. */
export async function createStage(db: AnyPgDb, input: NewOpportunityStageInput) {
  const label = input.label.trim();
  if (!label) throw new Error("Label is required.");
  const [existing] = await db.select().from(opportunityStages).where(eq(opportunityStages.label, label)).limit(1);
  if (existing) throw new Error(`A stage called "${label}" already exists.`);

  const [maxRow] = await db.select({ max: sql<number>`coalesce(max(${opportunityStages.position}), -1)` }).from(opportunityStages);
  const position = Number(maxRow?.max ?? -1) + 1;
  const [created] = await db
    .insert(opportunityStages)
    .values({ label, color: input.color ?? null, probability: input.probability ?? null, position })
    .returning();
  return created;
}

export type UpdateOpportunityStageInput = { label?: string; color?: string | null; probability?: number | null };

/** Rename, recolor, or reweight non-terminal stages. Closed outcomes are protected system stages. */
export async function updateStage(db: AnyPgDb, id: string, input: UpdateOpportunityStageInput) {
  const [stage] = await db.select().from(opportunityStages).where(eq(opportunityStages.id, id)).limit(1);
  if (!stage) throw new Error("Stage not found.");
  if (isTerminalRole(stage.systemRole)) {
    throw new Error(`"${stage.label}" is a protected system stage and cannot be changed.`);
  }
  const set: Record<string, unknown> = {};
  if (input.label !== undefined) {
    const label = input.label.trim();
    if (!label) throw new Error("Label is required.");
    const [dupe] = await db.select().from(opportunityStages).where(and(eq(opportunityStages.label, label), ne(opportunityStages.id, id))).limit(1);
    if (dupe) throw new Error(`A stage called "${label}" already exists.`);
    set.label = label;
  }
  if (input.color !== undefined) set.color = input.color;
  if (input.probability !== undefined) set.probability = input.probability;
  if (Object.keys(set).length === 0) return;
  await db.update(opportunityStages).set(set).where(eq(opportunityStages.id, id));
}

/** Full reorder — the admin UI always sends the complete list in its new order, so this just
 *  writes position = index for each id rather than accepting a partial delta. */
export async function reorderStages(db: AnyPgDb, orderedIds: string[]) {
  for (let i = 0; i < orderedIds.length; i++) {
    await db.update(opportunityStages).set({ position: i }).where(eq(opportunityStages.id, orderedIds[i]));
  }
}

/** Blocked in exactly two cases: (1) the stage holds a system role — deleting it would strand
 *  board-drag adjacency and the dashboard forecast, which look it up by role, not label; (2) at
 *  least one opportunity still references it. Neither check applies to a plain custom stage with
 *  zero opportunities on it. */
export async function deleteStage(db: AnyPgDb, id: string): Promise<void> {
  const [stage] = await db.select().from(opportunityStages).where(eq(opportunityStages.id, id)).limit(1);
  if (!stage) return;

  if (stage.systemRole) {
    const roleLabel = OPPORTUNITY_STAGE_ROLE_LABELS[stage.systemRole as OpportunityStageRole] ?? stage.systemRole;
    throw new Error(isTerminalRole(stage.systemRole)
      ? `"${stage.label}" is a protected system stage and cannot be deleted.`
      : `"${stage.label}" can't be deleted — it drives the pipeline's ${roleLabel} automation. Rename or recolor it instead.`);
  }

  const [{ count }] = await db.select({ count: sql<number>`count(*)` }).from(opportunities).where(eq(opportunities.stageId, id));
  if (Number(count) > 0) {
    const n = Number(count);
    throw new Error(`"${stage.label}" is still on ${n} opportunit${n === 1 ? "y" : "ies"} — move ${n === 1 ? "it" : "them"} to another stage first.`);
  }

  await db.delete(opportunityStages).where(eq(opportunityStages.id, id));
}

/* Approval processes (M172) — submit → decide, with a record lock in between.
 *
 * Replaces the M168 hardcoded "only a Manager or Admin can mark a deal Closed Won" gate in
 * app/d/actions.ts. That was a permission wall wearing an approval's clothes: the rep was simply
 * refused, with no way to ask, and a manager had to go make the change themselves. Here the rep's
 * attempt BECOMES the request, the deal locks while it's open, and a Manager/Admin approves or
 * rejects it with a comment that survives on the record.
 *
 * Deliberately additive: if no enabled process matches a transition, this module returns null and
 * the caller falls through to exactly the behaviour it had before. Nothing about stage changes
 * changes for a workspace that never configures a process.
 *
 * Conditions reuse lib/logic/condition-tree.ts — the fourth caller after Dynamic Logic, Workflow
 * rules and Validation rules. No new evaluator, no new fact-collection code: fetchEntityFacts
 * from ./workflow-rules already assembles typed columns + custom fields for an opportunity.
 *
 * Who may approve: any Manager or Admin (the user's call, 2026-09-29). Deliberately NOT routed
 * through the M170 reporting line — that hierarchy is a filter, not a permission boundary (see
 * lib/auth/team.ts), and making approval the one exception would quietly turn it into one.
 */
import { eq, and, desc, inArray } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { approvalProcesses, approvalRequests, opportunities, opportunityStages, users } from "./schema";
import { fetchEntityFacts } from "./workflow-rules";
import { listFieldDefs } from "./custom-fields";
import { sanitizeConditionGroup, evaluateConditionTree, type ConditionGroup } from "../logic/condition-tree";
import { OPPORTUNITY_TYPED_CANDIDATES } from "../logic/record-facts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

/** Only opportunities for now — see approvalProcesses' schema comment for why documents waited. */
export type ApprovalEntityType = "opportunity";

export type ApprovalProcess = typeof approvalProcesses.$inferSelect;
export type ApprovalRequest = typeof approvalRequests.$inferSelect;

export const APPROVAL_DECISIONS = ["approved", "rejected"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

const clean = (v: string | null | undefined) => {
  const t = (v ?? "").trim();
  return t ? t : null;
};

/* ============================ Process CRUD ============================ */

export async function listApprovalProcesses(db: AnyPgDb): Promise<ApprovalProcess[]> {
  try {
    return await db.select().from(approvalProcesses).orderBy(approvalProcesses.createdAt);
  } catch {
    // Same tolerance listValidationRules has — an admin page shouldn't 500 before the migration
    // has been applied.
    return [];
  }
}

export type NewApprovalProcessInput = {
  name: string;
  toStageRole?: string | null;
  conditions?: ConditionGroup | null;
  enabled?: boolean;
  createdBy?: string | null;
};

/** Validate + normalise a process's shape. A process with neither a stage trigger nor conditions
 *  would fire on every single transition, which is never what an admin means — rejected at save
 *  time rather than discovered in production. */
async function normalizeProcess(db: AnyPgDb, input: NewApprovalProcessInput) {
  const name = clean(input.name);
  if (!name) throw new Error("Give the approval process a name.");

  const toStageRole = clean(input.toStageRole);
  if (toStageRole) {
    const roles = await db.select({ systemRole: opportunityStages.systemRole }).from(opportunityStages);
    const known = new Set(roles.map((r) => r.systemRole).filter(Boolean));
    if (!known.has(toStageRole)) throw new Error("That stage no longer exists.");
  }

  const defs = await listFieldDefs(db, "opportunity");
  const validKeys = new Set([
    ...OPPORTUNITY_TYPED_CANDIDATES.map((c) => c.key),
    ...defs.map((d) => d.key),
  ]);
  const conditions = sanitizeConditionGroup(input.conditions ?? null, (key) => validKeys.has(key));

  if (!toStageRole && !conditions) {
    throw new Error("Pick a stage, add a condition, or both — otherwise this would require approval for every change.");
  }
  return { name, toStageRole, conditions, enabled: input.enabled ?? true, createdBy: input.createdBy ?? null };
}

export async function createApprovalProcess(db: AnyPgDb, input: NewApprovalProcessInput): Promise<ApprovalProcess> {
  const values = await normalizeProcess(db, input);
  const [row] = await db.insert(approvalProcesses).values({ ...values, entityType: "opportunity" }).returning();
  return row;
}

export async function updateApprovalProcess(db: AnyPgDb, id: string, input: NewApprovalProcessInput): Promise<ApprovalProcess> {
  const values = await normalizeProcess(db, input);
  const [row] = await db
    .update(approvalProcesses)
    .set({ name: values.name, toStageRole: values.toStageRole, conditions: values.conditions, enabled: values.enabled })
    .where(eq(approvalProcesses.id, id))
    .returning();
  if (!row) throw new Error("Approval process not found.");
  return row;
}

/** Processes are deleted freely — an approval_requests row keeps its own history (the FK is
 *  nullable on purpose), so removing a rule never erases what was already decided under it. */
export async function deleteApprovalProcess(db: AnyPgDb, id: string): Promise<void> {
  await db.update(approvalRequests).set({ processId: null }).where(eq(approvalRequests.processId, id));
  await db.delete(approvalProcesses).where(eq(approvalProcesses.id, id));
}

/* ============================ Matching ============================ */

/** The first enabled process that covers this transition, or null when none does.
 *
 *  `null` is the important return: it means "no approval configured", and every caller treats
 *  that as "carry on exactly as before". A process matches when its stage trigger matches (or it
 *  has none) AND its condition tree holds against the record's current facts.
 *
 *  @param toStageRole the systemRole of the stage being entered — null for a stage with no role.
 */
export async function findMatchingProcess(
  db: AnyPgDb,
  opportunityId: string,
  toStageRole: string | null,
  extraFacts: Record<string, unknown> = {}
): Promise<ApprovalProcess | null> {
  let rows: ApprovalProcess[];
  try {
    rows = await db.select().from(approvalProcesses).where(eq(approvalProcesses.enabled, true));
  } catch {
    return null; // migration not applied yet — behave as if no process exists
  }
  const candidates = rows.filter((p) => p.toStageRole == null || p.toStageRole === toStageRole);
  if (candidates.length === 0) return null;

  // Facts are fetched once and shared: a workspace with several processes shouldn't pay for a
  // row read per rule.
  const facts = { ...(await fetchEntityFacts(db, "opportunity", opportunityId)), ...extraFacts };
  for (const p of candidates) {
    const tree = p.conditions as ConditionGroup | null;
    if (!tree || evaluateConditionTree(tree, facts)) return p;
  }
  return null;
}

/* ============================ Requests ============================ */

/** The open request on a record, or null. Also the lock check — a record with a pending request
 *  is frozen for stage changes until someone decides or the submitter recalls. */
export async function getPendingApproval(
  db: AnyPgDb,
  entityType: ApprovalEntityType,
  entityId: string
): Promise<ApprovalRequest | null> {
  try {
    const [row] = await db
      .select()
      .from(approvalRequests)
      .where(and(eq(approvalRequests.entityType, entityType), eq(approvalRequests.entityId, entityId), eq(approvalRequests.status, "pending")))
      .limit(1);
    return row ?? null;
  } catch {
    return null;
  }
}

export type SubmitApprovalInput = {
  processId: string;
  entityType: ApprovalEntityType;
  entityId: string;
  targetStageId: string | null;
  submittedBy: string;
  note?: string | null;
};

/** Open a request. Throws if one is already open — the partial unique index enforces it at the
 *  database too, so a double-submit from two tabs can't produce two pending rows. */
export async function submitApprovalRequest(db: AnyPgDb, input: SubmitApprovalInput): Promise<ApprovalRequest> {
  const existing = await getPendingApproval(db, input.entityType, input.entityId);
  if (existing) throw new Error("This record is already awaiting approval.");
  const [row] = await db
    .insert(approvalRequests)
    .values({
      processId: input.processId,
      entityType: input.entityType,
      entityId: input.entityId,
      targetStageId: input.targetStageId,
      submittedBy: input.submittedBy,
      note: clean(input.note),
    })
    .returning();
  return row;
}

/** Approve or reject. Returns the settled row — the caller applies the actual stage change
 *  through its own validated path (app/d/actions.ts's updateOpportunityStage), so approving
 *  can't sidestep transition rules, validation rules or workflow rules.
 *
 *  Settling happens BEFORE the caller applies the transition, deliberately: the pending row is
 *  what locks the record, so it has to be gone before the stage write is allowed through. */
export async function decideApprovalRequest(
  db: AnyPgDb,
  requestId: string,
  decision: ApprovalDecision,
  actorId: string,
  note?: string | null
): Promise<ApprovalRequest> {
  const [row] = await db
    .update(approvalRequests)
    .set({ status: decision, decidedBy: actorId, decidedAt: new Date(), decisionNote: clean(note) })
    .where(and(eq(approvalRequests.id, requestId), eq(approvalRequests.status, "pending")))
    .returning();
  // A miss means it was already decided or recalled — two approvers racing the same request, or a
  // stale tab. Reported rather than silently treated as a fresh approval.
  if (!row) throw new Error("That request is no longer pending — someone may have just decided it.");
  return row;
}

/** The submitter withdrawing their own request. Separate from a rejection: nobody judged it. */
export async function recallApprovalRequest(db: AnyPgDb, requestId: string, actorId: string): Promise<ApprovalRequest> {
  const [row] = await db
    .update(approvalRequests)
    .set({ status: "recalled", decidedBy: actorId, decidedAt: new Date() })
    .where(and(eq(approvalRequests.id, requestId), eq(approvalRequests.status, "pending")))
    .returning();
  if (!row) throw new Error("That request is no longer pending.");
  return row;
}

export type ApprovalRequestView = ApprovalRequest & {
  submittedByName: string | null;
  decidedByName: string | null;
  targetStageLabel: string | null;
  processName: string | null;
};

async function decorate(db: AnyPgDb, rows: ApprovalRequest[]): Promise<ApprovalRequestView[]> {
  if (rows.length === 0) return [];
  const userIds = [...new Set(rows.flatMap((r) => [r.submittedBy, r.decidedBy]).filter((v): v is string => v != null))];
  const stageIds = [...new Set(rows.map((r) => r.targetStageId).filter((v): v is string => v != null))];
  const processIds = [...new Set(rows.map((r) => r.processId).filter((v): v is string => v != null))];

  const [userRows, stageRows, processRows] = await Promise.all([
    userIds.length ? db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, userIds)) : [],
    stageIds.length ? db.select({ id: opportunityStages.id, label: opportunityStages.label }).from(opportunityStages).where(inArray(opportunityStages.id, stageIds)) : [],
    processIds.length ? db.select({ id: approvalProcesses.id, name: approvalProcesses.name }).from(approvalProcesses).where(inArray(approvalProcesses.id, processIds)) : [],
  ]);
  const userName = new Map(userRows.map((u: { id: string; name: string }) => [u.id, u.name]));
  const stageLabel = new Map(stageRows.map((s: { id: string; label: string }) => [s.id, s.label]));
  const processName = new Map(processRows.map((p: { id: string; name: string }) => [p.id, p.name]));

  return rows.map((r) => ({
    ...r,
    submittedByName: r.submittedBy ? userName.get(r.submittedBy) ?? null : null,
    decidedByName: r.decidedBy ? userName.get(r.decidedBy) ?? null : null,
    targetStageLabel: r.targetStageId ? stageLabel.get(r.targetStageId) ?? null : null,
    processName: r.processId ? processName.get(r.processId) ?? null : null,
  }));
}

/** Full approval history for one record, newest first — the audit trail on the detail page. */
export async function listApprovalRequests(
  db: AnyPgDb,
  entityType: ApprovalEntityType,
  entityId: string
): Promise<ApprovalRequestView[]> {
  try {
    const rows = await db
      .select()
      .from(approvalRequests)
      .where(and(eq(approvalRequests.entityType, entityType), eq(approvalRequests.entityId, entityId)))
      .orderBy(desc(approvalRequests.submittedAt));
    return decorate(db, rows);
  } catch {
    return [];
  }
}

export type PendingApprovalView = ApprovalRequestView & { entityName: string | null };

/** Everything awaiting a decision, oldest first — an approver's queue. Oldest-first on purpose:
 *  the deal that has been blocked longest is the one costing the most. */
export async function listPendingApprovals(db: AnyPgDb): Promise<PendingApprovalView[]> {
  let rows: ApprovalRequest[];
  try {
    rows = await db
      .select()
      .from(approvalRequests)
      .where(eq(approvalRequests.status, "pending"))
      .orderBy(approvalRequests.submittedAt);
  } catch {
    return [];
  }
  const views = await decorate(db, rows);
  const oppIds = [...new Set(rows.map((r) => r.entityId))];
  const oppRows = oppIds.length
    ? await db.select({ id: opportunities.id, name: opportunities.name }).from(opportunities).where(inArray(opportunities.id, oppIds))
    : [];
  const oppName = new Map(oppRows.map((o: { id: string; name: string }) => [o.id, o.name]));
  return views.map((v) => ({ ...v, entityName: oppName.get(v.entityId) ?? null }));
}

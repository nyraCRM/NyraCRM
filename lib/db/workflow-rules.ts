/* No-code Workflows (admin console) — EspoCRM-style: "when [Lead|Opportunity] reaches [status] /
   has no activity for N days / its fields match some conditions, then [notify the owner / create
   a task / update a field / set a Lead's status / disqualify a Lead with a reason]". Two things
   originally kept this scoped down to one trigger and one action, and still shape it even now
   that both have grown (M132's extra action types, M133's conditions, M134's time-based trigger,
   M141's field-condition trigger, M142's disqualify action):

   1. Loop safety. An action that could itself change a status (e.g. "set field") risks a rule
      re-triggering itself or another rule — a real cycle-detection problem EspoCRM's own engine
      has to solve. A notification can't cause another status change, so it's structurally loop-
      safe with zero extra guarding; update_field (M132) keeps that property by construction — see
      ACTION_TYPES' own doc comment. `conditions` (M133) only ever *reads* the record, so it adds
      no new loop risk on its own. `set_status` (M141) and `disqualify` (M142) are safe a different
      way: neither writes through updateLeadRecord/runWorkflowRules at all (setLeadStatusFromWorkflow
      and disqualifyLead, both lib/db/leads-write.ts, are direct one-column writes that never
      re-invoke runWorkflowRules/runFieldConditionWorkflowRules), so an action firing can never
      cause the rule engine to re-enter itself — usable from any trigger type, unlike update_field's
      narrower "can only touch customFields" guarantee. `disqualifyLead` is additionally idempotent
      (no-ops once a lead is already Disqualified), so a no_activity rule re-polling daily can't
      spam repeat disqualifications either.
   2. Trigger coverage is intentionally partial, not exhaustive. `status_reached` is wired into
      exactly two existing write paths that already produce a clean "record reached status X"
      moment: updateOpportunityStage (app/d/actions.ts, board drag) and setDemoOutcome's non-
      Qualified/non-reschedule branch (app/o/leads/actions.ts, the Lead Progression control's
      Pending Qualification/Disqualified outcomes). `field_condition` (M141) is wired into the two
      places a Lead's fields actually get saved outside that (updateLeadProgressionFields and
      setDemoOutcome's reschedule branch, same file) — replacing the old hardcoded
      promoteLeadToDemoBooked(). Neither covers every status/field-touching path (the disqualify-
      on-call-outcome path, generic customFields saves elsewhere) — those are lower-signal, system-
      driven writes a rep is less likely to want a rule watching for. Extend the same way (call
      runWorkflowRules/runFieldConditionWorkflowRules right after the relevant write) if a rule
      needs to fire from one of those too. */
import { eq, and, or, ne, isNull, notInArray, inArray, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { workflowRules, workflowRuleFirings, leads, leadStatuses, opportunities, opportunityStages, accounts, contacts, interactions } from "./schema";
import { notifyWorkflowTriggered, type NotificationEntityType } from "./notifications";
import { listFieldDefs, coerceFieldValueForType } from "./custom-fields";
import { createTaskRecord } from "./tasks-write";
import { updateLeadRecord, setLeadStatusFromWorkflow, disqualifyLead } from "./leads-write";
import { updateOpportunityRecord, updateAccountRecord, updateContactRecord } from "./deals-write";
import { listLeadStatusRows } from "./lead-statuses";
import { isValidDisqualifyReason } from "./disqualify-reasons";
import { sanitizeConditionGroup, evaluateConditionTree, type ConditionGroup } from "../logic/condition-tree";
import {
  LEAD_TYPED_CANDIDATES,
  OPPORTUNITY_TYPED_CANDIDATES,
  ACCOUNT_TYPED_CANDIDATES,
  CONTACT_TYPED_CANDIDATES,
  buildRecordFacts,
  type FactCandidate,
} from "../logic/record-facts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

// M135 — widened from {lead, opportunity} to all four objects. Account has a real
// lifecycleStatus-reached trigger (updateAccountDetails, app/d/actions.ts); Contact has no
// status-like column at all (see lib/logic/record-facts.ts's own comment), so a Contact rule can
// only ever use the no_activity trigger — enforced in the admin UI (WorkflowRulesAdmin.tsx) and,
// more importantly, structurally: nothing calls runWorkflowRules with entityType="contact", so a
// contact rule with triggerType="status_reached" (which the UI never offers, but a stale/direct
// write could still produce) would simply never match anything, not misfire.
export type WorkflowRuleEntityType = "lead" | "opportunity" | "account" | "contact";

/** M144 — the MEDDPICC columns added to OPPORTUNITY_TYPED_CANDIDATES need to actually land in
 *  every opportunity facts object or the admin field-picker would offer fields that silently
 *  never evaluate to anything. Shared by fetchEntityFacts, runWorkflowRules' factsForThisRecord,
 *  and scanIdleOpportunities so the three don't drift out of sync with the candidates list. */
function opportunityTypedFacts(opp: typeof opportunities.$inferSelect, stageLabel: string | null): Record<string, unknown> {
  return {
    stage: stageLabel,
    estimatedValue: opp.estimatedValue,
    meddpiccMetrics: opp.meddpiccMetrics,
    meddpiccEconomicBuyerContactId: opp.meddpiccEconomicBuyerContactId,
    meddpiccDecisionCriteria: opp.meddpiccDecisionCriteria,
    meddpiccDecisionProcess: opp.meddpiccDecisionProcess,
    meddpiccPaperProcess: opp.meddpiccPaperProcess,
    meddpiccIdentifyPain: opp.meddpiccIdentifyPain,
    meddpiccChampionContactId: opp.meddpiccChampionContactId,
    meddpiccCompetition: opp.meddpiccCompetition,
  };
}

function typedCandidatesFor(entityType: WorkflowRuleEntityType): FactCandidate[] {
  switch (entityType) {
    case "lead":
      return LEAD_TYPED_CANDIDATES;
    case "opportunity":
      return OPPORTUNITY_TYPED_CANDIDATES;
    case "account":
      return ACCOUNT_TYPED_CANDIDATES;
    case "contact":
      return CONTACT_TYPED_CANDIDATES;
  }
}

/** M132 — action types beyond the original "notify the owner". `message` stays the one shared
 *  human-text column regardless of actionType (its meaning just changes: the notification body,
 *  the new task's title, or a plain internal label for update_field) rather than adding a second
 *  title column for one more case.
 *
 *  update_field's structural loop-safety guarantee (see this file's own header): its actionConfig
 *  can only ever name a customFieldDefs key, never a typed column like statusId/stageId/
 *  lifecycleStatus — enforced here by writing exclusively through updateLeadRecord/
 *  updateOpportunityRecord's `customFields` merge (lib/db/leads-write.ts / deals-write.ts), which
 *  has no way to touch those columns at all. A future action type MUST keep this property — the
 *  moment an action can change what a `toStatus` trigger matches on, a rule can re-trigger itself
 *  or another rule, and this file has no cycle-detection to catch that.
 *
 *  M141 — `set_status` is a different kind of exception: it doesn't avoid touching a status
 *  column (that's the whole point of it), it avoids re-entering the rule engine at all —
 *  setLeadStatusFromWorkflow (lib/db/leads-write.ts) is a direct, targeted write that never calls
 *  runWorkflowRules/runFieldConditionWorkflowRules itself, so a rule's own action can never cause
 *  a second dispatch pass to run (see this file's own header for the general version of this
 *  argument). It replaces the old hardcoded promoteLeadToDemoBooked() (lib/db/leads-write.ts) —
 *  same "move the status once these fields are on file" shape, now admin-configurable instead of
 *  a fixed product_type+demo_date check. Lead-only for now (same reasoning create_task excludes
 *  Account below): Opportunity stage changes must go through updateOpportunityStage's transition
 *  validation (app/d/actions.ts), and Account/Contact have no admin-editable status pipeline to
 *  target yet.
 *
 *  M142 — `disqualify` is `set_status` specialized for the one status that needs more than a
 *  column write to be *correct*, not just present: a Lead's `demoOutcome`/`disqualifyCategory`/
 *  `disqualifyReason` (lib/db/schema.ts) all need to agree, or the rest of the app (funnel
 *  reporting, the Lead Progression card) reads the lead as still active despite its status column
 *  saying otherwise. Reuses disqualifyLead() (lib/db/leads-write.ts) verbatim — the same function
 *  the auto-disqualify-on-call-outcome and archived-campaign-cleanup paths already call — rather
 *  than duplicating its idempotency/converted-lead guards here. Lead-only, same reasoning as
 *  `set_status`. */
export const ACTION_TYPES = ["notify_owner", "create_task", "update_field", "set_status", "disqualify"] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export type CreateTaskActionConfig = { dueInDays: number };
export type UpdateFieldActionConfig = { key: string; value: unknown };
export type SetStatusActionConfig = { status: string };
export type DisqualifyActionConfig = { category: string; reason: string };

/** M134 — a second trigger shape alongside the original "reaches a status". `no_activity` never
 *  fires from either of the two status-write call sites this file's header describes — it's
 *  evaluated on a schedule instead, by runTimeBasedWorkflowRules (called from the daily
 *  app/api/cron/workflow-check route, mirroring app/api/cron/lemlist-poll's own cron pattern).
 *
 *  M141 — `field_condition` is a third shape: fires whenever a record is saved, purely off
 *  `conditions` (no separate `toStatus`/`triggerConfig` of its own) — see
 *  runFieldConditionWorkflowRules below and its own two call sites in app/o/leads/actions.ts.
 *  Unlike status_reached/no_activity, `conditions` here IS the trigger, not a narrowing filter —
 *  enforced as required (non-empty) at save time in createWorkflowRule/updateWorkflowRule. */
export const TRIGGER_TYPES = ["status_reached", "no_activity", "field_condition"] as const;
export type TriggerType = (typeof TRIGGER_TYPES)[number];

export type TimeBasedTriggerConfig = { days: number };

export type WorkflowRule = {
  id: string;
  name: string;
  entityType: string;
  // M134: null for a triggerType="no_activity" rule — see the schema column's own comment.
  toStatus: string | null;
  message: string;
  enabled: boolean;
  createdAt: Date;
  // M134: "status_reached" (default, unchanged) or "no_activity" — triggerConfig then holds a
  // TimeBasedTriggerConfig ({days}).
  triggerType: string;
  triggerConfig: unknown;
  // M133: a ConditionGroup (lib/logic/condition-tree.ts) evaluated against the record's typed
  // fields + customFields (lib/logic/record-facts.ts) — null means "no extra condition", the
  // same as every rule before this milestone, so an untouched rule's behavior never changes.
  conditions: unknown;
  actionType: string;
  actionConfig: unknown;
};

const clean = (v: string | null | undefined) => {
  const t = (v ?? "").trim();
  return t ? t : null;
};

export async function listWorkflowRules(db: AnyPgDb): Promise<WorkflowRule[]> {
  try {
    return await db
      .select({
        id: workflowRules.id, name: workflowRules.name, entityType: workflowRules.entityType, toStatus: workflowRules.toStatus,
        message: workflowRules.message, enabled: workflowRules.enabled, createdAt: workflowRules.createdAt,
        triggerType: workflowRules.triggerType, triggerConfig: workflowRules.triggerConfig, conditions: workflowRules.conditions,
        actionType: workflowRules.actionType, actionConfig: workflowRules.actionConfig,
      })
      .from(workflowRules)
      .orderBy(workflowRules.createdAt);
  } catch {
    return [];
  }
}

export type NewWorkflowRuleInput = {
  name: string;
  entityType: WorkflowRuleEntityType;
  // Required when triggerType is "status_reached" (the default); ignored/stored null for
  // "no_activity".
  toStatus?: string | null;
  message: string;
  enabled?: boolean;
  actionType?: string;
  actionConfig?: unknown;
  conditions?: unknown;
  triggerType?: string;
  triggerConfig?: unknown;
};

/** Server-side source of truth for `triggerConfig` (M134) — only "no_activity" has one today.
 *  `days` must be a real positive number; anything else throws rather than silently accepting a
 *  rule that would either never fire (days<=0 treated as "off") or scan on every single poll. */
function sanitizeTriggerConfig(triggerType: TriggerType, raw: unknown): unknown {
  if (triggerType !== "no_activity") return null;
  const cfg = (raw ?? {}) as { days?: unknown };
  const days = Number(cfg.days);
  if (!Number.isFinite(days) || days <= 0) throw new Error("Enter how many days of no activity should trigger this rule.");
  return { days: Math.round(days) } satisfies TimeBasedTriggerConfig;
}

/** Server-side source of truth for a rule's `conditions` (M133) — same "never trust the client's
 *  JSON" relationship sanitizeActionConfig has to update_field's config. A field is valid here if
 *  it's one of this entityType's typed candidates (lib/logic/record-facts.ts) or a real custom
 *  field def — unlike Dynamic Logic's self-reference exclusion, there's no "self" concept for a
 *  workflow rule, so every valid field is eligible. */
async function sanitizeConditions(db: AnyPgDb, entityType: WorkflowRuleEntityType, raw: unknown): Promise<ConditionGroup | null> {
  if (!raw) return null;
  const typedKeys = typedCandidatesFor(entityType).map((c) => c.key);
  const defs = await listFieldDefs(db, entityType);
  const validKeys = new Set([...typedKeys, ...defs.map((d) => d.key)]);
  return sanitizeConditionGroup(raw, (field) => validKeys.has(field));
}

/** Server-side source of truth for an action's config — never trusts the admin form's JSON
 *  blindly (same relationship sanitizeDynamicLogic in lib/db/custom-fields.ts has to
 *  ConditionTreeEditor's output). update_field's `key` is checked against this entityType's real
 *  field defs (not just "looks like a string") and its value is coerced to that field's actual
 *  type via coerceFieldValueForType — done once here, at save time, so runWorkflowRules' own
 *  dispatch can just use the stored value as-is instead of re-resolving field defs on every fire. */
async function sanitizeActionConfig(db: AnyPgDb, entityType: WorkflowRuleEntityType, actionType: ActionType, raw: unknown): Promise<unknown> {
  if (actionType === "create_task") {
    // M135: tasks (lib/db/tasks-write.ts) link to a leadId/contactId/opportunityId — there's no
    // accountId column, and no Account-page UI to show such a task even if there were one, so an
    // Account rule creating a task would just produce an orphan nothing ever surfaces. Rejected
    // here rather than silently creating that orphan (the admin UI also never offers this
    // combination, but this is the real source of truth, same as everything else in this file).
    if (entityType === "account") throw new Error("Create a task isn't available for Accounts yet — accounts have no task list.");
    const cfg = (raw ?? {}) as { dueInDays?: unknown };
    const n = Number(cfg.dueInDays);
    const dueInDays = Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
    return { dueInDays } satisfies CreateTaskActionConfig;
  }
  if (actionType === "update_field") {
    const cfg = (raw ?? {}) as { key?: unknown; value?: unknown };
    const key = typeof cfg.key === "string" ? cfg.key.trim() : "";
    if (!key) throw new Error("Pick a field to update.");
    const defs = await listFieldDefs(db, entityType);
    const def = defs.find((d) => d.key === key);
    if (!def) throw new Error("Unknown field — it may have been deleted since this rule was set up.");
    const rawValue = typeof cfg.value === "string" ? cfg.value : cfg.value != null ? String(cfg.value) : "";
    return { key, value: coerceFieldValueForType(def.fieldType, rawValue) } satisfies UpdateFieldActionConfig;
  }
  if (actionType === "set_status") {
    // M141 — see ACTION_TYPES' own doc comment for why this is Lead-only today.
    if (entityType !== "lead") throw new Error("Set status is only available for Leads today.");
    const cfg = (raw ?? {}) as { status?: unknown };
    const status = typeof cfg.status === "string" ? cfg.status.trim() : "";
    if (!status) throw new Error("Pick a status to set.");
    const rows = await listLeadStatusRows(db);
    if (!rows.some((r) => r.label === status)) throw new Error("Unknown status — it may have been renamed or deleted since this rule was set up.");
    return { status } satisfies SetStatusActionConfig;
  }
  if (actionType === "disqualify") {
    // M142 — see ACTION_TYPES' own doc comment for why this is Lead-only today.
    if (entityType !== "lead") throw new Error("Disqualify is only available for Leads today.");
    const cfg = (raw ?? {}) as { category?: unknown; reason?: unknown };
    const category = typeof cfg.category === "string" ? cfg.category.trim() : "";
    const reason = typeof cfg.reason === "string" ? cfg.reason.trim() : "";
    if (!(await isValidDisqualifyReason(db, category, reason))) throw new Error("Pick a valid disqualify category and reason.");
    return { category, reason } satisfies DisqualifyActionConfig;
  }
  return null;
}

export async function createWorkflowRule(db: AnyPgDb, input: NewWorkflowRuleInput, actorId: string | null): Promise<WorkflowRule> {
  const name = clean(input.name);
  const message = clean(input.message);
  if (!name) throw new Error("Rule name is required.");
  if (!message) throw new Error("Message is required.");
  const triggerType: TriggerType = input.triggerType && (TRIGGER_TYPES as readonly string[]).includes(input.triggerType) ? (input.triggerType as TriggerType) : "status_reached";
  let toStatus: string | null = null;
  if (triggerType === "status_reached") {
    toStatus = clean(input.toStatus);
    if (!toStatus) throw new Error("Pick a status to trigger on.");
  }
  const triggerConfig = sanitizeTriggerConfig(triggerType, input.triggerConfig);
  const actionType: ActionType = input.actionType && (ACTION_TYPES as readonly string[]).includes(input.actionType) ? (input.actionType as ActionType) : "notify_owner";
  const actionConfig = await sanitizeActionConfig(db, input.entityType, actionType, input.actionConfig);
  const conditions = await sanitizeConditions(db, input.entityType, input.conditions);
  // M141 — a field_condition rule's `conditions` IS its trigger (see TRIGGER_TYPES' own doc
  // comment), so an empty tree here would mean "fires on every save of every record," never what
  // an admin setting this up actually wants.
  if (triggerType === "field_condition" && (!conditions || conditions.rules.length === 0)) {
    throw new Error("Add at least one condition — a field-condition rule fires only when its conditions are met.");
  }
  const [row] = await db
    .insert(workflowRules)
    .values({ name, entityType: input.entityType, toStatus, message, enabled: input.enabled ?? true, triggerType, triggerConfig, actionType, actionConfig, conditions, createdBy: actorId })
    .returning();
  return row;
}

export async function updateWorkflowRule(db: AnyPgDb, id: string, input: Partial<NewWorkflowRuleInput>): Promise<WorkflowRule> {
  const set: Record<string, unknown> = {};
  if (input.name !== undefined) {
    const name = clean(input.name);
    if (!name) throw new Error("Rule name is required.");
    set.name = name;
  }
  if (input.entityType !== undefined) set.entityType = input.entityType;
  if (input.message !== undefined) {
    const message = clean(input.message);
    if (!message) throw new Error("Message is required.");
    set.message = message;
  }
  if (input.enabled !== undefined) set.enabled = input.enabled;

  // Trigger shape and toStatus are resolved together — the full RuleForm always resubmits both,
  // and toStatus's own requirement depends on which triggerType wins.
  if (input.triggerType !== undefined || input.toStatus !== undefined) {
    const triggerType: TriggerType = input.triggerType && (TRIGGER_TYPES as readonly string[]).includes(input.triggerType) ? (input.triggerType as TriggerType) : "status_reached";
    set.triggerType = triggerType;
    if (triggerType === "status_reached") {
      const toStatus = clean(input.toStatus);
      if (!toStatus) throw new Error("Pick a status to trigger on.");
      set.toStatus = toStatus;
      set.triggerConfig = null;
    } else {
      set.toStatus = null;
      set.triggerConfig = sanitizeTriggerConfig(triggerType, input.triggerConfig);
    }
  }

  if (input.actionType !== undefined || input.conditions !== undefined) {
    // A partial update (e.g. the enabled-only toggle) never sends actionType/conditions, so this
    // branch — and its DB round-trip for entityType — only runs when the full RuleForm resubmits.
    const entityType: WorkflowRuleEntityType =
      (input.entityType as WorkflowRuleEntityType | undefined) ??
      ((await db.select({ entityType: workflowRules.entityType }).from(workflowRules).where(eq(workflowRules.id, id)))[0]?.entityType as WorkflowRuleEntityType | undefined) ??
      "lead";
    if (input.actionType !== undefined) {
      const actionType: ActionType = (ACTION_TYPES as readonly string[]).includes(input.actionType) ? (input.actionType as ActionType) : "notify_owner";
      set.actionType = actionType;
      set.actionConfig = await sanitizeActionConfig(db, entityType, actionType, input.actionConfig);
    }
    if (input.conditions !== undefined) {
      const conditions = await sanitizeConditions(db, entityType, input.conditions);
      // M141 — same "conditions IS the trigger" requirement createWorkflowRule enforces. The full
      // RuleForm always resubmits triggerType alongside conditions, so input.triggerType reflects
      // the rule's real current shape here even though it's read from the other block above.
      if (input.triggerType === "field_condition" && (!conditions || conditions.rules.length === 0)) {
        throw new Error("Add at least one condition — a field-condition rule fires only when its conditions are met.");
      }
      set.conditions = conditions;
    }
  }
  const [row] = await db.update(workflowRules).set(set).where(eq(workflowRules.id, id)).returning();
  if (!row) throw new Error("Rule not found.");
  return row;
}

export async function deleteWorkflowRule(db: AnyPgDb, id: string): Promise<void> {
  await db.delete(workflowRules).where(eq(workflowRules.id, id));
}

export type DispatchInput = {
  entityType: WorkflowRuleEntityType;
  entityId: string;
  ownerId: string | null;
  recordLabel: string;
  href: string;
  actorId: string | null;
};

/** Fires one rule's action against one record — shared by both trigger paths below
 *  (status-reached and M134's time-based) so the notify_owner/create_task/update_field dispatch
 *  logic, and the loop-safety guarantee ACTION_TYPES' own doc comment describes, lives in exactly
 *  one place. */
async function dispatchRuleAction(db: AnyPgDb, rule: WorkflowRule, input: DispatchInput): Promise<void> {
  const entityType: NotificationEntityType = input.entityType;
  if (rule.actionType === "notify_owner" && input.ownerId) {
    await notifyWorkflowTriggered(db, {
      recipientId: input.ownerId,
      actorId: input.actorId,
      entityType,
      entityId: input.entityId,
      title: `${rule.message} — ${input.recordLabel}`,
      href: input.href,
    });
  } else if (rule.actionType === "create_task") {
    // M135: sanitizeActionConfig already rejects this combination at save time — entityType is
    // never "account" here in practice, but skip rather than create an FK-less orphan task if a
    // stale row somehow reached this point.
    if (input.entityType === "account") return;
    // Reuses createTaskRecord directly (not autoCreateFollowUpTask, which is Lead-only) with
    // source:"auto" — same audit trail lemlist's own hot-reply auto-task already uses.
    const cfg = (rule.actionConfig ?? { dueInDays: 0 }) as CreateTaskActionConfig;
    await createTaskRecord(
      db,
      {
        title: rule.message,
        leadId: input.entityType === "lead" ? input.entityId : null,
        contactId: input.entityType === "contact" ? input.entityId : null,
        opportunityId: input.entityType === "opportunity" ? input.entityId : null,
        dueAt: new Date(Date.now() + cfg.dueInDays * 24 * 60 * 60 * 1000),
        ownerId: input.ownerId,
        source: "auto",
      },
      null
    );
  } else if (rule.actionType === "update_field") {
    const cfg = rule.actionConfig as UpdateFieldActionConfig | null;
    if (cfg?.key) {
      // Loop safety (see ACTION_TYPES' own doc comment): `patch` can only ever be shaped
      // {customFields: {...}} — none of these four write functions have a path from that shape to
      // a typed status/stage column, so this action can never cause a status-reached rule to
      // re-fire itself.
      const patch = { customFields: { [cfg.key]: cfg.value } };
      if (input.entityType === "lead") await updateLeadRecord(db, input.entityId, patch);
      else if (input.entityType === "opportunity") await updateOpportunityRecord(db, input.entityId, patch);
      else if (input.entityType === "account") await updateAccountRecord(db, input.entityId, patch);
      else await updateContactRecord(db, input.entityId, patch);
    }
  } else if (rule.actionType === "set_status") {
    // sanitizeActionConfig already rejects entityType !== "lead" at save time.
    if (input.entityType !== "lead") return;
    const cfg = rule.actionConfig as SetStatusActionConfig | null;
    if (cfg?.status) await setLeadStatusFromWorkflow(db, input.entityId, cfg.status, input.actorId);
  } else if (rule.actionType === "disqualify") {
    // sanitizeActionConfig already rejects entityType !== "lead" at save time.
    if (input.entityType !== "lead") return;
    const cfg = rule.actionConfig as DisqualifyActionConfig | null;
    if (cfg?.category && cfg?.reason) await disqualifyLead(db, input.entityId, cfg.category, cfg.reason, input.actorId);
  }
}

/** Resolves the flat facts object a `field_condition` rule's `conditions` evaluates against —
 *  the record's current typed columns (including its just-saved status/stage label, unlike
 *  runWorkflowRules' factsForThisRecord which already knows that label from the status-reached
 *  event itself) merged with its customFields, same shape buildRecordFacts always produces.
 *
 *  M144 — exported so lib/db/validation-rules.ts's runValidationRules can reuse the exact same
 *  per-entity fetch/join instead of re-deriving it a second time; validation rules need this same
 *  "current DB state" snapshot as the base to merge a bubble's pending values on top of, just
 *  called synchronously before a write instead of after one. */
export async function fetchEntityFacts(db: AnyPgDb, entityType: WorkflowRuleEntityType, entityId: string): Promise<Record<string, unknown> | null> {
  if (entityType === "lead") {
    const [row] = await db.select({ lead: leads, statusLabel: leadStatuses.label }).from(leads).leftJoin(leadStatuses, eq(leads.statusId, leadStatuses.id)).where(eq(leads.id, entityId));
    return row ? buildRecordFacts({ status: row.statusLabel, doNotContact: row.lead.doNotContact }, row.lead.customFields) : null;
  }
  if (entityType === "opportunity") {
    const [row] = await db.select({ opp: opportunities, stageLabel: opportunityStages.label }).from(opportunities).leftJoin(opportunityStages, eq(opportunities.stageId, opportunityStages.id)).where(eq(opportunities.id, entityId));
    return row ? buildRecordFacts(opportunityTypedFacts(row.opp, row.stageLabel), row.opp.customFields) : null;
  }
  if (entityType === "account") {
    const [row] = await db.select().from(accounts).where(eq(accounts.id, entityId));
    return row ? buildRecordFacts({ lifecycleStatus: row.lifecycleStatus }, row.customFields) : null;
  }
  const [row] = await db.select().from(contacts).where(eq(contacts.id, entityId));
  return row ? buildRecordFacts({}, row.customFields) : null;
}

/** M141 — the `field_condition` trigger's own evaluator. Unlike runWorkflowRules (called right
 *  after a status write, matching on `toStatus`) and runTimeBasedWorkflowRules (a daily scan),
 *  this is called right after a record's *fields* are saved — its call sites today are in
 *  app/o/leads/actions.ts (updateLeadProgressionFields, setDemoOutcome's reschedule branch,
 *  replacing the old hardcoded promoteLeadToDemoBooked()) and lib/db/interactions-write.ts
 *  (logManualInteraction, replacing the old hardcoded AUTO_DISQUALIFY_REASON map — M145). Always
 *  re-fetches the record so `conditions` sees the just-written values, not whatever the caller had
 *  in memory before the save.
 *
 *  M145 — `overrides` merges on top of those fetched facts, for a "just happened" fact that has no
 *  column to fetch at all (e.g. logManualInteraction's `callOutcome` — meaningful only for the
 *  instant a call is logged, never a persisted value `fetchEntityFacts` could read back). Same
 *  override-on-top-of-fetched-facts shape lib/db/validation-rules.ts's runValidationRules already
 *  uses for the same reason. Omit it (or pass `{}`) for the ordinary "record was saved" case.
 *
 *  Degrades silently (same as runWorkflowRules) if the table doesn't exist yet. */
export async function runFieldConditionWorkflowRules(
  db: AnyPgDb,
  input: { entityType: WorkflowRuleEntityType; entityId: string; ownerId: string | null; recordLabel: string; href: string; actorId: string | null },
  overrides?: Record<string, unknown>
): Promise<void> {
  let rules: WorkflowRule[];
  try {
    rules = await db
      .select()
      .from(workflowRules)
      .where(and(eq(workflowRules.entityType, input.entityType), eq(workflowRules.triggerType, "field_condition"), eq(workflowRules.enabled, true)));
  } catch {
    return;
  }
  if (rules.length === 0) return;

  const fetched = await fetchEntityFacts(db, input.entityType, input.entityId);
  if (!fetched) return;
  const facts = overrides ? { ...fetched, ...overrides } : fetched;

  for (const rule of rules) {
    if (!rule.conditions || !evaluateConditionTree(rule.conditions as ConditionGroup, facts)) continue;
    await dispatchRuleAction(db, rule, input);
  }
}

/** Called right after a status/stage write lands (see this file's own header for the exact two
 *  call sites). Finds every enabled, triggerType="status_reached" rule matching `entityType`+
 *  `toStatus`, then narrows further by each matched rule's own `conditions` (M133) before
 *  dispatching one action per surviving match — most setups will have at most one matching rule,
 *  but nothing stops an admin from defining more than one for the same status. Degrades silently
 *  (no rules fire, nothing throws) if the workflow_rules table doesn't exist yet (pre-migration).
 *
 *  A rule with `conditions === null` (every rule from before M133, and any new rule an admin
 *  leaves condition-free) always passes this check — its behavior is exactly the plain
 *  toStatus-reached match it always was. */
export async function runWorkflowRules(
  db: AnyPgDb,
  input: { entityType: WorkflowRuleEntityType; toStatus: string; entityId: string; ownerId: string | null; recordLabel: string; href: string; actorId: string | null }
): Promise<void> {
  let matches: WorkflowRule[];
  try {
    matches = await db
      .select()
      .from(workflowRules)
      .where(
        and(
          eq(workflowRules.entityType, input.entityType),
          eq(workflowRules.triggerType, "status_reached"),
          eq(workflowRules.toStatus, input.toStatus),
          eq(workflowRules.enabled, true)
        )
      );
  } catch {
    return;
  }

  // M133: `conditions` narrows which of the toStatus-matched rules above actually fire. Loaded at
  // most once per call (not per rule) and only if some matched rule actually has a condition to
  // check — most setups won't — rather than fetching the record on every single status change
  // regardless of whether any rule needs it.
  let recordFacts: Record<string, unknown> | null | undefined;
  async function factsForThisRecord(): Promise<Record<string, unknown> | null> {
    if (recordFacts !== undefined) return recordFacts;
    if (input.entityType === "lead") {
      const [row] = await db.select().from(leads).where(eq(leads.id, input.entityId));
      recordFacts = row ? buildRecordFacts({ status: input.toStatus, doNotContact: row.doNotContact }, row.customFields) : null;
    } else if (input.entityType === "opportunity") {
      const [row] = await db.select().from(opportunities).where(eq(opportunities.id, input.entityId));
      recordFacts = row ? buildRecordFacts(opportunityTypedFacts(row, input.toStatus), row.customFields) : null;
    } else if (input.entityType === "account") {
      const [row] = await db.select().from(accounts).where(eq(accounts.id, input.entityId));
      recordFacts = row ? buildRecordFacts({ lifecycleStatus: input.toStatus }, row.customFields) : null;
    } else {
      // Contact has no status-reached trigger (see WorkflowRuleEntityType's own doc comment) —
      // nothing calls runWorkflowRules with entityType="contact", this branch exists only so the
      // four-way switch stays exhaustive.
      recordFacts = null;
    }
    return recordFacts;
  }

  for (const rule of matches) {
    if (rule.conditions) {
      const facts = await factsForThisRecord();
      if (!facts || !evaluateConditionTree(rule.conditions as ConditionGroup, facts)) continue;
    }
    await dispatchRuleAction(db, rule, input);
  }
}

/** M134 — the "no_activity" trigger's own evaluator, called from a daily cron
 *  (app/api/cron/workflow-check/route.ts), not from either status-write call site.
 *
 *  For every enabled `no_activity` rule: scans that entityType's non-terminal records (a
 *  converted or Disqualified Lead, or a Closed Won/Lost Opportunity, is never a candidate — a
 *  done deal has nothing left to be "idle" about), resolves each one's last-activity timestamp
 *  (MAX(interactions.occurredAt), falling back to the record's own updatedAt when it has no
 *  interactions at all), and fires the rule's action once a record has been idle at least
 *  `triggerConfig.days`. `conditions` (M133) applies here too, narrowing further, evaluated
 *  against a lighter facts object than the status-reached path's — see buildLeadFacts/
 *  buildOpportunityFacts below for exactly what's resolved.
 *
 *  Idempotency (workflow_rule_firings): a record that's still idle on tomorrow's poll must NOT
 *  re-fire — only a real, newer activity timestamp than the one recorded at the last firing
 *  re-arms it. This is the one piece of real new infrastructure this milestone adds; getting it
 *  wrong means either silent non-firing (never re-arms) or daily-spam notifications (re-fires
 *  even with no new activity) — see the table's own schema comment. */
export async function runTimeBasedWorkflowRules(db: AnyPgDb): Promise<{ scanned: number; fired: number }> {
  let rules: WorkflowRule[];
  try {
    rules = await db
      .select()
      .from(workflowRules)
      .where(and(eq(workflowRules.triggerType, "no_activity"), eq(workflowRules.enabled, true)));
  } catch {
    return { scanned: 0, fired: 0 };
  }

  let scanned = 0;
  let fired = 0;

  for (const rule of rules) {
    const cfg = rule.triggerConfig as TimeBasedTriggerConfig | null;
    if (!cfg?.days || cfg.days <= 0) continue;
    const cutoff = new Date(Date.now() - cfg.days * 24 * 60 * 60 * 1000);

    let candidates: IdleCandidate[];
    if (rule.entityType === "lead") candidates = await scanIdleLeads(db, cutoff);
    else if (rule.entityType === "opportunity") candidates = await scanIdleOpportunities(db, cutoff);
    else if (rule.entityType === "account") candidates = await scanIdleAccounts(db, cutoff);
    else candidates = await scanIdleContacts(db, cutoff);

    for (const candidate of candidates) {
      scanned++;
      if (rule.conditions) {
        const facts = buildRecordFacts(candidate.typedFacts, candidate.customFields);
        if (!evaluateConditionTree(rule.conditions as ConditionGroup, facts)) continue;
      }

      const [existing] = await db
        .select()
        .from(workflowRuleFirings)
        .where(and(eq(workflowRuleFirings.ruleId, rule.id), eq(workflowRuleFirings.entityId, candidate.id)));
      // Already fired for this exact idle period — the record hasn't had any activity since,
      // so re-firing would just be the same notification/task every day forever.
      if (existing && existing.lastActivityAt.getTime() >= candidate.lastActivityAt.getTime()) continue;

      await dispatchRuleAction(db, rule, {
        entityType: rule.entityType as WorkflowRuleEntityType,
        entityId: candidate.id,
        ownerId: candidate.ownerId,
        recordLabel: candidate.recordLabel,
        href: candidate.href,
        actorId: null,
      });
      fired++;

      if (existing) {
        await db
          .update(workflowRuleFirings)
          .set({ lastActivityAt: candidate.lastActivityAt, firedAt: new Date() })
          .where(eq(workflowRuleFirings.id, existing.id));
      } else {
        await db.insert(workflowRuleFirings).values({ ruleId: rule.id, entityId: candidate.id, lastActivityAt: candidate.lastActivityAt });
      }
    }
  }

  return { scanned, fired };
}

type IdleCandidate = {
  id: string;
  ownerId: string | null;
  recordLabel: string;
  href: string;
  lastActivityAt: Date;
  typedFacts: Record<string, unknown>;
  customFields: unknown;
};

async function scanIdleLeads(db: AnyPgDb, cutoff: Date): Promise<IdleCandidate[]> {
  const rows = await db
    .select({
      id: leads.id,
      ownerId: leads.leadOwnerId,
      firstName: leads.firstName,
      doNotContact: leads.doNotContact,
      customFields: leads.customFields,
      updatedAt: leads.updatedAt,
    })
    .from(leads)
    // Terminal Leads are never candidates — converted ones became an Opportunity (that's the
    // record to watch for idleness now), and a Disqualified one is deliberately done, not idle.
    .where(and(eq(leads.converted, false), or(isNull(leads.demoOutcome), ne(leads.demoOutcome, "Disqualified"))));
  if (rows.length === 0) return [];

  const lastActivityByLead = new Map<string, Date>();
  const activityRows = await db
    .select({ leadId: interactions.leadId, last: sql<Date>`max(${interactions.occurredAt})` })
    .from(interactions)
    .where(inArray(interactions.leadId, rows.map((r) => r.id)))
    .groupBy(interactions.leadId);
  for (const r of activityRows) if (r.leadId) lastActivityByLead.set(r.leadId, new Date(r.last));

  const out: IdleCandidate[] = [];
  for (const row of rows) {
    const lastActivityAt = lastActivityByLead.get(row.id) ?? row.updatedAt;
    if (lastActivityAt.getTime() > cutoff.getTime()) continue; // still active within the window
    out.push({
      id: row.id,
      ownerId: row.ownerId,
      recordLabel: row.firstName,
      href: `/o/leads/${row.id}`,
      lastActivityAt,
      typedFacts: { doNotContact: row.doNotContact },
      customFields: row.customFields,
    });
  }
  return out;
}

async function scanIdleOpportunities(db: AnyPgDb, cutoff: Date): Promise<IdleCandidate[]> {
  const rows = await db
    .select({ opp: opportunities, stageLabel: opportunityStages.label })
    .from(opportunities)
    .leftJoin(opportunityStages, eq(opportunities.stageId, opportunityStages.id))
    // Same reasoning as Leads — a Closed Won/Lost deal is finished, not idle.
    .where(and(isNull(opportunities.deletedAt), notInArray(opportunityStages.label, ["Closed Won", "Closed Lost"])));
  if (rows.length === 0) return [];

  const lastActivityByOpp = new Map<string, Date>();
  const activityRows = await db
    .select({ opportunityId: interactions.opportunityId, last: sql<Date>`max(${interactions.occurredAt})` })
    .from(interactions)
    .where(inArray(interactions.opportunityId, rows.map((r) => r.opp.id)))
    .groupBy(interactions.opportunityId);
  for (const r of activityRows) if (r.opportunityId) lastActivityByOpp.set(r.opportunityId, new Date(r.last));

  const out: IdleCandidate[] = [];
  for (const row of rows) {
    const lastActivityAt = lastActivityByOpp.get(row.opp.id) ?? row.opp.updatedAt;
    if (lastActivityAt.getTime() > cutoff.getTime()) continue;
    out.push({
      id: row.opp.id,
      ownerId: row.opp.ownerId,
      recordLabel: row.opp.name,
      href: `/d/opportunities/${row.opp.id}`,
      lastActivityAt,
      typedFacts: opportunityTypedFacts(row.opp, row.stageLabel),
      customFields: row.opp.customFields,
    });
  }
  return out;
}

async function scanIdleAccounts(db: AnyPgDb, cutoff: Date): Promise<IdleCandidate[]> {
  const rows = await db
    .select({
      id: accounts.id,
      ownerId: accounts.ownerId,
      name: accounts.name,
      lifecycleStatus: accounts.lifecycleStatus,
      customFields: accounts.customFields,
      updatedAt: accounts.updatedAt,
    })
    .from(accounts)
    // A Churned account is done, not idle — same reasoning as Closed Won/Lost Opportunities.
    .where(and(isNull(accounts.deletedAt), ne(accounts.lifecycleStatus, "Churned")));
  if (rows.length === 0) return [];

  const lastActivityByAccount = new Map<string, Date>();
  const activityRows = await db
    .select({ accountId: interactions.accountId, last: sql<Date>`max(${interactions.occurredAt})` })
    .from(interactions)
    .where(inArray(interactions.accountId, rows.map((r) => r.id)))
    .groupBy(interactions.accountId);
  for (const r of activityRows) if (r.accountId) lastActivityByAccount.set(r.accountId, new Date(r.last));

  const out: IdleCandidate[] = [];
  for (const row of rows) {
    const lastActivityAt = lastActivityByAccount.get(row.id) ?? row.updatedAt;
    if (lastActivityAt.getTime() > cutoff.getTime()) continue;
    out.push({
      id: row.id,
      ownerId: row.ownerId,
      recordLabel: row.name,
      href: `/d/accounts/${row.id}`,
      lastActivityAt,
      typedFacts: { lifecycleStatus: row.lifecycleStatus },
      customFields: row.customFields,
    });
  }
  return out;
}

async function scanIdleContacts(db: AnyPgDb, cutoff: Date): Promise<IdleCandidate[]> {
  const rows = await db
    .select({
      id: contacts.id,
      ownerId: contacts.ownerId,
      firstName: contacts.firstName,
      customFields: contacts.customFields,
      updatedAt: contacts.updatedAt,
    })
    .from(contacts)
    // No terminal concept for Contact (see WorkflowRuleEntityType's own doc comment) — every
    // non-deleted contact is a candidate.
    .where(isNull(contacts.deletedAt));
  if (rows.length === 0) return [];

  const lastActivityByContact = new Map<string, Date>();
  const activityRows = await db
    .select({ contactId: interactions.contactId, last: sql<Date>`max(${interactions.occurredAt})` })
    .from(interactions)
    .where(inArray(interactions.contactId, rows.map((r) => r.id)))
    .groupBy(interactions.contactId);
  for (const r of activityRows) if (r.contactId) lastActivityByContact.set(r.contactId, new Date(r.last));

  const out: IdleCandidate[] = [];
  for (const row of rows) {
    const lastActivityAt = lastActivityByContact.get(row.id) ?? row.updatedAt;
    if (lastActivityAt.getTime() > cutoff.getTime()) continue;
    out.push({
      id: row.id,
      ownerId: row.ownerId,
      recordLabel: row.firstName,
      href: `/d/contacts/${row.id}`,
      lastActivityAt,
      typedFacts: {},
      customFields: row.customFields,
    });
  }
  return out;
}

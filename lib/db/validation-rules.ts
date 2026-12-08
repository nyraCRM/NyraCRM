/* Cross-field validation rules (M144, admin console → Validation) — blocks a save with a custom
   error message when a condition tree does NOT hold. Reuses lib/logic/condition-tree.ts's
   evaluator a third time (after Dynamic Logic's field visibility and Workflow rules' conditions)
   rather than building a bespoke validator.

   Semantics: a rule's `conditions` describes what MUST HOLD to be valid — the save is blocked
   when the tree evaluates false. Deliberately the inverse of Salesforce's own convention
   ("formula returns TRUE = error"), a well-known source of admin mistakes there; "Close Date is
   after Open Date" should read as the validity condition itself, not its negation.

   Enforcement isn't a single chokepoint — parseCustomFields (lib/db/custom-fields.ts) has no DB
   access and can't see cross-bubble or typed-column facts, so it can't be the enforcement point
   by itself. Instead runValidationRules is called identically from every bubble/create server
   action, right after parseCustomFields succeeds and before the write lands (see
   app/o/leads/actions.ts and app/d/actions.ts) — the same accepted "wire it into each relevant
   write path" pattern lib/db/workflow-rules.ts's own field_condition trigger already uses, just
   at more call sites since a save has to be blocked synchronously, not fired-and-forgotten after
   the fact. */
import { and, eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { validationRules } from "./schema";
import { listFieldDefs } from "./custom-fields";
import { fetchEntityFacts, type WorkflowRuleEntityType } from "./workflow-rules";
import { sanitizeConditionGroup, evaluateConditionTree, type ConditionGroup } from "../logic/condition-tree";
import { LEAD_TYPED_CANDIDATES, OPPORTUNITY_TYPED_CANDIDATES, ACCOUNT_TYPED_CANDIDATES, CONTACT_TYPED_CANDIDATES, type FactCandidate } from "../logic/record-facts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

// Same four objects Workflow rules cover (lib/db/workflow-rules.ts's WorkflowRuleEntityType) —
// Product/Document have no bubbles/save actions to enforce this from yet (see this file's own
// header and M144's plan).
export type ValidationRuleEntityType = WorkflowRuleEntityType;

function typedCandidatesFor(entityType: ValidationRuleEntityType): FactCandidate[] {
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

export type ValidationRule = {
  id: string;
  name: string;
  entityType: string;
  conditions: unknown;
  message: string;
  enabled: boolean;
  createdAt: Date;
};

const clean = (v: string | null | undefined) => {
  const t = (v ?? "").trim();
  return t ? t : null;
};

export async function listValidationRules(db: AnyPgDb): Promise<ValidationRule[]> {
  try {
    return await db.select().from(validationRules).orderBy(validationRules.createdAt);
  } catch {
    return [];
  }
}

export type NewValidationRuleInput = {
  name: string;
  entityType: ValidationRuleEntityType;
  conditions: unknown;
  message: string;
  enabled?: boolean;
};

/** Server-side source of truth for a rule's `conditions` — same relationship
 *  lib/db/workflow-rules.ts's own sanitizeConditions has to its rules, reusing the identical
 *  "typed candidates ∪ real custom field defs" validity check via the shared
 *  sanitizeConditionGroup (lib/logic/condition-tree.ts). Empty/all-invalid rejected outright
 *  (unlike Workflow conditions, which may legitimately be null) — a validation rule with nothing
 *  to check has no reason to exist. */
async function sanitizeConditions(db: AnyPgDb, entityType: ValidationRuleEntityType, raw: unknown): Promise<ConditionGroup> {
  const typedKeys = typedCandidatesFor(entityType).map((c) => c.key);
  const defs = await listFieldDefs(db, entityType);
  const validKeys = new Set([...typedKeys, ...defs.map((d) => d.key)]);
  const conditions = sanitizeConditionGroup(raw, (field) => validKeys.has(field));
  if (!conditions || conditions.rules.length === 0) throw new Error("Add at least one condition — a validation rule needs something to check.");
  return conditions;
}

export async function createValidationRule(db: AnyPgDb, input: NewValidationRuleInput, actorId: string | null): Promise<ValidationRule> {
  const name = clean(input.name);
  const message = clean(input.message);
  if (!name) throw new Error("Rule name is required.");
  if (!message) throw new Error("Error message is required.");
  const conditions = await sanitizeConditions(db, input.entityType, input.conditions);
  const [row] = await db
    .insert(validationRules)
    .values({ name, entityType: input.entityType, conditions, message, enabled: input.enabled ?? true, createdBy: actorId })
    .returning();
  return row;
}

export async function updateValidationRule(db: AnyPgDb, id: string, input: Partial<NewValidationRuleInput>): Promise<ValidationRule> {
  const set: Record<string, unknown> = {};
  if (input.name !== undefined) {
    const name = clean(input.name);
    if (!name) throw new Error("Rule name is required.");
    set.name = name;
  }
  if (input.message !== undefined) {
    const message = clean(input.message);
    if (!message) throw new Error("Error message is required.");
    set.message = message;
  }
  if (input.enabled !== undefined) set.enabled = input.enabled;
  if (input.entityType !== undefined || input.conditions !== undefined) {
    const entityType: ValidationRuleEntityType =
      (input.entityType as ValidationRuleEntityType | undefined) ??
      ((await db.select({ entityType: validationRules.entityType }).from(validationRules).where(eq(validationRules.id, id)))[0]?.entityType as ValidationRuleEntityType | undefined) ??
      "lead";
    if (input.entityType !== undefined) set.entityType = entityType;
    if (input.conditions !== undefined) set.conditions = await sanitizeConditions(db, entityType, input.conditions);
  }
  const [row] = await db.update(validationRules).set(set).where(eq(validationRules.id, id)).returning();
  if (!row) throw new Error("Rule not found.");
  return row;
}

export async function deleteValidationRule(db: AnyPgDb, id: string): Promise<void> {
  await db.delete(validationRules).where(eq(validationRules.id, id));
}

/** The enforcement entry point — called from every bubble/create server action right after
 *  parseCustomFields succeeds and before the write lands. `entityId` is null on create (no row
 *  exists yet to fetch pending facts from); `overrides` is this specific call's about-to-be-
 *  written values — the small curated typed-candidate subset this bubble touches (if any) plus
 *  the freshly-parsed custom field values — layered on top of the record's current DB state
 *  (reused via fetchEntityFacts, lib/db/workflow-rules.ts, the exact same fetch the
 *  field_condition trigger already relies on).
 *
 *  A field this call doesn't touch and that isn't already on the DB row (e.g. a brand-new create)
 *  simply reads as empty — is_empty-safe by construction (lib/logic/condition-tree.ts), so a rule
 *  that needs a field to be present has to say so explicitly with is_not_empty rather than
 *  relying on absence to fail the check. Degrades silently (same as workflow-rules.ts) if the
 *  validation_rules table doesn't exist yet. */
export async function runValidationRules(
  db: AnyPgDb,
  entityType: ValidationRuleEntityType,
  entityId: string | null,
  overrides: Record<string, unknown>
): Promise<{ ok: true } | { ok: false; errors: string[] }> {
  let rules: ValidationRule[];
  try {
    rules = await db
      .select()
      .from(validationRules)
      .where(and(eq(validationRules.entityType, entityType), eq(validationRules.enabled, true)));
  } catch {
    return { ok: true };
  }
  if (rules.length === 0) return { ok: true };

  const existing = entityId ? await fetchEntityFacts(db, entityType, entityId) : null;
  const facts = { ...(existing ?? {}), ...overrides };

  const errors: string[] = [];
  for (const rule of rules) {
    if (!rule.conditions) continue;
    if (!evaluateConditionTree(rule.conditions as ConditionGroup, facts)) errors.push(rule.message);
  }
  return errors.length ? { ok: false, errors } : { ok: true };
}

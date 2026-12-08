/* Record facts (M133) — pure, framework-free (no DB import), like condition-tree.ts itself.
   Bridges a workflow rule's `conditions` (lib/db/workflow-rules.ts) to lib/logic/condition-tree.ts's
   evaluator: a flat `Record<string, unknown>` of "field key -> current value", covering both a
   handful of useful typed columns and the object's own admin-defined custom fields, so a rule can
   condition on "Deal Type = Enterprise" the same way it conditions on "Stage = Negotiation".

   Deliberately NOT every column — just the ones worth conditioning a workflow on. Extend
   {LEAD,OPPORTUNITY}_TYPED_CANDIDATES (and buildLeadFacts/buildOpportunityFacts) together if a
   rule ever needs another one; both the admin field-picker and the fire-time evaluator read from
   the same list, so they can't drift apart. */

import { CALL_OUTCOME_LABELS } from "../dialer/disposition";

export type FactCandidate = { key: string; label: string; fieldType: string; options?: string[] };

export const LEAD_TYPED_CANDIDATES: FactCandidate[] = [
  { key: "status", label: "Status", fieldType: "select" },
  { key: "doNotContact", label: "Do not contact", fieldType: "checkbox" },
  // M145 — NOT a persisted column like the two above: only meaningful for the instant a call is
  // being logged (lib/db/interactions-write.ts passes it in as a runFieldConditionWorkflowRules
  // override), so it reads as absent/undefined for every other field_condition evaluation. Lets
  // "a call was logged with this outcome" become an ordinary, admin-editable Workflow rule
  // (trigger: field_condition, action: disqualify) instead of the hardcoded AUTO_DISQUALIFY_REASON
  // map this replaces. Options come straight from CALL_OUTCOME_LABELS (lib/dialer/disposition.ts)
  // — the same map interactions-write.ts uses to produce the fact's actual value, so the two can
  // never drift apart.
  { key: "callOutcome", label: "Call Outcome", fieldType: "select", options: Object.values(CALL_OUTCOME_LABELS) },
];

export const OPPORTUNITY_TYPED_CANDIDATES: FactCandidate[] = [
  { key: "stage", label: "Stage", fieldType: "select" },
  { key: "estimatedValue", label: "Estimated value", fieldType: "number" },
  // M144 — MEDDPICC's 8 real typed columns (lib/db/schema.ts), previously invisible to any
  // condition tree despite being exactly the fields a cross-field validation rule on an
  // Opportunity would most plausibly want (e.g. "Economic Buyer must be set before Proposal").
  // The two *ContactId fields have no reference-field type in this engine — exposed as plain
  // text, which still supports the operator that actually matters for them (is_empty/is_not_empty).
  { key: "meddpiccMetrics", label: "MEDDPICC: Metrics", fieldType: "text" },
  { key: "meddpiccEconomicBuyerContactId", label: "MEDDPICC: Economic Buyer", fieldType: "text" },
  { key: "meddpiccDecisionCriteria", label: "MEDDPICC: Decision Criteria", fieldType: "text" },
  { key: "meddpiccDecisionProcess", label: "MEDDPICC: Decision Process", fieldType: "text" },
  { key: "meddpiccPaperProcess", label: "MEDDPICC: Paper Process", fieldType: "text" },
  { key: "meddpiccIdentifyPain", label: "MEDDPICC: Identify Pain", fieldType: "text" },
  { key: "meddpiccChampionContactId", label: "MEDDPICC: Champion", fieldType: "text" },
  { key: "meddpiccCompetition", label: "MEDDPICC: Competition", fieldType: "text" },
];

// M135: Account has one real status-like column (lifecycleStatus — see lib/crm-data.ts's
// ACCOUNT_LIFECYCLE_STATUSES). Contact has no typed column worth conditioning on at all — its
// candidates list stays empty, every condition on a Contact rule is over a custom field.
export const ACCOUNT_TYPED_CANDIDATES: FactCandidate[] = [{ key: "lifecycleStatus", label: "Status", fieldType: "select" }];
export const CONTACT_TYPED_CANDIDATES: FactCandidate[] = [];

/* M158 — Saved Views filter against a list page's own row projection (OppView/LeadView/...), which
   is thinner than the DB row workflow/validation rules evaluate against (e.g. OppView has no
   MEDDPICC fields, LeadView has no doNotContact/callOutcome). These narrow each entity's
   TYPED_CANDIDATES down to just the fields the corresponding *RowFacts function below actually
   populates, so the Saved View builder never offers a condition it can't evaluate. Kept as a
   filter over the *_TYPED_CANDIDATES arrays (not a separate hand-written list) so a new field
   added there can never silently drift out of sync in spelling/label/fieldType. */
export const OPPORTUNITY_LIST_CANDIDATES: FactCandidate[] = OPPORTUNITY_TYPED_CANDIDATES.filter((c) => c.key === "stage" || c.key === "estimatedValue");
export const LEAD_LIST_CANDIDATES: FactCandidate[] = LEAD_TYPED_CANDIDATES.filter((c) => c.key === "status");
export const ACCOUNT_LIST_CANDIDATES: FactCandidate[] = ACCOUNT_TYPED_CANDIDATES;
export const CONTACT_LIST_CANDIDATES: FactCandidate[] = CONTACT_TYPED_CANDIDATES;

/** Merges typed-column facts with the record's own customFields into one flat facts object.
 *  Custom fields win on a key collision (should never happen in practice — see this file's own
 *  header) since they're the more specific, admin-authored source. */
export function buildRecordFacts(typedFacts: Record<string, unknown>, customFields: unknown): Record<string, unknown> {
  return { ...typedFacts, ...((customFields as Record<string, unknown> | null) ?? {}) };
}

export type ConditionCandidateLike = { key: string; label: string; fieldType: string; options: string[] | null };

/** The "typed candidates ∪ real custom fields, with live status/stage options filled in" list
 *  every condition-tree consumer needs for its field picker — was hand-duplicated per admin page
 *  (Validation, Workflows) until Saved Views (M158) became a third consumer. A select-type typed
 *  candidate that already carries its own options (e.g. Call Outcome) keeps them rather than being
 *  overwritten with `liveOptions` — those two option sets mean different things (see
 *  {LEAD,OPPORTUNITY}_TYPED_CANDIDATES's own comments). */
export function buildConditionCandidates(
  typed: FactCandidate[],
  defs: { key: string; label: string; fieldType: string; options: string[] | null }[],
  liveOptions: string[]
): ConditionCandidateLike[] {
  const withLiveOptions = typed.map((c) => ({ ...c, options: c.fieldType === "select" ? (c.options ?? liveOptions) : null }));
  return [...withLiveOptions, ...defs.map((d) => ({ key: d.key, label: d.label, fieldType: d.fieldType, options: d.options }))];
}

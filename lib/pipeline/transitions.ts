/* Stage/status transition validation for the drag-and-drop boards (Leads + Opportunities).
   Pure — no next/*, no drizzle, no lib/db imports — so the same check runs both server-side
   (before the write) and client-side (dimming disallowed columns during a drag), without ever
   trusting the client-side check alone.

   Rule: a card may move only to the position immediately before or after its current position
   among a pipeline's ORDERED statuses. Terminal statuses are exempt in both directions — reachable
   from anywhere, and re-openable from anywhere (a deal can close early or a disqualified lead can
   be reopened without walking back through every stage).

   This validator is intentionally only used by the board's DRAG path (updateOpportunityStage) — a
   deliberate action through a dedicated control (StageSelect, the Demo Outcome control, or the
   full edit forms) is never blocked by it, same as clicking a stage dropdown on the opportunity
   detail page today isn't gated by any adjacency rule.

   `lead`'s rule set is currently DEAD CODE in the running app: M91 made the Leads board
   permanently drag-disabled (components/crm/LeadsBoard.tsx passes `disabled` unconditionally —
   status is now driven entirely by automation: promoteLeadToWorking / admin-configured
   field_condition workflow rules (M141, see lib/db/workflow-rules.ts) / setDemoOutcome, never a
   drag), so KanbanBoard's onDragStart never fires for it and neither
   validateTransition nor allowedTargets is ever called against a real lead card. Left as a static
   label list (not rewired to the role-based lookups in lib/db/lead-statuses.ts the way every
   *live* piece of lead-status automation was for M136/M137) on purpose — there's no running
   behavior to keep correct. If the Leads board's drag is ever re-enabled, this needs to become
   dynamic (statuses ordered/partitioned by role, same as the board's own `columns` prop already
   is) before it can be trusted again. */

export type Pipeline = "lead" | "opportunity";
export type TransitionResult = { ok: true } | { ok: false; reason: string };
export type PipelineRules = { sequence: readonly string[]; terminal: readonly string[] };

// M159 — opportunity's entry is now stale scaffolding, kept only as the last-resort fallback for
// a call site that doesn't pass live `rules` (there shouldn't be one — every real opportunity call
// site now builds its rules from lib/db/opportunity-stages.ts's live stage rows and passes them
// explicitly, since stages are admin-editable and this hardcoded list can't track a rename/reorder/
// add). `lead` stays genuinely static — see the module comment above for why that's safe.
export const PIPELINE_RULES: Record<Pipeline, PipelineRules> = {
  opportunity: {
    sequence: ["Demo Done", "Qualified", "Technical Validation", "Proposal", "Negotiation", "Pending Payment"],
    terminal: ["Closed Won", "Closed Lost"],
  },
  lead: {
    sequence: ["Open", "Working", "Demo Booked"],
    terminal: ["Pending Qualification", "Disqualified"],
  },
};

/** Ordered predicates — each returns a verdict or null ("no opinion, try the next rule"). This is
 *  the extension seam for future rules (required-fields-before-advancing, role-based gates) —
 *  add a predicate here, no call-site changes needed. */
type TransitionInput = { pipeline: Pipeline; from: string | null; to: string; rules: PipelineRules };
type Rule = (i: TransitionInput) => TransitionResult | null;

const unknownTarget: Rule = ({ rules, to }) => {
  if (rules.sequence.includes(to) || rules.terminal.includes(to)) return null;
  return { ok: false, reason: `"${to}" isn't a valid stage.` };
};

/** Rejects a move FROM a label this pipeline doesn't recognize — e.g. the Leads board's synthetic
 *  "Qualified" column (a converted lead, tracked by leads.converted, never a real leadStatuses
 *  row — see lib/data/leads.ts's LeadView.converted / components/crm/LeadsBoard.tsx). Without this,
 *  `sequence.indexOf(from)` returns -1 for an unrecognized origin, and adjacency's
 *  `Math.abs(toIdx - (-1)) === 1` can accidentally validate a move as "adjacent" by coincidence —
 *  and terminalTarget would wrongly bless a move to Disqualified/Pending Qualification (or Closed
 *  Won/Lost for opportunities) regardless of origin. Must run before both of those. `from === null`
 *  (a card with no prior stage at all) is left to terminalOrigin below, not rejected here. */
const unknownOrigin: Rule = ({ rules, from }) => {
  if (from === null) return null;
  if (rules.sequence.includes(from) || rules.terminal.includes(from)) return null;
  return { ok: false, reason: `"${from}" isn't a valid stage to move from.` };
};

const terminalTarget: Rule = ({ rules, to }) => (rules.terminal.includes(to) ? { ok: true } : null);

const terminalOrigin: Rule = ({ rules, from }) => (from === null || rules.terminal.includes(from) ? { ok: true } : null);

const adjacency: Rule = ({ pipeline, from, to, rules }) => {
  const { sequence } = rules;
  const fromIdx = sequence.indexOf(from!);
  const toIdx = sequence.indexOf(to);
  if (Math.abs(toIdx - fromIdx) === 1) return { ok: true };
  const skipped = sequence.slice(Math.min(fromIdx, toIdx) + 1, Math.max(fromIdx, toIdx));
  const noun = pipeline === "opportunity" ? "stage" : "status";
  return {
    ok: false,
    reason: `${from} → ${to} skips ${skipped.join(" and ")}. Move it one ${noun} at a time.`,
  };
};

const RULES: Rule[] = [unknownTarget, unknownOrigin, terminalTarget, terminalOrigin, adjacency];

/** `rules` overrides the static `PIPELINE_RULES[pipeline]` lookup — pass the pipeline's live,
 *  admin-editable stage/status list here (see lib/db/opportunity-stages.ts's listStageRows for the
 *  opportunity pipeline) rather than relying on the stale fallback. */
export function validateTransition(pipeline: Pipeline, from: string | null, to: string, rules?: PipelineRules): TransitionResult {
  if (from === to) return { ok: true };
  const effectiveRules = rules ?? PIPELINE_RULES[pipeline];
  for (const rule of RULES) {
    const verdict = rule({ pipeline, from, to, rules: effectiveRules });
    if (verdict) return verdict;
  }
  return { ok: true };
}

/** Labels a card at `from` may legally land on — drives column dimming during a drag. */
export function allowedTargets(pipeline: Pipeline, from: string | null, rules?: PipelineRules): string[] {
  const effectiveRules = rules ?? PIPELINE_RULES[pipeline];
  const all = [...effectiveRules.sequence, ...effectiveRules.terminal];
  return all.filter((to) => validateTransition(pipeline, from, to, effectiveRules).ok);
}

/** M159 — derives `{sequence, terminal}` from live opportunity_stages rows (ordered by position),
 *  the shape every real opportunity call site needs (board drag, StageSelect's server-side gate).
 *  Deliberately lives here, not in lib/db/opportunity-stages.ts (which imports Drizzle) — this file
 *  stays DB-free on purpose (see the module header) so a "use client" board component can call it
 *  directly instead of pulling Drizzle/postgres into the browser bundle. The terminal check is
 *  duplicated from lib/db/opportunity-stages.ts's isTerminalRole for the same reason — both are
 *  one line, tied to the same fixed closed_won/closed_lost pair. */
export function buildOpportunityStageRules(rows: { label: string; systemRole?: string | null }[]): PipelineRules {
  const isTerminal = (role: string | null | undefined) => role === "closed_won" || role === "closed_lost";
  return {
    sequence: rows.filter((r) => !isTerminal(r.systemRole)).map((r) => r.label),
    terminal: rows.filter((r) => isTerminal(r.systemRole)).map((r) => r.label),
  };
}

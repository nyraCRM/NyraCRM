/* Demo qualification workflow: after a demo, a rep records the outcome. Qualified converts the
   lead to an Opportunity; Pending Qualification / Disqualified move the lead's status to match.
   A Disqualified outcome requires a category + reason — see setDemoOutcome (app/o/leads/actions.ts).
   M146: the category/reason taxonomy itself moved out of this file into lib/db/disqualify-
   reasons.ts (admin-editable, Admin → Pipeline) — this file keeps only the outcome enum, which
   stayed out of scope for that milestone. */

/** "No Show" and "Rescheduled" are deliberately NOT among the 5 canonical lead-pipeline statuses
 *  (Open/Working/Demo Booked/Pending Qualification/Disqualified, see leadStatuses/M37) — both
 *  record what happened at a booked demo without forcing a stage change, since neither one
 *  disqualifies the lead, it just needs a new date. See setDemoOutcome's special-case for both:
 *  each requires a new demo date, writes it to the `demo_date` custom field (the same one the
 *  Lead Progression bubble already displays), and then resets the outcome back to unset so the
 *  bubble prompts for a real outcome again once the rescheduled demo happens. */
export const DEMO_OUTCOMES = ["Qualified", "No Show", "Rescheduled", "Pending Qualification", "Disqualified"] as const;
export type DemoOutcome = (typeof DEMO_OUTCOMES)[number];

/** Outcomes that need a new demo date instead of moving the pipeline stage — see the comment
 *  above and setDemoOutcome's own handling. */
export const RESCHEDULE_OUTCOMES = new Set<DemoOutcome>(["No Show", "Rescheduled"]);

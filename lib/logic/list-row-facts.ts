/* Saved Views (M158) — maps a list-row projection to the flat facts object
   lib/logic/condition-tree.ts's evaluateConditionTree needs, restricted to the fields
   lib/logic/record-facts.ts's *_LIST_CANDIDATES actually offer (OppView/AccountView/etc. are
   thinner than the full DB row — no MEDDPICC fields on OppView, for instance). Key names must
   match those candidate lists' `key`s, not the row's own property names (OppView.value ->
   facts.estimatedValue, AccountView.status -> facts.lifecycleStatus).

   Deliberately its own file, not colocated with lib/data/deals.ts/leads.ts: those import Drizzle/
   postgres (lib/db/client.ts), so a "use client" table component (OpportunitiesListView.tsx etc.)
   importing a function from there pulls the whole DB module — and postgres's Node built-ins
   (net/tls/perf_hooks) — into the client bundle and fails the build. This file only imports
   *types* from those modules (erased at compile time, no runtime cost) plus
   lib/logic/record-facts.ts's own DB-free buildRecordFacts, same "no DB import" discipline
   condition-tree.ts and record-facts.ts already follow. */
import { buildRecordFacts } from "./record-facts";
import type { OppView, AccountView, ContactRowView } from "@/lib/data/deals";
import type { LeadView } from "@/lib/data/leads";

export function oppRowFacts(row: OppView): Record<string, unknown> {
  return buildRecordFacts({ stage: row.stage, estimatedValue: row.value }, row.customFields);
}

export function accountRowFacts(row: AccountView): Record<string, unknown> {
  return buildRecordFacts({ lifecycleStatus: row.status }, row.customFields);
}

export function contactRowFacts(row: ContactRowView): Record<string, unknown> {
  return buildRecordFacts({}, row.customFields);
}

/** facts.status here is the true pipeline status (statusLabel), not LeadView.status (outreach/
 *  lemlist progress — see that type's own comment on why those two differ), matching
 *  lib/logic/record-facts.ts's LEAD_LIST_CANDIDATES "status" key. */
export function leadRowFacts(row: LeadView): Record<string, unknown> {
  return buildRecordFacts({ status: row.statusLabel }, row.customFields);
}

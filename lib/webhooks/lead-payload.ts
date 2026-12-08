/* Pure mapping logic for the generic web-to-lead webhook (app/api/webhooks/lead/route.ts) —
   split out so it's testable without spinning up a request, same reasoning lib/leads/
   field-mapping.ts's own functions are already pure/framework-free. */
import { guessMapping, CRM_FIELDS, type FieldMapping } from "../leads/field-mapping";

/** Reserved key for the token's fallback source label — can't collide with a real form field
 *  name, so it's safe to always check `mapping.leadSource` first and only fall back to this. */
export const SOURCE_FALLBACK_KEY = "__webhook_source_fallback";

/** Guesses a field mapping for the payload's own keys, then ensures `leadSource` always resolves
 *  to something: the sender's own field if guessMapping found one, otherwise the token's
 *  configured `fallbackSourceLabel` injected under a reserved key. */
export function buildWebhookLeadRow(
  payload: Record<string, unknown>,
  fallbackSourceLabel: string
): { row: Record<string, unknown>; mapping: FieldMapping } {
  const row: Record<string, unknown> = { ...payload };
  const mapping = guessMapping(Object.keys(row));
  if (!mapping.leadSource) {
    row[SOURCE_FALLBACK_KEY] = fallbackSourceLabel;
    mapping.leadSource = SOURCE_FALLBACK_KEY;
  }
  return { row, mapping };
}

/** Human-readable account of what the guess did, echoed on every webhook response: which payload
 *  key landed on which CRM field (null = unmapped), and which keys were dropped entirely. Without
 *  this an admin wiring up a no-code sender can't tell a correctly-tied field from an ignored one. */
export function describeMapping(row: Record<string, unknown>, mapping: FieldMapping) {
  const claimed = new Set(Object.values(mapping));
  return {
    fields: Object.fromEntries(CRM_FIELDS.map((f) => [f.label, mapping[f.key] ?? null])),
    ignored: Object.keys(row).filter((k) => k !== SOURCE_FALLBACK_KEY && !claimed.has(k)),
  };
}

-- ============================================================================
--  GTM Engine — Neon production: split "Location" into City/State/Country + ZIP/Postal Code
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  Adds 4 new custom fields shared across Leads AND Accounts (one field def row per key, same
--  pattern as "phone" already being shared across lead+contact — see 0008). Does NOT touch or
--  delete any existing "location" (Lead, ad-hoc/lemlist-derived) or "hq" (Account, RESERVED_
--  FIELD_KEYS) data/field defs — this is additive only. Neither of those was reliably editable
--  or structured (hq has no edit UI at all today; a lead's raw lemlist "location" is a single
--  free-text string), so nothing is lost by leaving them as-is alongside the new structured
--  fields; a future session can decide whether to backfill/retire them once real data has landed
--  in the new fields.
--
--  Per the user (2026-08-03): a future "billing address at checkout" flow will eventually
--  overwrite these fields, but only at the Account stage — not built yet, not part of this
--  migration.
-- ============================================================================

INSERT INTO "custom_field_defs" ("key", "label", "field_type", "options", "validation", "required", "entity_types", "position")
SELECT * FROM (VALUES
  ('city', 'City', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['lead','account'], 23),
  ('state', 'State', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['lead','account'], 24),
  ('country', 'Country', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['lead','account'], 25),
  ('zip_postal_code', 'ZIP/Postal Code', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['lead','account'], 26)
) AS v("key", "label", "field_type", "options", "validation", "required", "entity_types", "position")
ON CONFLICT ("key") DO NOTHING;

-- review — expect 4 rows
SELECT key, label, field_type, entity_types FROM custom_field_defs WHERE key IN ('city', 'state', 'country', 'zip_postal_code');

-- ============================================================================
--  GTM Engine — Neon production: add "Product Type" custom field to Leads
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  New Demo Outcome bubble on /o/leads/[id] (M44) shows Demo Date (existing admin-created
--  custom field, key "demo_date") alongside Product Type — this seeds the field def for the
--  latter so it's assignable via the normal Edit Lead form and Admin -> Fields, same as any
--  other custom field. Options match Products' renamed "Line" field (M44) exactly, so both
--  reuse one shared vocabulary.
-- ============================================================================

INSERT INTO "custom_field_defs" ("key", "label", "field_type", "options", "validation", "required", "entity_types", "position")
SELECT * FROM (VALUES
  ('product_type', 'Product Type', 'select', '["Kit","Pro","Insights","Enterprise"]'::jsonb, NULL::jsonb, false, ARRAY['lead'], 20)
) AS v("key", "label", "field_type", "options", "validation", "required", "entity_types", "position")
ON CONFLICT ("key") DO NOTHING;

-- review — expect one row
SELECT key, label, field_type, options, entity_types FROM custom_field_defs WHERE key = 'product_type';

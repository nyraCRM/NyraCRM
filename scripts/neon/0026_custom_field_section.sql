-- ============================================================================
--  GTM Engine — Neon production: apply migration 0026 (custom field defs: section)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  Adds custom_field_defs.section — lets the Admin -> Fields console assign a custom field to a
--  specific detail-page card (e.g. Lead's "Contact details", Opportunity's "MEDDPICC") instead of
--  every custom field always landing in the generic "Additional details" catch-all. Nullable: an
--  existing field def with no section keeps rendering in "Additional details" exactly as before —
--  this migration changes nothing about how any field displays today, it only makes a new option
--  available going forward via the admin console.
-- ============================================================================

ALTER TABLE "custom_field_defs" ADD COLUMN IF NOT EXISTS "section" text;

-- review — expect the column present, nullable, no rows required to have a value yet
SELECT column_name, data_type, is_nullable FROM information_schema.columns
WHERE table_name = 'custom_field_defs' AND column_name = 'section';

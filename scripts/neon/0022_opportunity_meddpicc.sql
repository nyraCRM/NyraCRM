-- ============================================================================
--  GTM Engine — Neon production: apply migration 0022 (Opportunity MEDDPICC)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  Replaces the Opportunity detail page's "Stakeholders" card with "MEDDPICC" (Metrics ·
--  Economic Buyer · Decision Criteria · Decision Process · Paper Process · Identify Pain ·
--  Champion · Competition) — the existing stakeholder contact list stays, these are new fields
--  alongside it. Economic Buyer and Champion are real FKs to contacts (not free text, per the
--  user's explicit ask) so they resolve to a real record; the other six are plain text — the
--  custom-fields system has no "reference to another record" field type and no per-record dynamic
--  option lists (same limitation that drove the M37 demoOutcome-style dedicated-column pattern
--  this migration follows), so a generic custom field couldn't offer "this opportunity's own
--  account's contacts" as choices.
-- ============================================================================

ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "meddpicc_metrics" text;
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "meddpicc_economic_buyer_contact_id" uuid REFERENCES "contacts"("id");
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "meddpicc_decision_criteria" text;
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "meddpicc_decision_process" text;
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "meddpicc_paper_process" text;
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "meddpicc_identify_pain" text;
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "meddpicc_champion_contact_id" uuid REFERENCES "contacts"("id");
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "meddpicc_competition" text;

-- review — expect the 8 new columns
SELECT column_name, data_type FROM information_schema.columns
WHERE table_name = 'opportunities' AND column_name LIKE 'meddpicc_%'
ORDER BY column_name;

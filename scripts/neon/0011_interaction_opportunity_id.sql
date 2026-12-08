-- ============================================================================
--  GTM Engine — Neon production: apply migration 0011 (interaction opportunity id)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--  Adds interactions.opportunity_id — set only when an activity is logged from an
--  opportunity's own "Log activity" button, so that opportunity's timeline no longer
--  leaks onto a sibling opportunity sharing the same contact (M33). Every read path that
--  touches the interactions table (Lead/Account/Contact/Opportunity detail, all four)
--  selects this column via Drizzle's schema-driven query, so until this migration is
--  applied here, any of those detail pages will fail to load in production with a
--  "column opportunity_id does not exist" error.
-- ============================================================================

ALTER TABLE "interactions" ADD COLUMN IF NOT EXISTS "opportunity_id" uuid;

DO $$ BEGIN
  ALTER TABLE "interactions" ADD CONSTRAINT "interactions_opportunity_id_opportunities_id_fk"
    FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id")
    ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS "interactions_opportunity_idx" ON "interactions" USING btree ("opportunity_id");

-- Confirm:
SELECT column_name FROM information_schema.columns
WHERE table_name = 'interactions' AND column_name = 'opportunity_id';

-- ---- Drizzle bookkeeping (optional; records 0011 so a future db:migrate skips it) ----
INSERT INTO drizzle."__drizzle_migrations" (hash, created_at)
SELECT '8d7fa61fbf8ed26e5fef18400b9496543add8faeb78dc44491b7ebf205c81ecc', 1785192110388
WHERE NOT EXISTS (
  SELECT 1 FROM drizzle."__drizzle_migrations" WHERE created_at = 1785192110388
);

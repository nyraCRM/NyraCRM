-- ============================================================================
--  GTM Engine — Neon production: apply migration 0010 (dialer call sid)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--  Adds interactions.dialer_call_sid — the Twilio CallSid used as the idempotency key
--  for the new S9N Power Dialer webhook (app/api/webhooks/dialer), mirroring how
--  lemlist_activity_id already dedups the lemlist webhook.
-- ============================================================================

ALTER TABLE "interactions" ADD COLUMN IF NOT EXISTS "dialer_call_sid" text;

DO $$ BEGIN
  ALTER TABLE "interactions" ADD CONSTRAINT "interactions_dialer_call_sid_unique" UNIQUE("dialer_call_sid");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Confirm:
SELECT column_name FROM information_schema.columns
WHERE table_name = 'interactions' AND column_name = 'dialer_call_sid';

-- ---- Drizzle bookkeeping (optional; records 0010 so a future db:migrate skips it) ----
INSERT INTO drizzle."__drizzle_migrations" (hash, created_at)
SELECT '66047d3b56fa1b9944c07a064a2666414796ff69c31f12773143bfc16c94fc1f', 1785162141141
WHERE NOT EXISTS (
  SELECT 1 FROM drizzle."__drizzle_migrations" WHERE created_at = 1785162141141
);

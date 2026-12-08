-- ============================================================================
--  GTM Engine — Neon production: apply migration 0029 (interactions:
--  provider_message_id, delivery_status)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  Adds interactions.provider_message_id (outbound send idempotency/lookup key — the SID/id
--  Twilio/Telnyx hand back when this app sends a text, so a later delivery-status webhook can
--  find the row again) and interactions.delivery_status (queued/sent/delivered/undelivered/
--  failed, set by that webhook). Both nullable: every existing row stays null ("sent before this
--  existed" / "status unknown"), same posture as telnyx_message_id's own migration (0028).
-- ============================================================================

ALTER TABLE "interactions" ADD COLUMN IF NOT EXISTS "provider_message_id" text;
ALTER TABLE "interactions" ADD COLUMN IF NOT EXISTS "delivery_status" text;
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'interactions_provider_message_id_unique'
  ) THEN
    ALTER TABLE "interactions" ADD CONSTRAINT "interactions_provider_message_id_unique" UNIQUE ("provider_message_id");
  END IF;
END $$;

-- review — expect both columns present, nullable, provider_message_id with a unique constraint
SELECT column_name, data_type, is_nullable FROM information_schema.columns
WHERE table_name = 'interactions' AND column_name IN ('provider_message_id', 'delivery_status');

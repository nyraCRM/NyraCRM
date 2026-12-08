-- ============================================================================
--  GTM Engine — Neon production: apply migration 0028 (interactions: telnyx_message_id)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  Adds interactions.telnyx_message_id — inbound Telnyx SMS idempotency key, the Telnyx analogue
--  of twilio_message_sid, set by app/api/telnyx/webhook when it receives a message.received
--  event. Nullable + unique: every existing row stays null; a duplicate webhook delivery for the
--  same message_id is a no-op insert (ON CONFLICT DO NOTHING) rather than a second row.
-- ============================================================================

ALTER TABLE "interactions" ADD COLUMN IF NOT EXISTS "telnyx_message_id" text;
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'interactions_telnyx_message_id_unique'
  ) THEN
    ALTER TABLE "interactions" ADD CONSTRAINT "interactions_telnyx_message_id_unique" UNIQUE ("telnyx_message_id");
  END IF;
END $$;

-- review — expect the column present, nullable, with a unique constraint
SELECT column_name, data_type, is_nullable FROM information_schema.columns
WHERE table_name = 'interactions' AND column_name = 'telnyx_message_id';

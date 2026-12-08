-- ============================================================================
--  GTM Engine — Neon production: apply migration 0017 (interactions.twilio_message_sid)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  Part of the native Twilio dialer build (see docs/twilio-dialer.md). Dedicated unique column
--  for inbound SMS idempotency (app/api/twilio/sms) — same pattern as the existing
--  dialer_call_sid column added for the S9N dialer webhook, kept separate from the generic
--  message_id column since that one is deliberately non-unique (shared across email/LinkedIn/
--  dialer provider ids).
-- ============================================================================

ALTER TABLE "interactions" ADD COLUMN IF NOT EXISTS "twilio_message_sid" text;

DO $$ BEGIN
  ALTER TABLE "interactions" ADD CONSTRAINT "interactions_twilio_message_sid_unique" UNIQUE ("twilio_message_sid");
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- review — expect the new column
SELECT column_name, data_type FROM information_schema.columns
WHERE table_name = 'interactions' AND column_name = 'twilio_message_sid';

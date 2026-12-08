-- ============================================================================
--  GTM Engine — Neon production: apply migration 0027 (interactions: operator)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  Adds interactions.operator — which telephony backend (Twilio or Telnyx) placed a native-
--  dialer call, set by DialerDrawer's new per-call operator picker (docs/telnyx-dialer.md).
--  Nullable: every existing row and every non-call interaction stays null — this migration
--  changes nothing about how any existing row displays, it only makes the column available for
--  new calls going forward.
-- ============================================================================

ALTER TABLE "interactions" ADD COLUMN IF NOT EXISTS "operator" text;

-- review — expect the column present, nullable, no rows required to have a value yet
SELECT column_name, data_type, is_nullable FROM information_schema.columns
WHERE table_name = 'interactions' AND column_name = 'operator';

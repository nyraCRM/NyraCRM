-- ============================================================================
--  GTM Engine — Neon production: apply migration 0016 (phone_blacklist table)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  Part of the native Twilio dialer build (see docs/twilio-dialer.md) — replaces the S9N Power
--  Dialer's iframe embed with real calling built into this app. A number-level Do Not Call list,
--  checked by the /api/twilio/voice TwiML webhook before ever dialing out. Keyed by phone (not
--  lead/contact id) so a wrong number or "do not contact" outcome blocks that number for
--  everyone, not just whichever lead happened to own it when the call was logged — mirrors
--  S9N-Dialer-CompanyAcct's Sync Map "blacklist" (see its upload.js/voice.js).
-- ============================================================================

CREATE TABLE IF NOT EXISTS "phone_blacklist" (
  "phone" text PRIMARY KEY NOT NULL,
  "reason" text NOT NULL,
  "created_by" uuid,
  "blacklisted_at" timestamp DEFAULT now() NOT NULL
);

DO $$ BEGIN
  ALTER TABLE "phone_blacklist" ADD CONSTRAINT "phone_blacklist_created_by_users_id_fk"
    FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- review — expect the new table with 0 rows
SELECT count(*) AS row_count FROM phone_blacklist;

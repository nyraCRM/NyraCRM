-- ============================================================================
--  GTM Engine — Neon production: apply migration 0018 (call_transcripts table)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  Part of the native Twilio dialer build, Phase 3 slice (see docs/twilio-dialer.md) — real-time
--  call transcription (Twilio's <Start><Transcription>, no recording) accumulates here keyed by
--  CallSid, so /api/twilio/transcription (the webhook) and DialerDrawer's poll target
--  (/api/twilio/transcription/[callSid]) agree on the same row. No audio is stored anywhere in
--  this app — this table holds transcribed text only.
-- ============================================================================

CREATE TABLE IF NOT EXISTS "call_transcripts" (
  "call_sid" text PRIMARY KEY NOT NULL,
  "lead_id" uuid,
  "lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

DO $$ BEGIN
  ALTER TABLE "call_transcripts" ADD CONSTRAINT "call_transcripts_lead_id_leads_id_fk"
    FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- review — expect the new table with 0 rows
SELECT count(*) AS row_count FROM call_transcripts;

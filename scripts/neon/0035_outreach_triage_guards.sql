-- ============================================================================
--  GTM Engine — Neon production: apply migration (outreach triage + guards)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--  Mirrors drizzle/0058_outreach_triage_guards.sql.
--
--  Adds the send ceiling, first-touch pacing and auto-pause reasons used by the outreach engine
--  (docs/outreach-engine.md → "Reply triage, company pause and guards"). Additive (nullable, or
--  ramp default off): existing sequences and mailboxes behave as before until a limit is set.
--
--  Run this BEFORE deploying the commit that adds them, or the engine's queries will error.
-- ============================================================================

ALTER TABLE "mailboxes" ADD COLUMN IF NOT EXISTS "paused_reason" text;
ALTER TABLE "mailboxes" ADD COLUMN IF NOT EXISTS "ramp" boolean DEFAULT false NOT NULL;
ALTER TABLE "sequences" ADD COLUMN IF NOT EXISTS "max_sends" integer;
ALTER TABLE "sequences" ADD COLUMN IF NOT EXISTS "max_new_per_day" integer;
ALTER TABLE "sequences" ADD COLUMN IF NOT EXISTS "paused_reason" text;

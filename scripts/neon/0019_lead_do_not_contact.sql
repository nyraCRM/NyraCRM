-- ============================================================================
--  GTM Engine — Neon production: apply migration 0019 (leads.do_not_contact)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  Part of the M52 disposition-capture follow-up (see docs/handoff.md banner item -12 /
--  docs/release-notes.md's M52 entry). Set automatically when a call is logged with disposition
--  Connected + outcome "Do not contact" (lib/db/leads-write.ts's markLeadDoNotContact()), or
--  manually via the Edit Lead form's new checkbox — either path also adds the lead's phone to
--  phone_blacklist (scripts/neon/0016), which /api/twilio/voice already checks before dialing.
-- ============================================================================

ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "do_not_contact" boolean DEFAULT false NOT NULL;

-- review — expect the new column, defaulted false on every existing row
SELECT column_name, data_type, column_default FROM information_schema.columns
WHERE table_name = 'leads' AND column_name = 'do_not_contact';

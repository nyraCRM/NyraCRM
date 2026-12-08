-- ============================================================================
--  GTM Engine — Neon production: apply migration (users: notification_prefs)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  Adds users.notification_prefs — per-user notification channel overrides, keyed by type
--  ({ owner_assigned: {inApp, email}, ... }), same loose jsonb-blob convention as
--  list_column_prefs/card_layout_prefs already on this table. Nullable: every existing row stays
--  null ("no overrides — inherit the org-wide default"), so an untouched account keeps behaving
--  exactly as it does today (in-app notifications on, email off — see
--  lib/db/notification-prefs.ts's hardcoded fallback).
-- ============================================================================

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "notification_prefs" jsonb;

-- review — expect the column present and nullable
SELECT column_name, data_type, is_nullable FROM information_schema.columns
WHERE table_name = 'users' AND column_name = 'notification_prefs';

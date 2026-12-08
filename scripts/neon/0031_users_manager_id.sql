-- ============================================================================
--  GTM Engine — Neon production: apply migration (users: manager_id)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  Adds users.manager_id — the reporting hierarchy (M170), a self-FK to users.id. Nullable:
--  every existing row stays null ("top of the tree / unset"), so nothing changes for an
--  untouched account. This is NOT a permission boundary — reads stay unscoped exactly as they
--  are today; the column only drives the "My team" owner filter on the pipeline and forecast
--  views (see lib/auth/team.ts).
-- ============================================================================

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "manager_id" uuid;

DO $$ BEGIN
  ALTER TABLE "users" ADD CONSTRAINT "users_manager_id_users_id_fk"
    FOREIGN KEY ("manager_id") REFERENCES "public"."users"("id")
    ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- review — expect the column present and nullable, plus the self-FK
SELECT column_name, data_type, is_nullable FROM information_schema.columns
WHERE table_name = 'users' AND column_name = 'manager_id';

SELECT conname FROM pg_constraint WHERE conname = 'users_manager_id_users_id_fk';

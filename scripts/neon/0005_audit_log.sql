-- ============================================================================
--  GTM Engine — Neon production: apply migration 0005 (audit_logs)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--  Needed before the admin-console Audit log works (it reads this table).
--  Note: the Manager role and ownership are code/data only — NO schema change beyond this.
-- ============================================================================

-- ---- tables + indexes (idempotent) ----
CREATE TABLE IF NOT EXISTS "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"action" text NOT NULL,
	"entity_type" text,
	"entity_id" uuid,
	"summary" text,
	"meta" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL
);

DO $$ BEGIN
  ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS "audit_created_idx" ON "audit_logs" USING btree ("created_at");
CREATE INDEX IF NOT EXISTS "audit_entity_idx" ON "audit_logs" USING btree ("entity_type","entity_id");

-- Confirm:
SELECT to_regclass('public.audit_logs') AS audit_logs;

-- ---- Drizzle bookkeeping (optional; records 0005 so a future db:migrate skips it) ----
INSERT INTO drizzle."__drizzle_migrations" (hash, created_at)
SELECT '840f35f4ca1428e9cbf8550b69c0ebee7e68b2cd147ef2423f5b39beb3c9743a', 1784506385668
WHERE NOT EXISTS (
  SELECT 1 FROM drizzle."__drizzle_migrations" WHERE created_at = 1784506385668
);

-- ============================================================================
--  GTM Engine — Neon production: apply migrations 0006 + 0007 (custom fields)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--  Adds the admin-defined custom-fields system: a shared field-defs table plus a
--  `custom_fields` JSONB column on each of leads/accounts/contacts/opportunities, and
--  drops the now-unused salutation/twitter/facebook columns from leads.
-- ============================================================================

-- ---- 0006: custom_field_defs + custom_fields columns ----
CREATE TABLE IF NOT EXISTS "custom_field_defs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"field_type" text NOT NULL,
	"options" jsonb,
	"validation" jsonb,
	"required" boolean DEFAULT false NOT NULL,
	"entity_types" text[] NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "custom_field_defs_key_unique" UNIQUE("key")
);

DO $$ BEGIN
  ALTER TABLE "custom_field_defs" ADD CONSTRAINT "custom_field_defs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "custom_fields" jsonb;
ALTER TABLE "contacts" ADD COLUMN IF NOT EXISTS "custom_fields" jsonb;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "custom_fields" jsonb;
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "custom_fields" jsonb;

-- ---- 0007: drop the now-unused lead social/salutation columns ----
ALTER TABLE "leads" DROP COLUMN IF EXISTS "salutation";
ALTER TABLE "leads" DROP COLUMN IF EXISTS "twitter";
ALTER TABLE "leads" DROP COLUMN IF EXISTS "facebook";

-- Confirm:
SELECT to_regclass('public.custom_field_defs') AS custom_field_defs;

-- ---- Drizzle bookkeeping (optional; records 0006+0007 so a future db:migrate skips them) ----
INSERT INTO drizzle."__drizzle_migrations" (hash, created_at)
SELECT 'ee7e2696459eef8e5c17bc39ca2c21615c2e04df009fcad6ba6cac6d911c1ad5', 1784766547352
WHERE NOT EXISTS (
  SELECT 1 FROM drizzle."__drizzle_migrations" WHERE created_at = 1784766547352
);
INSERT INTO drizzle."__drizzle_migrations" (hash, created_at)
SELECT '1bde4fadf242ba56a234645b163201a6751eedb33006b875d8686ffb14ad0b60', 1784766556891
WHERE NOT EXISTS (
  SELECT 1 FROM drizzle."__drizzle_migrations" WHERE created_at = 1784766556891
);

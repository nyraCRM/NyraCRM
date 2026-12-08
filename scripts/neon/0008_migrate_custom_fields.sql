-- ============================================================================
--  GTM Engine — Neon production: migrate hardcoded fields into custom_field_defs
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run,
--  INCLUDING after the columns below have already been dropped (each backfill UPDATE is
--  guarded by an information_schema check, so a second paste just no-ops on that part).
--
--  1) Seeds 19 field defs for every field being un-hardcoded from Lead/Account/Contact/
--     Opportunity (see docs/handoff.md and the M13/M14 release notes for the full list).
--  2) Backfills each table's existing column values into customFields JSONB.
--  3) Drops the now-migrated columns (plus contacts.role, dropped outright — unused, no
--     backfill).
-- ============================================================================

-- ---- 1) seed field defs ----
INSERT INTO "custom_field_defs" ("key", "label", "field_type", "options", "validation", "required", "entity_types", "position")
SELECT * FROM (VALUES
  ('job_title', 'Job title', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['lead','contact'], 0),
  ('phone', 'Phone', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['lead','contact'], 1),
  ('linkedin', 'LinkedIn', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['lead','contact'], 2),
  ('mobile', 'Mobile', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['lead'], 3),
  ('last_name', 'Last name', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['lead'], 4),
  ('organisation', 'Organisation', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['lead'], 5),
  ('website', 'Website', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['lead'], 6),
  ('industry', 'Industry', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['lead'], 7),
  ('territory', 'Territory', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['lead'], 8),
  ('no_of_employees', 'No. of employees', 'select', '["1-10","11-50","51-200","201-500","501-1000","1000+"]'::jsonb, NULL::jsonb, false, ARRAY['lead'], 9),
  ('annual_revenue', 'Annual revenue (£)', 'number', NULL::jsonb, NULL::jsonb, false, ARRAY['lead'], 10),
  ('sector', 'Sector', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['account'], 11),
  ('hq', 'HQ', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['account'], 12),
  ('employees', 'Employees', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['account'], 13),
  ('fit_score', 'Fit score', 'number', NULL::jsonb, '{"min":1,"max":10}'::jsonb, false, ARRAY['account'], 14),
  ('expected_value', 'Expected value', 'number', NULL::jsonb, NULL::jsonb, false, ARRAY['opportunity'], 15),
  ('probability', 'Probability (%)', 'number', NULL::jsonb, '{"min":0,"max":100}'::jsonb, false, ARRAY['opportunity'], 16),
  ('currency', 'Currency', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['opportunity'], 17),
  ('expected_close_date', 'Expected close date', 'date', NULL::jsonb, NULL::jsonb, false, ARRAY['opportunity'], 18),
  ('closed_date', 'Closed date', 'date', NULL::jsonb, NULL::jsonb, false, ARRAY['opportunity'], 19)
) AS v("key", "label", "field_type", "options", "validation", "required", "entity_types", "position")
ON CONFLICT ("key") DO NOTHING;

-- ---- 2) backfill (guarded — no-ops once the source columns are gone) ----
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'leads' AND column_name = 'organization') THEN
    UPDATE "leads" SET "custom_fields" = COALESCE("custom_fields", '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
      'job_title', "job_title", 'phone', "phone", 'linkedin', "linkedin", 'mobile', "mobile_no",
      'last_name', "last_name", 'organisation', "organization", 'website', "website",
      'industry', "industry", 'territory', "territory", 'no_of_employees', "no_of_employees",
      'annual_revenue', "annual_revenue"
    ));
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'accounts' AND column_name = 'sector') THEN
    UPDATE "accounts" SET "custom_fields" = COALESCE("custom_fields", '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
      'sector', "sector", 'hq', "hq", 'employees', "employees", 'fit_score', "fit_score"
    ));
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'contacts' AND column_name = 'job_title') THEN
    UPDATE "contacts" SET "custom_fields" = COALESCE("custom_fields", '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
      'job_title', "job_title", 'phone', "phone", 'linkedin', "linkedin"
    ));
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'opportunities' AND column_name = 'expected_value') THEN
    UPDATE "opportunities" SET "custom_fields" = COALESCE("custom_fields", '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
      'expected_value', "expected_value", 'probability', "probability", 'currency', "currency",
      'expected_close_date', "expected_close_date", 'closed_date', "closed_date"
    ));
  END IF;
END $$;

-- ---- 3) drop the now-migrated columns ----
ALTER TABLE "accounts" DROP COLUMN IF EXISTS "sector";
ALTER TABLE "accounts" DROP COLUMN IF EXISTS "hq";
ALTER TABLE "accounts" DROP COLUMN IF EXISTS "employees";
ALTER TABLE "accounts" DROP COLUMN IF EXISTS "fit_score";
ALTER TABLE "contacts" DROP COLUMN IF EXISTS "job_title";
ALTER TABLE "contacts" DROP COLUMN IF EXISTS "role";
ALTER TABLE "contacts" DROP COLUMN IF EXISTS "phone";
ALTER TABLE "contacts" DROP COLUMN IF EXISTS "linkedin";
ALTER TABLE "leads" DROP COLUMN IF EXISTS "last_name";
ALTER TABLE "leads" DROP COLUMN IF EXISTS "mobile_no";
ALTER TABLE "leads" DROP COLUMN IF EXISTS "phone";
ALTER TABLE "leads" DROP COLUMN IF EXISTS "organization";
ALTER TABLE "leads" DROP COLUMN IF EXISTS "website";
ALTER TABLE "leads" DROP COLUMN IF EXISTS "job_title";
ALTER TABLE "leads" DROP COLUMN IF EXISTS "industry";
ALTER TABLE "leads" DROP COLUMN IF EXISTS "territory";
ALTER TABLE "leads" DROP COLUMN IF EXISTS "no_of_employees";
ALTER TABLE "leads" DROP COLUMN IF EXISTS "annual_revenue";
ALTER TABLE "leads" DROP COLUMN IF EXISTS "linkedin";
ALTER TABLE "opportunities" DROP COLUMN IF EXISTS "expected_value";
ALTER TABLE "opportunities" DROP COLUMN IF EXISTS "probability";
ALTER TABLE "opportunities" DROP COLUMN IF EXISTS "currency";
ALTER TABLE "opportunities" DROP COLUMN IF EXISTS "expected_close_date";
ALTER TABLE "opportunities" DROP COLUMN IF EXISTS "closed_date";

-- Confirm:
SELECT key, label, entity_types FROM custom_field_defs ORDER BY position;

-- ---- Drizzle bookkeeping (optional; records 0008+0009 so a future db:migrate skips them) ----
INSERT INTO drizzle."__drizzle_migrations" (hash, created_at)
SELECT '5034000c596cb2347f28a4a7cc479859cead2189a3a01178763b5dd7fa083e3b', 1784768696401
WHERE NOT EXISTS (
  SELECT 1 FROM drizzle."__drizzle_migrations" WHERE created_at = 1784768696401
);
INSERT INTO drizzle."__drizzle_migrations" (hash, created_at)
SELECT '4e7d357f75bad5a3bbbbfb03d4347fe68e4a7469e35ead5b86095fb49cc7889d', 1784769837000
WHERE NOT EXISTS (
  SELECT 1 FROM drizzle."__drizzle_migrations" WHERE created_at = 1784769837000
);

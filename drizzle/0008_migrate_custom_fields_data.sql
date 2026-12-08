-- Seed field defs for every field about to be migrated off its typed column, then copy each
-- row's current value into customFields JSONB before 0009 drops the columns. Pure DML — no
-- schema change here (the old columns must still exist for the backfill UPDATEs to read them).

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
--> statement-breakpoint

-- Backfill: copy each row's current typed-column values into customFields JSONB.
-- jsonb_strip_nulls drops keys whose source column is NULL, matching parseCustomFields'
-- convention of only setting keys that actually have a value.

UPDATE "leads" SET "custom_fields" = COALESCE("custom_fields", '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
  'job_title', "job_title",
  'phone', "phone",
  'linkedin', "linkedin",
  'mobile', "mobile_no",
  'last_name', "last_name",
  'organisation', "organization",
  'website', "website",
  'industry', "industry",
  'territory', "territory",
  'no_of_employees', "no_of_employees",
  'annual_revenue', "annual_revenue"
));
--> statement-breakpoint

UPDATE "accounts" SET "custom_fields" = COALESCE("custom_fields", '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
  'sector', "sector",
  'hq', "hq",
  'employees', "employees",
  'fit_score', "fit_score"
));
--> statement-breakpoint

UPDATE "contacts" SET "custom_fields" = COALESCE("custom_fields", '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
  'job_title', "job_title",
  'phone', "phone",
  'linkedin', "linkedin"
));
--> statement-breakpoint

UPDATE "opportunities" SET "custom_fields" = COALESCE("custom_fields", '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
  'expected_value', "expected_value",
  'probability', "probability",
  'currency', "currency",
  'expected_close_date', "expected_close_date",
  'closed_date', "closed_date"
));

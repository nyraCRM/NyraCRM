-- M127: card placement is now driven by custom_field_defs.section instead of the app hardcoding
-- literal field keys per card (see lib/db/custom-fields.ts's SECTIONS_BY_ENTITY). This backfills
-- the section on the fields that were already hardcoded-relocated before M127, purely so existing
-- installs see no change in behavior — a field def whose section was never set otherwise falls
-- back to the generic "Additional details" card, which is the wrong place for these four.
-- No DDL: `section` already exists (migration 0026); this is a data-only UPDATE.
UPDATE "custom_field_defs" SET "section" = 'lead.contact_details'
  WHERE "key" IN ('last_name', 'job_title') AND 'lead' = ANY("entity_types") AND "section" IS NULL;
--> statement-breakpoint
UPDATE "custom_field_defs" SET "section" = 'lead.progression'
  WHERE "key" IN ('demo_date', 'product_type') AND 'lead' = ANY("entity_types") AND "section" IS NULL;

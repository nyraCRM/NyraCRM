-- M159 — cuts opportunity_stages over to the new admin-editable systemRole architecture and the
-- new stage sequence (Demo Done -> Qualified -> Technical Validation -> Proposal -> Negotiation ->
-- Pending Payment -> Closed Won/Closed Lost). Pure DML, idempotent (safe to run twice): every
-- statement below is guarded so a second run is a no-op. Existing opportunities' stageId FKs are
-- never touched — every existing row is renamed/tagged in place, none are replaced.

-- Make room for Technical Validation between Qualified and Proposal — shift everything from
-- Proposal onward down one position, but only the first time (i.e. only while Technical
-- Validation doesn't exist yet).
UPDATE "opportunity_stages" SET "position" = "position" + 1
WHERE "label" IN ('Proposal', 'Negotiation', 'Pending Payment', 'Closed Won', 'Closed Lost')
  AND NOT EXISTS (SELECT 1 FROM "opportunity_stages" WHERE "label" = 'Technical Validation');
--> statement-breakpoint

INSERT INTO "opportunity_stages" ("label", "color", "position", "system_role", "probability")
SELECT 'Technical Validation', '#EC4899', 2, 'technical_validation', 45
WHERE NOT EXISTS (SELECT 1 FROM "opportunity_stages" WHERE "label" = 'Technical Validation')
  -- Only for a pre-M159 DB that already has the old stage sequence. A brand-new/empty
  -- opportunity_stages table (e.g. the self-test's fresh PGlite instance) gets the full
  -- canonical list from seedReference() right after this migration runs — inserting here too
  -- would collide with that insert.
  AND EXISTS (SELECT 1 FROM "opportunity_stages" WHERE "label" = 'Qualified');
--> statement-breakpoint

-- "Demo Booked" -> "Demo Done" — only the original, not-yet-tagged row (a workspace that already
-- ran this migration, or was freshly seeded with the new label, is left untouched).
UPDATE "opportunity_stages" SET "label" = 'Demo Done'
WHERE "label" = 'Demo Booked' AND "system_role" IS NULL;
--> statement-breakpoint

-- Tag every stage with its systemRole + a default forecast weight, matched by label — matches
-- lib/db/opportunity-stages.ts's ROLE_DEFAULTS exactly. COALESCE keeps any probability an admin
-- may have already set by hand before this ran.
UPDATE "opportunity_stages" SET "system_role" = 'demo_done', "probability" = COALESCE("probability", 10) WHERE "label" = 'Demo Done';
--> statement-breakpoint
UPDATE "opportunity_stages" SET "system_role" = 'qualified', "probability" = COALESCE("probability", 30) WHERE "label" = 'Qualified';
--> statement-breakpoint
UPDATE "opportunity_stages" SET "system_role" = 'technical_validation', "probability" = COALESCE("probability", 45) WHERE "label" = 'Technical Validation';
--> statement-breakpoint
UPDATE "opportunity_stages" SET "system_role" = 'proposal', "probability" = COALESCE("probability", 60) WHERE "label" = 'Proposal';
--> statement-breakpoint
UPDATE "opportunity_stages" SET "system_role" = 'negotiation', "probability" = COALESCE("probability", 75) WHERE "label" = 'Negotiation';
--> statement-breakpoint
UPDATE "opportunity_stages" SET "system_role" = 'pending_payment', "probability" = COALESCE("probability", 90) WHERE "label" = 'Pending Payment';
--> statement-breakpoint
UPDATE "opportunity_stages" SET "system_role" = 'closed_won', "probability" = COALESCE("probability", 100) WHERE "label" = 'Closed Won';
--> statement-breakpoint
UPDATE "opportunity_stages" SET "system_role" = 'closed_lost', "probability" = COALESCE("probability", 0) WHERE "label" = 'Closed Lost';

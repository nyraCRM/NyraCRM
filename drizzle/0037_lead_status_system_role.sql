ALTER TABLE "lead_statuses" ADD COLUMN "system_role" text;--> statement-breakpoint
CREATE UNIQUE INDEX "lead_statuses_system_role_idx" ON "lead_statuses" USING btree ("system_role") WHERE "lead_statuses"."system_role" IS NOT NULL;--> statement-breakpoint
-- Tag whichever existing status rows currently hold these default English labels with their
-- system role, so already-seeded installs keep working the moment this migration runs — without
-- this, lib/db/lead-statuses.ts's getOrCreateStatusByRole() would find no role-holder and create a
-- second, duplicate "Open"/"Working"/etc. row the next time automation runs.
UPDATE "lead_statuses" SET "system_role" = 'open' WHERE "label" = 'Open' AND "system_role" IS NULL;--> statement-breakpoint
UPDATE "lead_statuses" SET "system_role" = 'working' WHERE "label" = 'Working' AND "system_role" IS NULL;--> statement-breakpoint
UPDATE "lead_statuses" SET "system_role" = 'demo_booked' WHERE "label" = 'Demo Booked' AND "system_role" IS NULL;--> statement-breakpoint
UPDATE "lead_statuses" SET "system_role" = 'pending_qualification' WHERE "label" = 'Pending Qualification' AND "system_role" IS NULL;--> statement-breakpoint
UPDATE "lead_statuses" SET "system_role" = 'disqualified' WHERE "label" = 'Disqualified' AND "system_role" IS NULL;
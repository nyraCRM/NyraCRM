CREATE TABLE "disqualify_reasons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category" text NOT NULL,
	"reason" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"system_key" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "disqualify_reasons" ADD CONSTRAINT "disqualify_reasons_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "disqualify_reasons_system_key_idx" ON "disqualify_reasons" USING btree ("system_key") WHERE "disqualify_reasons"."system_key" IS NOT NULL;
--> statement-breakpoint
-- M146 data seed — today's hardcoded DISQUALIFY_REASONS taxonomy (lib/leads/demo-outcome.ts,
-- pre-M146), inserted as real rows so this migration is behavior-neutral: every category/reason
-- an admin could pick before this migration is still pickable immediately after it, just from a
-- DB-backed, editable table instead of a fixed array. "Chose Competitor" and "End of Cadence" get
-- a system_key since real code looks them up by identity, not by their display text (see
-- lib/db/disqualify-reasons.ts's own header).
INSERT INTO "disqualify_reasons" ("category", "reason", "position", "system_key") VALUES
  ('BANT & Fit Failures', 'No Budget / Price Mismatch', 0, NULL),
  ('BANT & Fit Failures', 'Wrong ICP / Firmographics', 1, NULL),
  ('BANT & Fit Failures', 'No Authority / Single-threaded', 2, NULL),
  ('BANT & Fit Failures', 'No Need / Poor Solution Fit', 3, NULL),
  ('BANT & Fit Failures', 'Bad Timeline / Timing', 4, NULL),
  ('Competitor & Internal Strategy', 'Chose Competitor', 5, 'competitor'),
  ('Competitor & Internal Strategy', 'Built In-House / Went Internal', 6, NULL),
  ('Competitor & Internal Strategy', 'Status Quo / No Action', 7, NULL),
  ('Lead Quality & Contact Issues', 'Unresponsive / Ghosted', 8, NULL),
  ('Lead Quality & Contact Issues', 'Bad / Fake Contact Info', 9, NULL),
  ('Lead Quality & Contact Issues', 'Job Seeker / Student / Researcher', 10, NULL),
  ('Lead Quality & Contact Issues', 'Existing Customer / Partner', 11, NULL),
  ('Lead Quality & Contact Issues', 'Out of Region / Geography', 12, NULL),
  ('Lead Quality & Contact Issues', 'Do Not Contact', 13, NULL),
  ('Cadence Status', 'End of Cadence', 14, 'archived_cadence');
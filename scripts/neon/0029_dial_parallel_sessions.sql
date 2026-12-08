-- Telnyx parallel dial sessions (N simultaneous PSTN legs). See lib/db/schema.ts
-- dial_parallel_sessions. Run in the Neon SQL editor before using Parallel dialing in prod.
CREATE TABLE IF NOT EXISTS "dial_parallel_sessions" (
	"parent_id" text PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL REFERENCES "users"("id"),
	"conference_id" text NOT NULL,
	"winner_leg_id" text,
	"winner_lead_id" uuid REFERENCES "leads"("id"),
	"legs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

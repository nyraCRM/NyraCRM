CREATE TABLE IF NOT EXISTS "dial_parallel_sessions" (
	"parent_id" text PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"conference_id" text NOT NULL,
	"winner_leg_id" text,
	"winner_lead_id" uuid,
	"legs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dial_parallel_sessions" ADD CONSTRAINT "dial_parallel_sessions_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dial_parallel_sessions" ADD CONSTRAINT "dial_parallel_sessions_winner_lead_id_leads_id_fk" FOREIGN KEY ("winner_lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;

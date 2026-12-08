CREATE TABLE IF NOT EXISTS "approval_processes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"entity_type" text DEFAULT 'opportunity' NOT NULL,
	"to_stage_role" text,
	"conditions" jsonb,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "approval_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"process_id" uuid,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"target_stage_id" uuid,
	"submitted_by" uuid,
	"submitted_at" timestamp DEFAULT now() NOT NULL,
	"note" text,
	"decided_by" uuid,
	"decided_at" timestamp,
	"decision_note" text
);
--> statement-breakpoint
ALTER TABLE "approval_processes" ADD CONSTRAINT "approval_processes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_process_id_approval_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."approval_processes"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_target_stage_id_opportunity_stages_id_fk" FOREIGN KEY ("target_stage_id") REFERENCES "public"."opportunity_stages"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "approval_requests_one_pending_idx" ON "approval_requests" USING btree ("entity_type","entity_id") WHERE "approval_requests"."status" = 'pending';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approval_requests_entity_idx" ON "approval_requests" USING btree ("entity_type","entity_id");

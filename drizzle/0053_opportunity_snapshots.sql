CREATE TABLE IF NOT EXISTS "opportunity_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"snapshot_date" date NOT NULL,
	"stage_id" uuid,
	"stage_role" text,
	"probability" integer,
	"value" integer DEFAULT 0 NOT NULL,
	"expected_close_date" date,
	"owner_id" uuid,
	"captured_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "opportunity_snapshots" ADD CONSTRAINT "opportunity_snapshots_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "opportunity_snapshots" ADD CONSTRAINT "opportunity_snapshots_stage_id_opportunity_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."opportunity_stages"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "opportunity_snapshots" ADD CONSTRAINT "opportunity_snapshots_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "opportunity_snapshots_opp_date_idx" ON "opportunity_snapshots" USING btree ("opportunity_id","snapshot_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "opportunity_snapshots_date_idx" ON "opportunity_snapshots" USING btree ("snapshot_date");

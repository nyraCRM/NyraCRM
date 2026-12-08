CREATE TABLE "workflow_rule_firings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"last_activity_at" timestamp NOT NULL,
	"fired_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workflow_rules" ALTER COLUMN "to_status" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_rule_firings" ADD CONSTRAINT "workflow_rule_firings_rule_id_workflow_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."workflow_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_rule_firings_rule_entity_idx" ON "workflow_rule_firings" USING btree ("rule_id","entity_id");
ALTER TABLE "custom_field_defs" ADD COLUMN "min_role" text;--> statement-breakpoint
ALTER TABLE "workflow_rules" ADD COLUMN "trigger_type" text DEFAULT 'status_reached' NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_rules" ADD COLUMN "trigger_config" jsonb;--> statement-breakpoint
ALTER TABLE "workflow_rules" ADD COLUMN "conditions" jsonb;--> statement-breakpoint
ALTER TABLE "workflow_rules" ADD COLUMN "action_type" text DEFAULT 'notify_owner' NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_rules" ADD COLUMN "action_config" jsonb;
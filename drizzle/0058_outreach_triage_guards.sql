ALTER TABLE "mailboxes" ADD COLUMN "paused_reason" text;--> statement-breakpoint
ALTER TABLE "mailboxes" ADD COLUMN "ramp" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sequences" ADD COLUMN "max_sends" integer;--> statement-breakpoint
ALTER TABLE "sequences" ADD COLUMN "max_new_per_day" integer;--> statement-breakpoint
ALTER TABLE "sequences" ADD COLUMN "paused_reason" text;
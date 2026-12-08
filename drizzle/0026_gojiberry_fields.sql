ALTER TABLE "interactions" ADD COLUMN "gojiberry_event_id" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "gojiberry_lead_id" text;--> statement-breakpoint
ALTER TABLE "interactions" ADD CONSTRAINT "interactions_gojiberry_event_id_unique" UNIQUE("gojiberry_event_id");
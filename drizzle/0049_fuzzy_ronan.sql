ALTER TABLE "interactions" ADD COLUMN "provider_message_id" text;--> statement-breakpoint
ALTER TABLE "interactions" ADD COLUMN "delivery_status" text;--> statement-breakpoint
ALTER TABLE "interactions" ADD CONSTRAINT "interactions_provider_message_id_unique" UNIQUE("provider_message_id");
ALTER TABLE "interactions" ADD COLUMN "telnyx_message_id" text;--> statement-breakpoint
ALTER TABLE "interactions" ADD CONSTRAINT "interactions_telnyx_message_id_unique" UNIQUE("telnyx_message_id");
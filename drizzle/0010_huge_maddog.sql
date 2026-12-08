ALTER TABLE "interactions" ADD COLUMN "dialer_call_sid" text;--> statement-breakpoint
ALTER TABLE "interactions" ADD CONSTRAINT "interactions_dialer_call_sid_unique" UNIQUE("dialer_call_sid");
ALTER TABLE "opportunities" ADD COLUMN "meddpicc_metrics" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "meddpicc_economic_buyer_contact_id" uuid;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "meddpicc_decision_criteria" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "meddpicc_decision_process" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "meddpicc_paper_process" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "meddpicc_identify_pain" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "meddpicc_champion_contact_id" uuid;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "meddpicc_competition" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_meddpicc_economic_buyer_contact_id_contacts_id_fk" FOREIGN KEY ("meddpicc_economic_buyer_contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_meddpicc_champion_contact_id_contacts_id_fk" FOREIGN KEY ("meddpicc_champion_contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;
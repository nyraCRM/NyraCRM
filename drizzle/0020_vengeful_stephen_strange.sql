CREATE TABLE "dial_auto_outcomes" (
	"call_sid" text PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

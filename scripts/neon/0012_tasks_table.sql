-- ============================================================================
--  GTM Engine — Neon production: apply migration 0012 (tasks table)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--  Adds a real `tasks` table — Outreach/Deals Tasks were previously hardcoded demo data
--  with no persistence. Backs manual follow-ups plus auto-created tasks off a hot
--  lemlist reply/interested/positive-call signal (lib/lemlist/ingest.ts).
-- ============================================================================

CREATE TABLE IF NOT EXISTS "tasks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "title" text NOT NULL,
  "lead_id" uuid,
  "contact_id" uuid,
  "opportunity_id" uuid,
  "due_at" timestamp,
  "done" boolean DEFAULT false NOT NULL,
  "source" text DEFAULT 'manual' NOT NULL,
  "owner_id" uuid,
  "created_by" uuid,
  "created_at" timestamp DEFAULT now() NOT NULL
);

DO $$ BEGIN
  ALTER TABLE "tasks" ADD CONSTRAINT "tasks_lead_id_leads_id_fk"
    FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "tasks" ADD CONSTRAINT "tasks_contact_id_contacts_id_fk"
    FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "tasks" ADD CONSTRAINT "tasks_opportunity_id_opportunities_id_fk"
    FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "tasks" ADD CONSTRAINT "tasks_owner_id_users_id_fk"
    FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "tasks" ADD CONSTRAINT "tasks_created_by_users_id_fk"
    FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS "tasks_owner_idx" ON "tasks" USING btree ("owner_id");
CREATE INDEX IF NOT EXISTS "tasks_lead_idx" ON "tasks" USING btree ("lead_id");

-- Confirm:
SELECT column_name FROM information_schema.columns WHERE table_name = 'tasks';

-- ---- Drizzle bookkeeping (optional; records 0012 so a future db:migrate skips it) ----
INSERT INTO drizzle."__drizzle_migrations" (hash, created_at)
SELECT '598c5386b01738716753bf4c917716626789611392ee34fe7c1094e1ac7e72eb', 1785252147145
WHERE NOT EXISTS (
  SELECT 1 FROM drizzle."__drizzle_migrations" WHERE created_at = 1785252147145
);

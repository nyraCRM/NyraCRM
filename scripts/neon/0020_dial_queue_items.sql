-- ============================================================================
--  GTM Engine — Neon production: apply migration 0020 (dial_queue_items table)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  Native power-dial queue (Phase 2, see docs/twilio-dialer.md) — one active queue per rep is
--  that rep's own `pending` rows ordered by `position`. Building a new queue (from a lemlist
--  campaign selection) replaces the caller's existing `pending` rows; no separate `dial_queues`
--  header table, matching how S9N's own dialer worked (one working queue per agent).
-- ============================================================================

CREATE TABLE IF NOT EXISTS "dial_queue_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "lead_id" uuid NOT NULL,
  "owner_id" uuid NOT NULL,
  "position" integer NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);

DO $$ BEGIN
  ALTER TABLE "dial_queue_items" ADD CONSTRAINT "dial_queue_items_lead_id_leads_id_fk"
    FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "dial_queue_items" ADD CONSTRAINT "dial_queue_items_owner_id_users_id_fk"
    FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

CREATE INDEX IF NOT EXISTS "dial_queue_items_owner_status_position_idx"
  ON "dial_queue_items" USING btree ("owner_id","status","position");

-- review — expect the new table with 0 rows
SELECT count(*) AS row_count FROM dial_queue_items;

-- ============================================================================
--  GTM Engine — Neon production: apply migration (opportunity_snapshots)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  Adds opportunity_snapshots (M171) — one row per opportunity per day, written by
--  /api/cron/opportunity-snapshot. Purely additive: no existing table or column is touched, and
--  nothing reads this table until it has at least two days of history, so applying it mid-week
--  changes nothing visible until the cron has run twice.
--
--  stage_role and probability are COPIES of the stage's values at capture time, not joins —
--  both are admin-editable, and re-deriving old weighted pipeline from today's probabilities
--  would silently rewrite history. See lib/db/schema.ts's own comment on the table.
--
--  Optional backfill: seeding today from current state is at the bottom, commented out. It gives
--  the waterfall a starting point a day earlier, but every row is stamped with TODAY's values —
--  it is not real history, so only run it if a same-day baseline is worth more than an honest
--  empty chart for 24 hours.
-- ============================================================================

CREATE TABLE IF NOT EXISTS "opportunity_snapshots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "opportunity_id" uuid NOT NULL,
  "snapshot_date" date NOT NULL,
  "stage_id" uuid,
  "stage_role" text,
  "probability" integer,
  "value" integer DEFAULT 0 NOT NULL,
  "expected_close_date" date,
  "owner_id" uuid,
  "captured_at" timestamp DEFAULT now() NOT NULL
);

DO $$ BEGIN
  ALTER TABLE "opportunity_snapshots" ADD CONSTRAINT "opportunity_snapshots_opportunity_id_opportunities_id_fk"
    FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "opportunity_snapshots" ADD CONSTRAINT "opportunity_snapshots_stage_id_opportunity_stages_id_fk"
    FOREIGN KEY ("stage_id") REFERENCES "public"."opportunity_stages"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "opportunity_snapshots" ADD CONSTRAINT "opportunity_snapshots_owner_id_users_id_fk"
    FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "opportunity_snapshots_opp_date_idx"
  ON "opportunity_snapshots" USING btree ("opportunity_id","snapshot_date");

CREATE INDEX IF NOT EXISTS "opportunity_snapshots_date_idx"
  ON "opportunity_snapshots" USING btree ("snapshot_date");

-- review — expect the table, both indexes and three FKs
SELECT column_name, data_type, is_nullable FROM information_schema.columns
WHERE table_name = 'opportunity_snapshots' ORDER BY ordinal_position;

SELECT indexname FROM pg_indexes WHERE tablename = 'opportunity_snapshots';

-- ---------------------------------------------------------------------------
-- OPTIONAL same-day baseline. Uncomment only if you want the waterfall to have
-- something to compare against before tomorrow's cron run. These rows describe
-- TODAY, not any earlier day — they are a starting line, not history.
-- ---------------------------------------------------------------------------
-- INSERT INTO "opportunity_snapshots"
--   (opportunity_id, snapshot_date, stage_id, stage_role, probability, value, expected_close_date, owner_id)
-- SELECT o.id, CURRENT_DATE, o.stage_id, s.system_role, s.probability,
--        COALESCE(o.value, o.estimated_value, 0), o.expected_close_date, a.owner_id
-- FROM opportunities o
-- LEFT JOIN accounts a ON a.id = o.account_id
-- LEFT JOIN opportunity_stages s ON s.id = o.stage_id
-- WHERE o.deleted_at IS NULL
-- ON CONFLICT (opportunity_id, snapshot_date) DO NOTHING;

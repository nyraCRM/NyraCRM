-- ============================================================================
--  GTM Engine — Neon production: apply migration (approval processes)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  Adds approval_processes + approval_requests (M172). Purely additive, and INERT until an admin
--  creates a process in Admin → Approvals: with no rows in approval_processes, findMatchingProcess
--  returns null and opportunity stage changes behave exactly as they did before, including the
--  M168 "only a Manager or Admin can mark a deal Closed Won" rule, which is kept as the fallback.
--
--  What changes once a process exists: a rep moving a deal into the gated stage raises a REQUEST
--  instead of being refused outright. The deal is locked to its current stage until any Manager
--  or Admin approves or rejects it, and the decision (with its reason) stays on the record.
--
--  The partial unique index is what enforces "at most one open request per record" — a
--  double-submit from two tabs can't produce two pending rows. Settled rows are exempt, so
--  history accumulates.
-- ============================================================================

CREATE TABLE IF NOT EXISTS "approval_processes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "entity_type" text DEFAULT 'opportunity' NOT NULL,
  "to_stage_role" text,
  "conditions" jsonb,
  "enabled" boolean DEFAULT true NOT NULL,
  "created_by" uuid,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "approval_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "process_id" uuid,
  "entity_type" text NOT NULL,
  "entity_id" uuid NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "target_stage_id" uuid,
  "submitted_by" uuid,
  "submitted_at" timestamp DEFAULT now() NOT NULL,
  "note" text,
  "decided_by" uuid,
  "decided_at" timestamp,
  "decision_note" text
);

DO $$ BEGIN
  ALTER TABLE "approval_processes" ADD CONSTRAINT "approval_processes_created_by_users_id_fk"
    FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_process_id_approval_processes_id_fk"
    FOREIGN KEY ("process_id") REFERENCES "public"."approval_processes"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_target_stage_id_opportunity_stages_id_fk"
    FOREIGN KEY ("target_stage_id") REFERENCES "public"."opportunity_stages"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_submitted_by_users_id_fk"
    FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_decided_by_users_id_fk"
    FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- At most one PENDING request per record; decided/rejected/recalled rows are exempt so the
-- history keeps accumulating. Column references in an index predicate are unqualified.
CREATE UNIQUE INDEX IF NOT EXISTS "approval_requests_one_pending_idx"
  ON "approval_requests" USING btree ("entity_type","entity_id")
  WHERE "status" = 'pending';

CREATE INDEX IF NOT EXISTS "approval_requests_entity_idx"
  ON "approval_requests" USING btree ("entity_type","entity_id");

-- review — expect both tables, five FKs and two indexes on approval_requests
SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns
WHERE table_name IN ('approval_processes','approval_requests')
ORDER BY table_name, ordinal_position;

SELECT indexname FROM pg_indexes WHERE tablename = 'approval_requests';

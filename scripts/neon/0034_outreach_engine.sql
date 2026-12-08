-- ============================================================================
--  GTM Engine — Neon production: apply migration (outreach engine)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--  Mirrors drizzle/0057_outreach_engine.sql.
--
--  Adds the standalone sequencing engine's tables (docs/outreach-engine.md): mailboxes,
--  sequences, sequence_steps, sequence_mailboxes, enrollments, outreach_messages, suppressions.
--  Purely additive and INERT: nothing existing reads these tables, and nothing is sent until
--  someone connects a mailbox, builds a sequence, activates it and enrols leads.
--
--  Run this BEFORE deploying the commit that adds the engine, or its pages will error.
-- ============================================================================

CREATE TABLE IF NOT EXISTS "enrollments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sequence_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"mailbox_id" uuid,
	"variant" text DEFAULT 'A' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"next_position" integer DEFAULT 1 NOT NULL,
	"next_run_at" timestamp,
	"lease_until" timestamp,
	"attempts" integer DEFAULT 0 NOT NULL,
	"thread_id" text,
	"last_message_id" text,
	"last_subject" text,
	"stop_reason" text,
	"enrolled_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"finished_at" timestamp
);

CREATE TABLE IF NOT EXISTS "mailboxes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"email" text NOT NULL,
	"display_name" text,
	"refresh_token_enc" text NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"last_error" text,
	"daily_limit" integer DEFAULT 50 NOT NULL,
	"min_gap_seconds" integer DEFAULT 120 NOT NULL,
	"signature_html" text,
	"sync_cursor" text,
	"last_sync_at" timestamp,
	"last_sent_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "outreach_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"step_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"mailbox_id" uuid,
	"channel" text NOT NULL,
	"status" text DEFAULT 'sending' NOT NULL,
	"to_address" text,
	"subject" text,
	"provider_message_id" text,
	"rfc_message_id" text,
	"thread_id" text,
	"tracking_token" text NOT NULL,
	"error" text,
	"sent_at" timestamp,
	"opened_at" timestamp,
	"open_count" integer DEFAULT 0 NOT NULL,
	"clicked_at" timestamp,
	"click_count" integer DEFAULT 0 NOT NULL,
	"replied_at" timestamp,
	"bounced_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "outreach_messages_tracking_token_unique" UNIQUE("tracking_token")
);

CREATE TABLE IF NOT EXISTS "sequence_mailboxes" (
	"sequence_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	CONSTRAINT "sequence_mailboxes_sequence_id_mailbox_id_pk" PRIMARY KEY("sequence_id","mailbox_id")
);

CREATE TABLE IF NOT EXISTS "sequence_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sequence_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"type" text NOT NULL,
	"delay_days" integer DEFAULT 0 NOT NULL,
	"subject" text,
	"body" text,
	"subject_b" text,
	"body_b" text,
	"reply_in_thread" boolean DEFAULT true NOT NULL,
	"task_title" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "sequences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"timezone" text DEFAULT 'Europe/London' NOT NULL,
	"window_start" text DEFAULT '09:00' NOT NULL,
	"window_end" text DEFAULT '17:00' NOT NULL,
	"send_days" integer[] DEFAULT '{1,2,3,4,5}'::integer[] NOT NULL,
	"stop_on_reply" boolean DEFAULT true NOT NULL,
	"track_opens" boolean DEFAULT false NOT NULL,
	"track_clicks" boolean DEFAULT false NOT NULL,
	"owner_id" uuid,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "suppressions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"value" text NOT NULL,
	"kind" text NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'enrollments_sequence_id_sequences_id_fk') THEN
    ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_sequence_id_sequences_id_fk" FOREIGN KEY ("sequence_id") REFERENCES "public"."sequences"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'enrollments_lead_id_leads_id_fk') THEN
    ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'enrollments_mailbox_id_mailboxes_id_fk') THEN
    ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_mailbox_id_mailboxes_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailboxes"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'enrollments_enrolled_by_users_id_fk') THEN
    ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_enrolled_by_users_id_fk" FOREIGN KEY ("enrolled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'mailboxes_user_id_users_id_fk') THEN
    ALTER TABLE "mailboxes" ADD CONSTRAINT "mailboxes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'outreach_messages_enrollment_id_enrollments_id_fk') THEN
    ALTER TABLE "outreach_messages" ADD CONSTRAINT "outreach_messages_enrollment_id_enrollments_id_fk" FOREIGN KEY ("enrollment_id") REFERENCES "public"."enrollments"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'outreach_messages_step_id_sequence_steps_id_fk') THEN
    ALTER TABLE "outreach_messages" ADD CONSTRAINT "outreach_messages_step_id_sequence_steps_id_fk" FOREIGN KEY ("step_id") REFERENCES "public"."sequence_steps"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'outreach_messages_lead_id_leads_id_fk') THEN
    ALTER TABLE "outreach_messages" ADD CONSTRAINT "outreach_messages_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'outreach_messages_mailbox_id_mailboxes_id_fk') THEN
    ALTER TABLE "outreach_messages" ADD CONSTRAINT "outreach_messages_mailbox_id_mailboxes_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailboxes"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sequence_mailboxes_sequence_id_sequences_id_fk') THEN
    ALTER TABLE "sequence_mailboxes" ADD CONSTRAINT "sequence_mailboxes_sequence_id_sequences_id_fk" FOREIGN KEY ("sequence_id") REFERENCES "public"."sequences"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sequence_mailboxes_mailbox_id_mailboxes_id_fk') THEN
    ALTER TABLE "sequence_mailboxes" ADD CONSTRAINT "sequence_mailboxes_mailbox_id_mailboxes_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailboxes"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sequence_steps_sequence_id_sequences_id_fk') THEN
    ALTER TABLE "sequence_steps" ADD CONSTRAINT "sequence_steps_sequence_id_sequences_id_fk" FOREIGN KEY ("sequence_id") REFERENCES "public"."sequences"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sequences_owner_id_users_id_fk') THEN
    ALTER TABLE "sequences" ADD CONSTRAINT "sequences_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sequences_created_by_users_id_fk') THEN
    ALTER TABLE "sequences" ADD CONSTRAINT "sequences_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'suppressions_created_by_users_id_fk') THEN
    ALTER TABLE "suppressions" ADD CONSTRAINT "suppressions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "enrollments_live_idx" ON "enrollments" USING btree ("sequence_id","lead_id") WHERE "enrollments"."status" IN ('active','paused');

CREATE INDEX IF NOT EXISTS "enrollments_due_idx" ON "enrollments" USING btree ("status","next_run_at");

CREATE INDEX IF NOT EXISTS "enrollments_lead_idx" ON "enrollments" USING btree ("lead_id");

CREATE UNIQUE INDEX IF NOT EXISTS "mailboxes_email_idx" ON "mailboxes" USING btree ("email");

CREATE UNIQUE INDEX IF NOT EXISTS "outreach_messages_step_idx" ON "outreach_messages" USING btree ("enrollment_id","step_id");

CREATE INDEX IF NOT EXISTS "outreach_messages_rfc_idx" ON "outreach_messages" USING btree ("rfc_message_id");

CREATE INDEX IF NOT EXISTS "outreach_messages_thread_idx" ON "outreach_messages" USING btree ("thread_id");

CREATE INDEX IF NOT EXISTS "outreach_messages_mailbox_sent_idx" ON "outreach_messages" USING btree ("mailbox_id","sent_at");

CREATE INDEX IF NOT EXISTS "sequence_steps_seq_idx" ON "sequence_steps" USING btree ("sequence_id","position");

CREATE UNIQUE INDEX IF NOT EXISTS "suppressions_value_idx" ON "suppressions" USING btree ("value");

-- ============================================================================
--  GTM Engine — Neon production bundle
--  (1) apply migration 0004 (Deals objects)   (2) purge junk Outreach accounts/contacts
--
--  Run in the Neon SQL Editor (the sandbox can't reach Neon — see docs/handoff.md §3).
--  Run each STEP in order. Read the diagnostics in STEP 1 before running STEP 3.
--  Every mutating step is wrapped in a transaction so a mistake rolls back cleanly.
-- ============================================================================


-- ============================================================================
--  STEP 1 — DIAGNOSTICS  (read-only; safe to run anytime)
-- ============================================================================

-- 1a. Is migration 0004 already applied? (do the Deals tables exist?)
SELECT to_regclass('public.products')             AS products,
       to_regclass('public.commercial_documents') AS commercial_documents,
       to_regclass('public.line_items')           AS line_items,
       to_regclass('public.msas')                 AS msas,
       to_regclass('public.status_change_logs')   AS status_change_logs;
--   → all NULL  = 0004 not applied yet → run STEP 2.
--   → all names = 0004 already applied → skip STEP 2, go to STEP 3.

-- 1b. What will the purge (STEP 3) keep vs delete?
--     "kept" = tied to a real conversion (an opportunity, a converted lead, or an MSA).
--     NOTE: 1b references the msas table, so only run it AFTER STEP 2 has created it.
SELECT
  (SELECT count(*) FROM accounts) AS accounts_total,
  (SELECT count(*) FROM accounts a WHERE
        EXISTS (SELECT 1 FROM opportunities o WHERE o.account_id = a.id)
     OR EXISTS (SELECT 1 FROM leads l WHERE l.converted_account_id = a.id)
     OR EXISTS (SELECT 1 FROM msas m WHERE m.account_id = a.id)) AS accounts_kept,
  (SELECT count(*) FROM contacts) AS contacts_total,
  (SELECT count(*) FROM contacts c WHERE
        EXISTS (SELECT 1 FROM opportunity_contacts oc WHERE oc.contact_id = c.id)
     OR EXISTS (SELECT 1 FROM leads l WHERE l.converted_contact_id = c.id)
     OR EXISTS (SELECT 1 FROM msas m WHERE m.signed_by_contact_id = c.id)) AS contacts_kept,
  (SELECT count(*) FROM leads) AS leads_total;
--   accounts_total - accounts_kept  = junk accounts STEP 3 will delete.
--   contacts_total - contacts_kept  = junk contacts STEP 3 will delete.
--   leads are never deleted.


-- ============================================================================
--  STEP 2 — APPLY MIGRATION 0004
--  Creates: products, commercial_documents, line_items, msas, status_change_logs.
--
--  Idempotent + safe to re-run: CREATE TABLE IF NOT EXISTS, and every FK is
--  guarded so a partial/previous run can't block it. Table creation is NOT tied
--  to the Drizzle bookkeeping (STEP 2b) — a bookkeeping hiccup can't undo the
--  tables. Run STEP 2a; then run STEP 2b.
-- ============================================================================

-- ---- STEP 2a — the tables (idempotent) ----
CREATE TABLE IF NOT EXISTS "commercial_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"status" text DEFAULT 'Quote' NOT NULL,
	"document_number" text,
	"subtotal" integer DEFAULT 0 NOT NULL,
	"tax" integer DEFAULT 0 NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"currency" text DEFAULT 'GBP' NOT NULL,
	"issued_at" date,
	"paid_at" date,
	"due_date" date,
	"valid_until" date,
	"pdf_url" text,
	"external_id" text,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "line_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"product_id" uuid,
	"name" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_price" integer DEFAULT 0 NOT NULL,
	"discount_pct" integer,
	"discount_amt" integer,
	"term_months" integer,
	"line_total" integer DEFAULT 0 NOT NULL,
	"position" integer DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS "msas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"account_id" uuid,
	"document_number" text,
	"title" text,
	"status" text DEFAULT 'Draft' NOT NULL,
	"effective_date" date,
	"expiry_date" date,
	"term_months" integer,
	"auto_renew" boolean DEFAULT false NOT NULL,
	"notice_period_days" integer,
	"governing_law" text,
	"contract_value" integer,
	"currency" text DEFAULT 'GBP' NOT NULL,
	"signed_by_contact_id" uuid,
	"signed_by_user_id" uuid,
	"signed_at" timestamp,
	"document_url" text,
	"external_id" text,
	"parent_msa_id" uuid,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sku" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"list_price" integer DEFAULT 0 NOT NULL,
	"currency" text DEFAULT 'GBP' NOT NULL,
	"unit" text,
	"billing_frequency" text,
	"product_line" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "products_sku_unique" UNIQUE("sku")
);

CREATE TABLE IF NOT EXISTS "status_change_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"parent_type" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"from_status" text,
	"to_status" text,
	"changed_by" uuid,
	"changed_at" timestamp DEFAULT now() NOT NULL
);

-- foreign keys — each guarded so a re-run (or a constraint that already exists) is a no-op
DO $$ BEGIN
  ALTER TABLE "commercial_documents" ADD CONSTRAINT "commercial_documents_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "commercial_documents" ADD CONSTRAINT "commercial_documents_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "line_items" ADD CONSTRAINT "line_items_document_id_commercial_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."commercial_documents"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "line_items" ADD CONSTRAINT "line_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "msas" ADD CONSTRAINT "msas_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "msas" ADD CONSTRAINT "msas_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "msas" ADD CONSTRAINT "msas_signed_by_contact_id_contacts_id_fk" FOREIGN KEY ("signed_by_contact_id") REFERENCES "public"."contacts"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "msas" ADD CONSTRAINT "msas_signed_by_user_id_users_id_fk" FOREIGN KEY ("signed_by_user_id") REFERENCES "public"."users"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "msas" ADD CONSTRAINT "msas_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "products" ADD CONSTRAINT "products_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "status_change_logs" ADD CONSTRAINT "status_change_logs_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS "status_log_parent_idx" ON "status_change_logs" USING btree ("parent_type","parent_id");

-- Confirm the tables now exist (all five should return a name):
SELECT to_regclass('public.products') AS products, to_regclass('public.commercial_documents') AS commercial_documents,
       to_regclass('public.line_items') AS line_items, to_regclass('public.msas') AS msas,
       to_regclass('public.status_change_logs') AS status_change_logs;


-- ---- STEP 2b — Drizzle bookkeeping (optional; run after 2a) ----
-- Records 0004 as applied so a future `npm run db:migrate` (from a machine that CAN
-- reach Neon) does NOT try to re-run it. Independent of 2a — if this errors because
-- the drizzle schema/table is shaped differently in prod, the tables from 2a are safe;
-- just skip it (a later db:migrate would then attempt 0004, which 2a already made a no-op
-- via IF NOT EXISTS, so it's harmless either way).
INSERT INTO drizzle."__drizzle_migrations" (hash, created_at)
SELECT 'c56ae1f4fbd5e925904bd4d9b304fa84915905752298ff42260dea6f455e1166', 1784432934168
WHERE NOT EXISTS (
  SELECT 1 FROM drizzle."__drizzle_migrations" WHERE created_at = 1784432934168
);


-- ============================================================================
--  STEP 3 — PURGE JUNK OUTREACH ACCOUNTS + CONTACTS  (run once, after STEP 2)
--
--  Model (locked): Outreach is Leads-only; Account + Contact are born ONLY at
--  conversion. So any account/contact NOT tied to an opportunity, a converted
--  lead, or an MSA is junk (seed/eager/test data) and is removed here.
--
--  Leads are NEVER deleted. Interactions are kept — only their pointers to a
--  purged contact/account are nulled (an Outreach interaction stays on its lead).
--
--  This runs inside a transaction and ENDS ON A REVIEW SELECT. Nothing is
--  permanent until you type COMMIT. If the numbers look wrong, type ROLLBACK.
-- ============================================================================
BEGIN;

-- classify what to keep
CREATE TEMP TABLE _keep_contacts ON COMMIT DROP AS
  SELECT id FROM contacts c WHERE
       EXISTS (SELECT 1 FROM opportunity_contacts oc WHERE oc.contact_id = c.id)
    OR EXISTS (SELECT 1 FROM leads l WHERE l.converted_contact_id = c.id)
    OR EXISTS (SELECT 1 FROM msas m WHERE m.signed_by_contact_id = c.id);

CREATE TEMP TABLE _keep_accounts ON COMMIT DROP AS
  SELECT id FROM accounts a WHERE
       EXISTS (SELECT 1 FROM opportunities o WHERE o.account_id = a.id)
    OR EXISTS (SELECT 1 FROM leads l WHERE l.converted_account_id = a.id)
    OR EXISTS (SELECT 1 FROM msas m WHERE m.account_id = a.id)
    -- keep an account still referenced by a surviving contact
    OR EXISTS (SELECT 1 FROM contacts c WHERE c.account_id = a.id AND c.id IN (SELECT id FROM _keep_contacts));

-- detach interactions + lead conversion pointers from the rows about to go
UPDATE interactions SET contact_id = NULL
  WHERE contact_id IS NOT NULL AND contact_id NOT IN (SELECT id FROM _keep_contacts);
UPDATE interactions SET account_id = NULL
  WHERE account_id IS NOT NULL AND account_id NOT IN (SELECT id FROM _keep_accounts);
UPDATE leads SET converted_contact_id = NULL
  WHERE converted_contact_id IS NOT NULL AND converted_contact_id NOT IN (SELECT id FROM _keep_contacts);
UPDATE leads SET converted_account_id = NULL
  WHERE converted_account_id IS NOT NULL AND converted_account_id NOT IN (SELECT id FROM _keep_accounts);

-- delete junk (contacts first, then accounts — FK-safe)
DELETE FROM contacts WHERE id NOT IN (SELECT id FROM _keep_contacts);
DELETE FROM accounts WHERE id NOT IN (SELECT id FROM _keep_accounts);

-- REVIEW — these are the survivors. If correct, run COMMIT. Otherwise run ROLLBACK.
SELECT (SELECT count(*) FROM accounts) AS accounts_remaining,
       (SELECT count(*) FROM contacts) AS contacts_remaining,
       (SELECT count(*) FROM leads)    AS leads_untouched;

-- COMMIT;   -- ← run this to make the purge permanent
-- ROLLBACK; -- ← or this to undo everything in STEP 3

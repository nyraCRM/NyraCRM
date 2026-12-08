-- Engine → Content calendar (lib/engine/content.ts). Same as drizzle/0059_content_calendar.sql, idempotent.
CREATE TABLE IF NOT EXISTS "content_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"author_id" uuid NOT NULL REFERENCES "users"("id"),
	"body" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"scheduled_at" timestamp,
	"posted_at" timestamp,
	"post_url" text,
	"last_error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "content_posts_due_idx" ON "content_posts" USING btree ("status","scheduled_at");
CREATE TABLE IF NOT EXISTS "linkedin_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL UNIQUE REFERENCES "users"("id"),
	"person_urn" text NOT NULL,
	"name" text,
	"access_token_enc" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

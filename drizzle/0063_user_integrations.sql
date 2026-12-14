CREATE TABLE IF NOT EXISTS "integration_approvals" (
  "provider" text PRIMARY KEY NOT NULL,
  "approved" boolean DEFAULT false NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_integration_connections" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "provider" text NOT NULL,
  "credential_encrypted" text NOT NULL,
  "verified_at" timestamp DEFAULT now() NOT NULL,
  PRIMARY KEY ("user_id", "provider")
);

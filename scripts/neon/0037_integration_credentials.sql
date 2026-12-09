CREATE TABLE IF NOT EXISTS "integration_credentials" (
  "name" text PRIMARY KEY NOT NULL,
  "value_encrypted" text NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

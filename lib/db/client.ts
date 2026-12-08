/* Lazy Postgres client — portable (standard DATABASE_URL, postgres-js driver, no @vercel/*).
   Instantiated on first use so `next build` never needs DATABASE_URL. */
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

let _db: PostgresJsDatabase<typeof schema> | null = null;

/** True when a Postgres URL is configured. Pages/actions fall back to demo data when false. */
export function hasDb(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

export function getDb(): PostgresJsDatabase<typeof schema> {
  if (_db) return _db;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  // prepare:false keeps us compatible with transaction-mode poolers (Neon/pgbouncer, Cloud SQL).
  let client;
  try {
    client = postgres(url, { prepare: false });
  } catch (err) {
    // postgres-js parses the URL here (it connects lazily), so a malformed one fails at this line
    // with a bare "Invalid URL" that says nothing about which variable is wrong. Worth naming:
    // .env.local ships with DATABASE_URL="[SENSITIVE]" redacted, which lands exactly here.
    throw new Error(
      `DATABASE_URL is set but unusable (${err instanceof Error ? err.message : err}). ` +
        "Check it holds a real postgres:// URL — .env.local ships with a redacted placeholder."
    );
  }
  _db = drizzle(client, { schema });
  return _db;
}

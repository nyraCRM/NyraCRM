/* Shared by lib/db/leads-write.ts and lib/db/deals-write.ts's update* functions — a Postgres
   jsonb shallow-merge expression for a customFields-style column, replacing the old "always
   replace the whole column" writes. Existing keys stay untouched except where `patch` explicitly
   provides a value; an explicit `null` in `patch` clears that key (see parseCustomFields's own
   doc comment for why parseCustomFields returns explicit nulls for blanked-out fields rather than
   omitting them — that distinction is what makes a per-bubble save able to clear one of its own
   fields without touching keys other bubbles own). */
import { sql, type SQL } from "drizzle-orm";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function jsonbMerge(column: any, patch: Record<string, unknown>): SQL {
  return sql`COALESCE(${column}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`;
}

import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { users } from "@/lib/db/schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

/** Resolve the workspace's optional owner mapping for imported leads. */
export async function resolveLemlistLeadOwnerId(db: AnyPgDb): Promise<string | null> {
  const email = process.env.LEMLIST_LEAD_OWNER_EMAIL?.trim();
  if (!email) return null;
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  return row?.id ?? null;
}

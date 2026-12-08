/* Native dialer Do Not Call list (see docs/twilio-dialer.md) — checked by /api/twilio/voice
   before ever dialing out, populated automatically off a disposition, same trigger set as
   S9N-Dialer-CompanyAcct's update.js (BLACKLIST_TRIGGERS). */
import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { phoneBlacklist } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

/** Dispositions that auto-blacklist the number they were logged against — ported verbatim from
 *  the S9N dialer's BLACKLIST_TRIGGERS so the same call outcomes carry the same consequence now
 *  that logging happens natively instead of via its external webhook. */
export const BLACKLIST_TRIGGER_DISPOSITIONS = new Set([
  "not_interested",
  "wrong_number",
  "not_in_service",
  "bad_fit",
  "do_not_contact",
]);

export async function isPhoneBlacklisted(db: AnyPgDb, phone: string): Promise<boolean> {
  const rows = await db.select({ phone: phoneBlacklist.phone }).from(phoneBlacklist).where(eq(phoneBlacklist.phone, phone)).limit(1);
  return rows.length > 0;
}

/** Idempotent — re-blacklisting an already-blocked number is a no-op, not an error. */
export async function addToBlacklist(db: AnyPgDb, phone: string, reason: string, createdBy?: string | null): Promise<void> {
  await db
    .insert(phoneBlacklist)
    .values({ phone, reason, createdBy: createdBy ?? null })
    .onConflictDoNothing({ target: phoneBlacklist.phone });
}

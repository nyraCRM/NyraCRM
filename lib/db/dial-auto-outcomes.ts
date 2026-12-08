/* Dial auto-outcomes (M62, native power-dial queue) — see schema.ts's own comment on
   dialAutoOutcomes for the full "why": the only way the browser's own leg learns *why* a PowerDial
   call it's sitting in ended before a human ever joined. */
import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { dialAutoOutcomes } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

// "unknown" (M63) — AMD ran but couldn't conclusively classify the pickup as human within
// machineDetectionTimeout (e.g. a voicemail system slow to start its greeting). voice-join.ts only
// bridges a call in as a real conversation on a *positive* `AnsweredBy === "human"` — everything
// else, including this inconclusive case, auto-disposes rather than defaulting to "assume human."
export type AutoOutcomeReason = "machine" | "unknown" | "no_answer" | "busy" | "failed" | "canceled";

/** Idempotent — Twilio can retry a status callback, and a retried delivery recording the same
 *  (already-correct) reason twice is harmless; onConflictDoNothing just skips the no-op write. */
export async function recordAutoOutcome(db: AnyPgDb, callSid: string, reason: AutoOutcomeReason): Promise<void> {
  await db.insert(dialAutoOutcomes).values({ callSid, reason }).onConflictDoNothing({ target: dialAutoOutcomes.callSid });
}

export async function getAutoOutcome(db: AnyPgDb, callSid: string): Promise<AutoOutcomeReason | null> {
  const [row] = await db.select({ reason: dialAutoOutcomes.reason }).from(dialAutoOutcomes).where(eq(dialAutoOutcomes.callSid, callSid)).limit(1);
  return (row?.reason as AutoOutcomeReason) ?? null;
}

/* Telnyx N-line parallel dial — first confirmed-human PSTN leg wins the agent's conference.
   See docs/telnyx-dialer.md §8. Pure DB, same split as lib/db/dial-queue.ts. */
import { eq, and, isNull } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { dialParallelSessions } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export const MAX_PARALLEL_LINES = 5;

export type ParallelLeg = { id: string; leadId: string; status: "ringing" | "ended" };
export type ParallelSession = {
  parentId: string;
  ownerId: string;
  conferenceId: string;
  winnerLegId: string | null;
  winnerLeadId: string | null;
  legs: ParallelLeg[];
};

export async function openParallelSession(
  db: AnyPgDb,
  input: { parentId: string; ownerId: string; conferenceId: string; legs: { id: string; leadId: string }[] }
): Promise<void> {
  await db.insert(dialParallelSessions).values({
    parentId: input.parentId,
    ownerId: input.ownerId,
    conferenceId: input.conferenceId,
    legs: input.legs.map((l) => ({ ...l, status: "ringing" as const })),
  });
}

export async function getParallelSession(db: AnyPgDb, parentId: string): Promise<ParallelSession | null> {
  const [row] = await db.select().from(dialParallelSessions).where(eq(dialParallelSessions.parentId, parentId)).limit(1);
  if (!row) return null;
  return {
    parentId: row.parentId,
    ownerId: row.ownerId,
    conferenceId: row.conferenceId,
    winnerLegId: row.winnerLegId,
    winnerLeadId: row.winnerLeadId,
    legs: (row.legs ?? []) as ParallelLeg[],
  };
}

/** First writer wins. Returns false if another PSTN leg already claimed this session. */
export async function claimParallelWinner(db: AnyPgDb, parentId: string, legId: string, leadId: string): Promise<boolean> {
  const updated = await db
    .update(dialParallelSessions)
    .set({ winnerLegId: legId, winnerLeadId: leadId })
    .where(and(eq(dialParallelSessions.parentId, parentId), isNull(dialParallelSessions.winnerLegId)))
    .returning({ parentId: dialParallelSessions.parentId });
  return updated.length === 1;
}

/** Marks one PSTN leg ended. Idempotent on the same leg (AMD + hangup can both fire). */
export async function markParallelLegEnded(db: AnyPgDb, parentId: string, legId: string): Promise<{ hasWinner: boolean; ringingLeft: number }> {
  // ponytail: whole-array jsonb replace, fine at N<=5; per-leg row if concurrent webhook loss shows up
  const session = await getParallelSession(db, parentId);
  if (!session) return { hasWinner: false, ringingLeft: 0 };
  const legs = session.legs.map((l) => (l.id === legId ? { ...l, status: "ended" as const } : l));
  await db.update(dialParallelSessions).set({ legs }).where(eq(dialParallelSessions.parentId, parentId));
  const fresh = await getParallelSession(db, parentId);
  return {
    hasWinner: Boolean(fresh?.winnerLegId),
    ringingLeft: (fresh?.legs ?? legs).filter((l) => l.status === "ringing").length,
  };
}

/* Reporting hierarchy (M170) — "who rolls up to whom", derived from users.manager_id.
 *
 * NOT a permission boundary. Every list/detail read in this app is unscoped: a Member can see
 * every lead and every opportunity, and that does not change here. What the hierarchy adds is a
 * *filter* — the "My team" option on the pipeline and forecast owner pickers — so a manager can
 * narrow to their own line. Walling reads off by hierarchy would be a behavioural change for
 * every existing user, and is a separate decision from modelling the tree.
 *
 * One `select` of (id, managerId) and a BFS in JS rather than a recursive CTE: this is a
 * single-tenant CRM with tens of users, nothing here executes raw SQL today, and the visited set
 * a BFS needs anyway is also the cycle guard. Revisit if the user table ever reaches thousands.
 */
import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { users } from "../db/schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type ReportingEdge = { id: string; managerId: string | null };

/** Every (id, managerId) pair — the whole tree, one query. Inactive users included: a
 *  deactivated manager shouldn't silently orphan the reports still pointing at them. */
export async function reportingEdges(db: AnyPgDb): Promise<ReportingEdge[]> {
  return db.select({ id: users.id, managerId: users.managerId }).from(users);
}

/** managerId -> direct reports. */
function childIndex(edges: ReportingEdge[]): Map<string, string[]> {
  const byManager = new Map<string, string[]>();
  for (const e of edges) {
    if (!e.managerId) continue;
    const kids = byManager.get(e.managerId);
    if (kids) kids.push(e.id);
    else byManager.set(e.managerId, [e.id]);
  }
  return byManager;
}

/** `rootId` plus everyone beneath them, transitively. Always contains `rootId` itself, even when
 *  they have no reports — "my team" includes me, which is what the forecast filter wants.
 *  A cycle (A manages B manages A) terminates on the visited set instead of hanging. */
export function walkTeam(edges: ReportingEdge[], rootId: string): Set<string> {
  const byManager = childIndex(edges);
  const seen = new Set<string>([rootId]);
  const queue = [rootId];
  while (queue.length > 0) {
    for (const child of byManager.get(queue.pop()!) ?? []) {
      if (seen.has(child)) continue; // cycle, or a diamond that can't happen with a single parent
      seen.add(child);
      queue.push(child);
    }
  }
  return seen;
}

/** `rootId` + all descendants, as a Set of user ids. One query. */
export async function teamUserIds(db: AnyPgDb, rootId: string): Promise<Set<string>> {
  return walkTeam(await reportingEdges(db), rootId);
}

/** True when setting `managerId` as `userId`'s manager would close a loop — i.e. the proposed
 *  manager already reports (directly or not) to `userId`. Self-assignment counts, since
 *  walkTeam always includes its own root. */
export async function wouldCycle(db: AnyPgDb, userId: string, managerId: string): Promise<boolean> {
  return walkTeam(await reportingEdges(db), userId).has(managerId);
}

/** Persist a user's manager. `managerId: null` puts them at the top of the tree.
 *  Caller must have checked `wouldCycle` first — see updateUserManager in app/admin/actions.ts. */
export async function setUserManager(db: AnyPgDb, id: string, managerId: string | null): Promise<void> {
  await db.update(users).set({ managerId }).where(eq(users.id, id));
}

/* ---- owner scope: the read side of the hierarchy ---- */

/** "all" is the default everywhere, and matches how every list in this app behaved before the
 *  hierarchy existed — nothing becomes invisible by adding a manager. */
export const OWNER_SCOPES = ["all", "team", "mine"] as const;
export type OwnerScope = (typeof OWNER_SCOPES)[number];

export function parseOwnerScope(v: string | undefined): OwnerScope {
  return (OWNER_SCOPES as readonly string[]).includes(v ?? "") ? (v as OwnerScope) : "all";
}

/** The owner ids a scope admits, or `null` for "all" — meaning *don't filter at all*, which is
 *  not the same as an empty set (that would hide everything). Callers treat null as a pass. */
export async function ownerScopeIds(
  db: AnyPgDb,
  scope: OwnerScope,
  userId: string
): Promise<Set<string> | null> {
  if (scope === "all") return null;
  if (scope === "mine") return new Set([userId]);
  return teamUserIds(db, userId);
}

/* User lookups + auth-oriented writes. Pure DB logic (takes a Drizzle db), so it's unit-testable
   against PGlite the same way lib/db/* is. */
import { eq, sql, desc } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { users } from "../db/schema";
import { verifyPassword, hashPassword } from "./password";
import type { Role } from "./config";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type DbUser = typeof users.$inferSelect;

export async function findUserByEmail(db: AnyPgDb, email: string): Promise<DbUser | undefined> {
  const [u] = await db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
  return u;
}

export async function findUserById(db: AnyPgDb, id: string): Promise<DbUser | undefined> {
  const [u] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return u;
}

/** Create a user with a password (used by the create-admin script + admin console). */
export async function createUser(
  db: AnyPgDb,
  input: { name: string; email: string; password?: string; role?: Role }
): Promise<DbUser> {
  const passwordHash = input.password ? await hashPassword(input.password) : null;
  const [u] = await db
    .insert(users)
    .values({
      name: input.name,
      email: input.email.toLowerCase(),
      role: input.role ?? "Member",
      passwordHash,
    })
    .returning();
  return u;
}

/** Verify email + password. Returns the user only on success, and only if active. */
export async function verifyCredentials(
  db: AnyPgDb,
  email: string,
  password: string
): Promise<DbUser | null> {
  const u = await findUserByEmail(db, email);
  if (!u || !u.active) return null;
  const ok = await verifyPassword(password, u.passwordHash);
  return ok ? u : null;
}

/** Find-or-link a user from a verified Google profile. Links by google_sub, else by email. */
export async function upsertGoogleUser(
  db: AnyPgDb,
  profile: { sub: string; email: string; name?: string; picture?: string }
): Promise<DbUser | null> {
  const email = profile.email.toLowerCase();
  // 1. already linked?
  const [bySub] = await db.select().from(users).where(eq(users.googleSub, profile.sub)).limit(1);
  let u = bySub as DbUser | undefined;
  // 2. else match an existing invited user by email and link them
  if (!u) {
    const existing = await findUserByEmail(db, email);
    if (existing) {
      const [linked] = await db
        .update(users)
        .set({ googleSub: profile.sub, image: profile.picture ?? existing.image })
        .where(eq(users.id, existing.id))
        .returning();
      u = linked;
    }
  }
  // 3. no account for this email — do NOT auto-provision (single-tenant: admins invite users).
  if (!u) return null;
  if (!u.active) return null;
  return u;
}

export async function touchLastLogin(db: AnyPgDb, id: string): Promise<void> {
  await db.update(users).set({ lastLoginAt: sql`now()` }).where(eq(users.id, id));
}

/* ---- admin console: user management ---- */

export async function listUsers(db: AnyPgDb): Promise<DbUser[]> {
  return db.select().from(users).orderBy(desc(users.createdAt));
}

/** Active users as owner-picker options (id + name). Usable outside the admin console. */
export async function listActiveUsers(db: AnyPgDb): Promise<{ id: string; name: string }[]> {
  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.active, true))
    .orderBy(users.name);
}

/** All users (active or not — a "Created by" on an old record shouldn't go blank just because
 *  that user was later deactivated), keyed by id, for resolving a `createdBy` uuid to a display
 *  name on any record's detail page. One query instead of a second join per detail fetch —
 *  avoids needing drizzle's `alias()` when a query already joins `users` once for `ownerId`. */
export async function userNameById(db: AnyPgDb): Promise<Map<string, string>> {
  const rows = await db.select({ id: users.id, name: users.name }).from(users);
  return new Map(rows.map((u) => [u.id, u.name]));
}

export async function setUserRole(db: AnyPgDb, id: string, role: Role): Promise<void> {
  await db.update(users).set({ role }).where(eq(users.id, id));
}

export async function setUserActive(db: AnyPgDb, id: string, active: boolean): Promise<void> {
  await db.update(users).set({ active }).where(eq(users.id, id));
}

export async function updatePassword(db: AnyPgDb, id: string, plain: string): Promise<void> {
  await db.update(users).set({ passwordHash: await hashPassword(plain) }).where(eq(users.id, id));
}

/** Count of active Admins — used to prevent locking the workspace out of its last admin. */
export async function activeAdminCount(db: AnyPgDb): Promise<number> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`${users.role} = 'Admin' and ${users.active} = true`);
  return rows.length;
}

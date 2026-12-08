/* Data Access Layer — the one place that answers "who is the current user, and may they do X?".
   Per Next 16's auth guide, authorization lives close to the data (not only in a layout/proxy).
   Server components, server actions, and route handlers all call these.

   Demo mode (auth disabled): returns a synthetic Admin so the open preview keeps working. */
import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { getDb, hasDb } from "@/lib/db/client";
import { authEnabled, DEMO_USER, type CurrentUser, type Role } from "./config";
import { readSession } from "./session";
import { findUserById } from "./users";
import { atLeast } from "./rbac";

/** The signed-in user, or null. Re-reads role/active from the DB so changes take effect at once. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  if (!hasDb()) return DEMO_USER;
  if (!authEnabled()) return null;

  const session = await readSession();
  if (!session) return null;

  const u = await findUserById(getDb(), session.sub);
  if (!u || !u.active) return null;

  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role as Role,
    image: u.image,
  };
});

/** Require a signed-in user; redirect to /login otherwise. Returns the user for convenience. */
export async function requireUser(): Promise<CurrentUser> {
  const u = await getCurrentUser();
  if (!u) redirect("/login");
  return u;
}

/** Require at least `min` role; redirect unauthenticated → /login, under-privileged → /o. */
export async function requireRole(min: Role): Promise<CurrentUser> {
  const u = await requireUser();
  if (!atLeast(u.role, min)) redirect("/o?forbidden=1");
  return u;
}

export function requireAdmin(): Promise<CurrentUser> {
  return requireRole("Admin");
}

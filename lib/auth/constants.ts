/* Dependency-free auth constants + types. Kept separate from config.ts (which imports the DB
   client) so the proxy and the JWT layer can import these without bundling Postgres. */

export const SESSION_COOKIE = "gtm_session";
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

export const ROLES = ["Admin", "Manager", "Member", "Read-only"] as const;
export type Role = (typeof ROLES)[number];

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  image: string | null;
  demo?: boolean;
};

export const DEMO_USER: CurrentUser = {
  id: "demo",
  name: "Demo Admin",
  email: "demo@example.com",
  // Admin so the preview shows the full console; no DB means no writes are possible anyway.
  role: "Admin",
  image: null,
  demo: true,
};

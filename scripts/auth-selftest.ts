/* Auth foundation self-test (PGlite + in-process, no network).
   Exercises the testable core: password hashing/verify, credentials + active checks, JWT session
   roundtrip (tamper/wrong-secret rejected), RBAC predicates, and Google user linking. */
process.env.SESSION_SECRET = "test-secret-please-ignore-0123456789";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../lib/db/schema";
import { users } from "../lib/db/schema";
import { createUser, verifyCredentials, upsertGoogleUser, findUserById } from "../lib/auth/users";
import { encryptSession, decryptSession } from "../lib/auth/jwt";
import { atLeast, canWrite, isAdmin } from "../lib/auth/rbac";

let failures = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log("  ✓ " + name);
  else {
    failures++;
    console.log("  ✗ " + name, extra ?? "");
  }
}

async function main() {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "./drizzle" });

  console.log("Scenario A — password login");
  const admin = await createUser(db, {
    name: "Ada Admin",
    email: "Ada@example.com",
    password: "correct horse battery",
    role: "Admin",
  });
  check("email normalised to lowercase", admin.email === "ada@example.com");
  check("password stored hashed (not plaintext)", Boolean(admin.passwordHash) && admin.passwordHash !== "correct horse battery");
  check("correct credentials verify", Boolean(await verifyCredentials(db, "ada@example.com", "correct horse battery")));
  check("wrong password rejected", (await verifyCredentials(db, "ada@example.com", "nope")) === null);
  check("case-insensitive email login", Boolean(await verifyCredentials(db, "ADA@example.com", "correct horse battery")));

  console.log("Scenario B — deactivated user cannot log in");
  await db.update(users).set({ active: false }).where(eq(users.id, admin.id));
  check("inactive user rejected", (await verifyCredentials(db, "ada@example.com", "correct horse battery")) === null);
  await db.update(users).set({ active: true }).where(eq(users.id, admin.id));

  console.log("Scenario C — session JWT roundtrip");
  const token = await encryptSession({ sub: admin.id, email: admin.email, name: admin.name, role: "Admin" });
  const decoded = await decryptSession(token);
  check("decodes back to same user", decoded?.sub === admin.id && decoded?.role === "Admin");
  check("tampered token rejected", (await decryptSession(token.slice(0, -3) + "xyz")) === null);
  check("undefined token → null", (await decryptSession(undefined)) === null);
  process.env.SESSION_SECRET = "a-different-secret-entirely-000000";
  check("wrong secret rejected", (await decryptSession(token)) === null);
  process.env.SESSION_SECRET = "test-secret-please-ignore-0123456789";

  console.log("Scenario D — RBAC predicates");
  check("Admin >= Member", atLeast("Admin", "Member"));
  check("Read-only < Member", !atLeast("Read-only", "Member"));
  check("Member can write", canWrite("Member"));
  check("Read-only cannot write", !canWrite("Read-only"));
  check("only Admin isAdmin", isAdmin("Admin") && !isAdmin("Member"));

  console.log("Scenario E — Google SSO linking");
  const linked = await upsertGoogleUser(db, { sub: "g-123", email: "ada@example.com", name: "Ada", picture: "http://x/y.png" });
  check("links Google to existing invited user", linked?.id === admin.id);
  const relinked = await findUserById(db, admin.id);
  check("google_sub persisted", relinked?.googleSub === "g-123");
  const bySub = await upsertGoogleUser(db, { sub: "g-123", email: "different@example.com" });
  check("subsequent login matches by sub", bySub?.id === admin.id);
  const stranger = await upsertGoogleUser(db, { sub: "g-999", email: "stranger@gmail.com" });
  check("unknown email not auto-provisioned", stranger === null);

  if (failures) {
    console.log(`\n${failures} CHECK(S) FAILED ✗`);
    process.exit(1);
  }
  console.log("\nALL CHECKS PASSED ✓");
}

main();

/* Create (or promote) an Admin user with a password.
   Usage: npm run auth:create-admin -- <email> <password> "[Full Name]"
   Requires DATABASE_URL. If the email already exists, it's promoted to Admin and the password is
   (re)set — handy for bootstrapping the first login on a fresh database. */
import { getDb, hasDb } from "../lib/db/client";
import { eq } from "drizzle-orm";
import { users } from "../lib/db/schema";
import { createUser } from "../lib/auth/users";
import { hashPassword } from "../lib/auth/password";

async function main() {
  const [email, password, name] = process.argv.slice(2);
  if (!email || !password) {
    console.error('Usage: npm run auth:create-admin -- <email> <password> "[Full Name]"');
    process.exit(1);
  }
  if (!hasDb()) {
    console.error("DATABASE_URL is not set — cannot create a user in demo mode.");
    process.exit(1);
  }
  const db = getDb();
  const lc = email.toLowerCase();
  const [existing] = await db.select().from(users).where(eq(users.email, lc)).limit(1);

  if (existing) {
    await db
      .update(users)
      .set({ role: "Admin", active: true, passwordHash: await hashPassword(password) })
      .where(eq(users.id, existing.id));
    console.log(`Promoted ${lc} to Admin and reset password.`);
  } else {
    const u = await createUser(db, { name: name ?? email, email: lc, password, role: "Admin" });
    console.log(`Created Admin ${u.email} (${u.id}).`);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

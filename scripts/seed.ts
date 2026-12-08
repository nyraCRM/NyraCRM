/* Seed a real Postgres database from the demo dataset.
   Usage: set DATABASE_URL (or a .env file), then: npm run db:seed */
import { getDb } from "../lib/db/client";
import { seedAll } from "../lib/db/seed";

// Node 20.12+/22 can load a .env without a dependency.
try {
  (process as unknown as { loadEnvFile?: (p?: string) => void }).loadEnvFile?.(".env");
} catch {
  /* no .env — rely on the ambient environment */
}

async function main() {
  const db = getDb();
  await seedAll(db);
  console.log("Seed complete.");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

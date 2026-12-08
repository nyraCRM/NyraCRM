import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    // Used by `db:migrate` / `db:push`; not needed for `db:generate`.
    url: process.env.DATABASE_URL ?? "postgres://localhost:5432/placeholder",
  },
});

import type { PgDatabase } from "drizzle-orm/pg-core";
import type { Role } from "@/lib/auth/config";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;
export type ToolContext = {
  db: AnyPgDb;
  actor: () => Promise<{ id: string | null; role: Role }>;
  actorId: () => Promise<string | null>;
};

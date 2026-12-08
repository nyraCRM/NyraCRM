/* Audit log — one helper to record any record/admin activity, and one to read it back for the
   admin console. Logging must never break the primary write, so logAudit swallows its own errors. */
import { desc, eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { auditLogs, users } from "./db/schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type AuditInput = {
  actorId: string | null;
  action: string; // e.g. account.created · opportunity.owner_changed · user.role_changed
  entityType?: string | null;
  entityId?: string | null;
  summary?: string | null;
  meta?: unknown;
};

export async function logAudit(db: AnyPgDb, input: AuditInput): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      actorId: input.actorId ?? null,
      action: input.action,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      summary: input.summary ?? null,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      meta: (input.meta ?? null) as any,
    });
  } catch {
    /* auditing must never break the primary write */
  }
}

export type AuditRow = {
  id: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  summary: string | null;
  actorName: string | null;
  createdAt: Date;
};

export async function listAuditLog(
  db: AnyPgDb,
  opts: { limit?: number; offset?: number } = {}
): Promise<AuditRow[]> {
  const limit = opts.limit ?? 60;
  const offset = opts.offset ?? 0;
  try {
    return await db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        summary: auditLogs.summary,
        createdAt: auditLogs.createdAt,
        actorName: users.name,
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorId, users.id))
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit)
      .offset(offset);
  } catch {
    // audit_logs may not exist yet (pending migration 0005) — the admin console must still open.
    return [];
  }
}

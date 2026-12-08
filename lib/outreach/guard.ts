/* The wrapper every outreach-engine server action runs through: role check, audit row, page
   revalidation, and errors as plain sentences. Deliberately independent of lib/lemlist/* — the
   engine must work with no lemlist key at all (docs/outreach-engine.md).

   Roles (same table as the lemlist work):
     Read-only — reads
     Member    — building, editing and starting sequences, enrolling leads, own mailbox
     Manager   — "Run now" (forcing the scheduler)
     Admin     — deletes, other people's mailboxes, suppression removals */
import "server-only";
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth/dal";
import { atLeast } from "@/lib/auth/rbac";
import type { CurrentUser, Role } from "@/lib/auth/config";
import { hasDb, getDb } from "@/lib/db/client";
import { logAudit } from "@/lib/audit";

export type Result<T = null> = { ok: true; data: T } | { ok: false; error: string };

export async function runEngine<T>(
  min: Role,
  audit: { action: string; summary: string | ((d: T) => string); meta?: Record<string, unknown> } | null,
  revalidate: string[],
  fn: (user: CurrentUser) => Promise<T>
): Promise<Result<T>> {
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!atLeast(u.role, min)) return { ok: false, error: `Needs the ${min} role or above.` };
  if (!hasDb()) return { ok: false, error: "No database connected." };
  try {
    const data = await fn(u);
    if (audit) {
      await logAudit(getDb(), {
        actorId: u.id,
        action: audit.action,
        entityType: "outreach",
        summary: typeof audit.summary === "function" ? audit.summary(data) : audit.summary,
        meta: audit.meta ?? null,
      });
    }
    for (const p of revalidate) revalidatePath(p);
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Something went wrong." };
  }
}

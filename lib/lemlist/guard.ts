/* The one wrapper every lemlist server action runs through (docs/lemlist-parity.md, "Roles"):
   checks the signed-in user's role, that lemlist is connected, runs the call, writes an audit row
   and revalidates the pages that show the result. A lemlist failure comes back as a sentence a rep
   can act on (lemlistMessage), never a thrown error.

   Roles, applied the same way in every phase:
     Read-only — reads
     Member    — edits (rename, schedules, tasks, notes, fields, …)
     Manager   — anything that sends real messages, spends lemlist credits, unsubscribes people
                 or starts/stops something (campaigns, lemwarm, …)
     Admin     — deletes, merges, mailbox disconnects, webhook changes */
import "server-only";
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth/dal";
import { atLeast } from "@/lib/auth/rbac";
import type { Role } from "@/lib/auth/config";
import { hasDb, getDb } from "@/lib/db/client";
import { logAudit } from "@/lib/audit";
import { lemlistConfigured } from "./client";
import { lemlistMessage } from "./campaigns";

export type Result<T = null> = { ok: true; data: T } | { ok: false; error: string };

export type Audit<T> = {
  action: string;
  summary: string | ((data: T) => string);
  /** The lemlist id(s) involved. audit_logs.entity_id is a uuid and lemlist ids ("cam_…") aren't,
   *  so they ride in meta. */
  meta?: Record<string, unknown> | ((data: T) => Record<string, unknown>);
  entityType?: string;
};

export async function runLemlist<T>(
  min: Role,
  audit: Audit<T> | null,
  revalidate: string[],
  fn: () => Promise<T>
): Promise<Result<T>> {
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!atLeast(u.role, min)) return { ok: false, error: `Needs the ${min} role or above.` };
  if (!lemlistConfigured()) return { ok: false, error: "Lemlist isn't connected — set LEMLIST_API_KEY." };
  try {
    const data = await fn();
    if (audit && hasDb()) {
      await logAudit(getDb(), {
        actorId: u.id,
        action: audit.action,
        entityType: audit.entityType ?? "lemlist",
        summary: typeof audit.summary === "function" ? audit.summary(data) : audit.summary,
        meta: typeof audit.meta === "function" ? audit.meta(data) : (audit.meta ?? null),
      });
    }
    for (const p of revalidate) revalidatePath(p);
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: lemlistMessage(e) };
  }
}

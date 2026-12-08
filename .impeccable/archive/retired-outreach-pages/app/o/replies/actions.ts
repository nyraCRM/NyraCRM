"use server";
import { eq, desc } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { hasDb, getDb } from "@/lib/db/client";
import { opportunities } from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/auth/dal";
import { canWrite } from "@/lib/auth/rbac";
import { logAudit } from "@/lib/audit";
import { notifyIntegrations } from "@/lib/integrations/catalog";
import { setDemoOutcome } from "@/app/o/leads/actions";

export type ConvertReplyResult = { ok: true; opportunityId: string } | { ok: false; error: string };

/** Convert-to-opportunity, called from the Replies inbox. Qualified (see setDemoOutcome,
 *  app/o/leads/actions.ts) is the single gate for lead→opportunity conversion — this is a second
 *  entry point onto that SAME gate, not a parallel path, so a lead converted from a reply still
 *  ends up with demoOutcome = "Qualified" recorded on it. */
export async function convertReply(leadId: string): Promise<ConvertReplyResult> {
  if (!hasDb()) {
    return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to convert leads." };
  }
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot convert leads." };

  const db = getDb();

  const outcomeRes = await setDemoOutcome(leadId, { outcome: "Qualified" });
  if (!outcomeRes.ok) return { ok: false, error: outcomeRes.error };

  // setDemoOutcome doesn't return the opportunity id, so look up the one it just created.
  const [opp] = await db
    .select({ id: opportunities.id })
    .from(opportunities)
    .where(eq(opportunities.leadId, leadId))
    .orderBy(desc(opportunities.createdAt))
    .limit(1);
  if (!opp) return { ok: false, error: "Marked Qualified, but couldn't find the resulting opportunity." };

  await logAudit(db, {
    actorId: u.id,
    action: "lead.converted",
    entityType: "opportunity",
    entityId: opp.id,
    summary: "Converted lead to opportunity from a reply",
  });

  await notifyIntegrations((integration) => integration.pauseOutreach?.(db, leadId));

  revalidatePath("/o/replies");
  revalidatePath("/o");
  revalidatePath("/d/opportunities");
  return { ok: true, opportunityId: opp.id };
}

"use server";
/* Per-user record-detail-page card layout override (configurator mode) — a top-level actions file,
   same reasoning as app/actions/list-column-prefs.ts: this preference isn't scoped to either mode,
   any signed-in user sets their own for Lead (Outreach) or Account/Contact/Opportunity (Deals). The
   org-wide default an admin sets (app/o/admin/actions.ts's saveOrgRecordLayoutAction) still applies
   to anyone who hasn't set their own override — see lib/record-layout/resolve.ts. */
import { revalidatePath } from "next/cache";
import { hasDb, getDb } from "@/lib/db/client";
import { getCurrentUser } from "@/lib/auth/dal";
import { updateRecordLayoutPrefs, clearRecordLayoutPrefs } from "@/lib/db/record-layout-prefs";
import type { LayoutEntry, RecordLayoutEntity } from "@/lib/record-layout/types";

type Result = { ok: true; message?: string } | { ok: false; error: string };

const REVALIDATE_PATH: Record<RecordLayoutEntity, string> = {
  lead: "/o/leads",
  account: "/d/accounts",
  contact: "/d/contacts",
  opportunity: "/d/opportunities",
};

/** Not admin-gated — any signed-in user (including Read-only) may lay out their own record view;
 *  this changes nothing about what data they can see or write, only how it's arranged for them. */
export async function saveRecordLayoutPrefs(entity: RecordLayoutEntity, layout: LayoutEntry[]): Promise<Result> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to save your layout." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };

  await updateRecordLayoutPrefs(getDb(), u.id, entity, layout);
  revalidatePath(REVALIDATE_PATH[entity]);
  return { ok: true, message: "Layout saved." };
}

export async function resetRecordLayoutPrefs(entity: RecordLayoutEntity): Promise<Result> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to reset your layout." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };

  await clearRecordLayoutPrefs(getDb(), u.id, entity);
  revalidatePath(REVALIDATE_PATH[entity]);
  return { ok: true, message: "Back to the workspace default." };
}

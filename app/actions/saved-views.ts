"use server";
/* Saved Views (M158) — same "not admin-gated, works for all four entities" shape as
   list-column-prefs.ts, plus ownership checks: any signed-in Member+ can create a private view,
   only Manager/Admin can mark one `shared` (checked here, not just hidden client-side), and
   editing/deleting is creator-or-Manager+ via lib/auth/rbac.ts's canEditRecord — same rule this
   codebase already uses for "can this user touch a record they don't own". */
import { revalidatePath } from "next/cache";
import { hasDb, getDb } from "@/lib/db/client";
import { getCurrentUser } from "@/lib/auth/dal";
import { canEditRecord, canEditAny } from "@/lib/auth/rbac";
import { createSavedView, updateSavedView, deleteSavedView, getSavedViewOwner } from "@/lib/db/saved-views";
import type { RecordLayoutEntity } from "@/lib/record-layout/types";

type Result = { ok: true; id?: string } | { ok: false; error: string };

const REVALIDATE_PATH: Record<RecordLayoutEntity, string> = {
  lead: "/o/leads",
  account: "/d/accounts",
  contact: "/d/contacts",
  opportunity: "/d/opportunities",
};

export async function createSavedViewAction(
  entity: RecordLayoutEntity,
  input: { name: string; conditions: unknown; columns: string[]; shared: boolean }
): Promise<Result> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to save views." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  const shared = input.shared && canEditAny(u.role); // Member can only ever create a private view

  try {
    const row = await createSavedView(getDb(), entity, { ...input, shared }, u.id);
    revalidatePath(REVALIDATE_PATH[entity]);
    return { ok: true, id: row.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not save the view." };
  }
}

export async function updateSavedViewAction(
  entity: RecordLayoutEntity,
  id: string,
  input: { name?: string; conditions?: unknown; columns?: string[]; shared?: boolean }
): Promise<Result> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to save views." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  const db = getDb();
  const existing = await getSavedViewOwner(db, id);
  if (!existing) return { ok: false, error: "View not found." };
  if (!canEditRecord(u.role, u.id, existing.createdBy)) return { ok: false, error: "You can't edit someone else's view." };
  const shared = input.shared !== undefined ? input.shared && canEditAny(u.role) : undefined;

  try {
    await updateSavedView(db, id, entity, { ...input, shared });
    revalidatePath(REVALIDATE_PATH[entity]);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not update the view." };
  }
}

export async function deleteSavedViewAction(entity: RecordLayoutEntity, id: string): Promise<Result> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to manage views." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  const db = getDb();
  const existing = await getSavedViewOwner(db, id);
  if (!existing) return { ok: true }; // already gone

  if (!canEditRecord(u.role, u.id, existing.createdBy)) return { ok: false, error: "You can't delete someone else's view." };
  await deleteSavedView(db, id);
  revalidatePath(REVALIDATE_PATH[entity]);
  return { ok: true };
}

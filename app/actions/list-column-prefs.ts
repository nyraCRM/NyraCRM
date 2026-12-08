"use server";
/* Per-user list-view column picker (Leads/Contacts/Accounts/Opportunities) — a new top-level
   actions file rather than folded into app/o/leads/actions.ts or app/d/actions.ts, since this one
   preference isn't scoped to either mode: any signed-in user sets their own, for any of the four
   list views, regardless of which side of the app they're on. */
import { revalidatePath } from "next/cache";
import { hasDb, getDb } from "@/lib/db/client";
import { getCurrentUser } from "@/lib/auth/dal";
import { updateListColumnPrefs, type ListEntity } from "@/lib/db/user-prefs-write";

type Result = { ok: true } | { ok: false; error: string };

const REVALIDATE_PATH: Record<ListEntity, string> = {
  leads: "/o/leads",
  contacts: "/d/contacts",
  accounts: "/d/accounts",
  opportunities: "/d/opportunities",
};

/** Not admin-gated — any signed-in user (including Read-only) may choose their own columns; this
 *  changes nothing about what data they can see or write, only how it's laid out for them. */
export async function saveListColumnPrefs(entity: ListEntity, columns: string[]): Promise<Result> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to save column preferences." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };

  await updateListColumnPrefs(getDb(), u.id, entity, columns);
  revalidatePath(REVALIDATE_PATH[entity]);
  return { ok: true };
}

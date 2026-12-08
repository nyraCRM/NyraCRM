"use server";
/* Settings page server actions. Currently just the one write this page has ever had — the rest of
   /o/settings (Connections, Team, other Preferences rows) is still presentational, see that
   file's own header comment. isAdmin() inline check, not requireAdmin() — this page isn't under
   /admin, so a non-admin visiting it should see an inline "you can't change this," not get
   redirected away from a page they're allowed to view. */
import { revalidatePath } from "next/cache";
import { hasDb, getDb } from "@/lib/db/client";
import { getCurrentUser } from "@/lib/auth/dal";
import { isAdmin } from "@/lib/auth/rbac";
import { setDefaultCurrency, CURRENCIES, setFiscalYearStartMonth, setClosedWonEditorUserId } from "@/lib/db/org-settings";
import { setUserNotificationPrefs, type NotificationPrefsMap } from "@/lib/db/notification-prefs";
import { listActiveUsers } from "@/lib/auth/users";
import { logAudit } from "@/lib/audit";

export type Result = { ok: true; message?: string } | { ok: false; error: string };

export async function setDefaultCurrencyAction(code: string): Promise<Result> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database to change this." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!isAdmin(u.role)) return { ok: false, error: "Only an Admin can change the workspace currency." };
  if (!CURRENCIES.some((c) => c.code === code)) return { ok: false, error: "Unknown currency." };
  try {
    const db = getDb();
    await setDefaultCurrency(db, code, u.id);
    await logAudit(db, { actorId: u.id, action: "org_settings.currency_changed", entityType: "org_settings", entityId: "default_currency", summary: `Changed workspace default currency to ${code}` });
    // A genuinely global setting — every money() call site across the app reads it fresh per
    // request, so the whole app (not just this page) needs to stop serving stale cached renders.
    revalidatePath("/", "layout");
    return { ok: true, message: "Currency updated." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to update currency." };
  }
}

/** M167 — drives the Deals dashboard's QTD/FYTD Closed ARR split (lib/data/deals.ts's
 *  getClosedArrSummary). Same admin-only, apply-immediately shape as setDefaultCurrencyAction. */
export async function setFiscalYearStartMonthAction(month: number): Promise<Result> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database to change this." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!isAdmin(u.role)) return { ok: false, error: "Only an Admin can change the fiscal year." };
  if (!Number.isInteger(month) || month < 1 || month > 12) return { ok: false, error: "Invalid month." };
  try {
    const db = getDb();
    await setFiscalYearStartMonth(db, month, u.id);
    await logAudit(db, { actorId: u.id, action: "org_settings.fiscal_year_start_month_changed", entityType: "org_settings", entityId: "fiscal_year_start_month", summary: `Changed workspace fiscal year start month to ${month}` });
    revalidatePath("/", "layout");
    return { ok: true, message: "Fiscal year updated." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to update fiscal year." };
  }
}

/** M168 — Sachin/Rakesh review item 15: once an opportunity is Closed Won, only this ONE named
 *  user may edit it (checked in app/d/actions.ts's beginBubbleEdit + updateOpportunityStage's
 *  reopen gate). `userId: null` clears the lock back to Admin-only. */
export async function setClosedWonEditorUserIdAction(userId: string | null): Promise<Result> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database to change this." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!isAdmin(u.role)) return { ok: false, error: "Only an Admin can change the Closed Won editor." };
  try {
    const db = getDb();
    if (userId) {
      const activeUsers = await listActiveUsers(db);
      if (!activeUsers.some((a) => a.id === userId)) return { ok: false, error: "Unknown user." };
    }
    await setClosedWonEditorUserId(db, userId, u.id);
    await logAudit(db, { actorId: u.id, action: "org_settings.closed_won_editor_changed", entityType: "org_settings", entityId: "closed_won_editor_user_id", summary: userId ? `Set Closed Won editor to user ${userId}` : "Cleared Closed Won editor (Admin-only)" });
    revalidatePath("/", "layout");
    return { ok: true, message: "Closed Won editor updated." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to update Closed Won editor." };
  }
}

/** Any signed-in user, own row only — no isAdmin check, unlike every other action in this file.
 *  Writes an explicit override for every type/channel passed in draft (NotificationPrefsSetting
 *  always sends the full 4x2 grid, so this never leaves a stale partial override behind). */
export async function setMyNotificationPrefsAction(prefs: NotificationPrefsMap): Promise<Result> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database to change this." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  try {
    const db = getDb();
    await setUserNotificationPrefs(db, u.id, prefs);
    revalidatePath("/o/settings");
    return { ok: true, message: "Notification preferences updated." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to update notification preferences." };
  }
}

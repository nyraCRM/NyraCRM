"use server";
/* Notification bell reads/writes — a top-level actions file (not app/o/leads/actions.ts or
   app/d/actions.ts) since notifications span both modes, same reasoning list-column-prefs.ts
   already gives for living here. The actual notification-creation calls
   (notifyOwnerAssigned) live inline in the write paths that trigger them — this file is only
   the bell's own read/mark-read surface. */
import { hasDb, getDb } from "@/lib/db/client";
import { getCurrentUser } from "@/lib/auth/dal";
import { listNotifications, unreadNotificationCount, markNotificationRead, markAllNotificationsRead, type NotificationView } from "@/lib/db/notifications";

export type NotificationsPanelData = { notifications: NotificationView[]; unreadCount: number };

export async function getMyNotifications(): Promise<NotificationsPanelData> {
  if (!hasDb()) return { notifications: [], unreadCount: 0 };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { notifications: [], unreadCount: 0 };
  const db = getDb();
  const [notifs, unreadCount] = await Promise.all([listNotifications(db, u.id), unreadNotificationCount(db, u.id)]);
  return { notifications: notifs, unreadCount };
}

export async function markNotificationReadAction(id: string): Promise<void> {
  if (!hasDb()) return;
  const u = await getCurrentUser().catch(() => null);
  if (!u) return;
  await markNotificationRead(getDb(), id, u.id);
}

export async function markAllNotificationsReadAction(): Promise<void> {
  if (!hasDb()) return;
  const u = await getCurrentUser().catch(() => null);
  if (!u) return;
  await markAllNotificationsRead(getDb(), u.id);
}

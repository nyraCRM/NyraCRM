/* Notification preferences — org-wide defaults (admin console) + per-user overrides. Direct ask,
   after lib/db/notifications.ts's own header explicitly said not to build a generic
   preference/config layer preemptively — a third notification type was supposed to be the signal
   to reconsider that, and the user has now asked for exactly this, so it earns its keep here
   rather than in that file.

   Three-tier resolution, cheapest-to-most-generic: a user's own override
   (users.notificationPrefs) → the org-wide default (org_settings, the same generic key/value
   store getDefaultCurrency/setDefaultCurrency already use, lib/db/org-settings.ts) → a hardcoded
   FALLBACK. An untouched workspace/user resolves to FALLBACK for everything, which matches this
   app's actual behavior before this feature existed (every notification fired unconditionally,
   no email ever sent) — so shipping this can't silently change anyone's existing notifications
   until an admin or user actually opens the new settings and changes something. */
import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { orgSettings, users } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type NotificationType = "owner_assigned" | "workflow_rule" | "sms_received" | "mail_received" | "approval";
export type NotificationChannel = "inApp" | "email";
export type NotificationChannelPrefs = { inApp?: boolean; email?: boolean };
export type NotificationPrefsMap = Partial<Record<NotificationType, NotificationChannelPrefs>>;

/** Ordered for display — admin defaults table and the user settings section both iterate this
 *  instead of `Object.keys(FALLBACK)`, so the row order is deliberate, not object-key order. */
export const NOTIFICATION_TYPES: { value: NotificationType; label: string; description: string }[] = [
  { value: "owner_assigned", label: "Ownership reassigned", description: "A lead, account, or opportunity is (re)assigned to you." },
  { value: "workflow_rule", label: "Workflow rule", description: "An admin-configured workflow rule notifies you." },
  { value: "sms_received", label: "Text message received", description: "A lead texts back and the reply is matched to them." },
  { value: "approval", label: "Approvals", description: "A deal needs your sign-off, or a request you submitted was approved or rejected." },
];

const DEFAULTS_KEY = "notification_defaults";

// Hardcoded fallback when neither an org default nor a user override exists. in-app: on
// everywhere, matching this app's actual pre-existing behavior (every notification fired
// unconditionally). email: off everywhere — this app has never sent outbound email before,
// opt-in is the safer default than silently start emailing everyone the moment this ships.
const FALLBACK: Record<NotificationType, Required<NotificationChannelPrefs>> = {
  owner_assigned: { inApp: true, email: false },
  workflow_rule: { inApp: true, email: false },
  sms_received: { inApp: true, email: false },
  mail_received: { inApp: true, email: false },
  // A blocked deal is the one notification worth chasing someone off-app for, but email stays
  // opt-in like every other type — see this block's own comment.
  approval: { inApp: true, email: false },
};

/** Org-wide defaults, admin console → Notifications. Degrades to {} (meaning "fall through to
 *  FALLBACK for everything") on a missing org_settings row, a missing table (migration not
 *  applied yet), or a malformed/legacy JSON value — same defensive posture as
 *  getDefaultCurrency's own try/catch, plus a JSON.parse-specific guard that getter doesn't need
 *  (its value is a plain string, not JSON). */
export async function getNotificationDefaults(db: AnyPgDb): Promise<NotificationPrefsMap> {
  try {
    const [row] = await db.select({ value: orgSettings.value }).from(orgSettings).where(eq(orgSettings.key, DEFAULTS_KEY)).limit(1);
    if (!row) return {};
    return JSON.parse(row.value) as NotificationPrefsMap;
  } catch {
    return {};
  }
}

export async function setNotificationDefaults(db: AnyPgDb, defaults: NotificationPrefsMap, actorId: string | null): Promise<void> {
  const value = JSON.stringify(defaults);
  await db
    .insert(orgSettings)
    .values({ key: DEFAULTS_KEY, value, updatedBy: actorId })
    .onConflictDoUpdate({ target: orgSettings.key, set: { value, updatedAt: new Date(), updatedBy: actorId } });
}

/** A signed-in user's own overrides — separate from getNotificationDefaults since callers
 *  (insertNotification's gating, the settings page) need both independently, and only the
 *  settings page needs both at once. */
export async function getUserNotificationPrefs(db: AnyPgDb, userId: string): Promise<NotificationPrefsMap> {
  try {
    const [row] = await db.select({ notificationPrefs: users.notificationPrefs }).from(users).where(eq(users.id, userId)).limit(1);
    return (row?.notificationPrefs as NotificationPrefsMap | null) ?? {};
  } catch {
    return {};
  }
}

export async function setUserNotificationPrefs(db: AnyPgDb, userId: string, prefs: NotificationPrefsMap): Promise<void> {
  await db.update(users).set({ notificationPrefs: prefs }).where(eq(users.id, userId));
}

/** Pure, side-effect-free — the actual three-way resolution, kept separate from the DB reads
 *  above so it's trivially unit-testable (db-selftest.ts) without a real DB round trip for the
 *  logic itself. `undefined` at each tier (not just falsy) is the "not set here, check the next
 *  tier" signal, so an explicit `false` override is distinguishable from "never configured". */
export function resolveNotificationPref(
  userPrefs: NotificationPrefsMap,
  orgDefaults: NotificationPrefsMap,
  type: NotificationType,
  channel: NotificationChannel
): boolean {
  const userValue = userPrefs[type]?.[channel];
  if (userValue !== undefined) return userValue;
  const orgValue = orgDefaults[type]?.[channel];
  if (orgValue !== undefined) return orgValue;
  return FALLBACK[type][channel];
}

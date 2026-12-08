/* In-app notifications (bell icon) — two types so far: ownership (re)assignment, and a workflow
   rule firing (lib/db/workflow-rules.ts). Considered a generic event-bus (log any interesting
   write, fan out to subscribers) and rejected it: this app's writes span leads-write.ts,
   deals-write.ts, and half a dozen server-action files, and a real bus would mean touching all of
   them just to plumb events through, plus inventing a subscription/preference model nobody's
   asked for. Both types here are called directly from the specific write paths that produce them
   (OwnerCell's single-account reassign + M118's four bulk-owner actions; updateOpportunityStage +
   setDemoOutcome for workflow rules) instead of listening for generic "something changed" events.
   Extend the same way if a third notification type earns its keep later; don't build the generic
   bus preemptively. */
import { eq, and, desc, count } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { notifications, users } from "./schema";
import { getNotificationDefaults, getUserNotificationPrefs, resolveNotificationPref, type NotificationType } from "./notification-prefs";
import { emailConfigured, sendEmail } from "../email/client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type NotificationEntityType = "lead" | "account" | "contact" | "opportunity";

export type NotificationView = {
  id: string;
  type: string;
  title: string;
  href: string;
  read: boolean;
  createdAt: Date;
};

type NotifyInput = { recipientId: string; actorId: string | null; entityType: NotificationEntityType; entityId: string; title: string; href: string };

/** Shared insert, never thrown into the caller's write path — a notification is a side channel,
 *  not something that should roll back a real write if it fails (mirrors logAudit's own "must
 *  never break the primary write" convention, lib/audit.ts). No-ops when the recipient is the
 *  actor themselves — a change you made yourself isn't news to you, for either notification type.
 *
 *  Gated on the recipient's resolved notification-prefs.ts channel preferences. Preference
 *  resolution has its own try/catch defaulting to "allowed" on any error (missing table, bad
 *  JSON) — this must never suppress a notification that fired unconditionally before the
 *  preference system existed. */
async function insertNotification(db: AnyPgDb, type: NotificationType, input: NotifyInput): Promise<void> {
  if (input.recipientId === input.actorId) return;

  let allowInApp = true;
  let allowEmail = false;
  try {
    const [orgDefaults, userPrefs] = await Promise.all([getNotificationDefaults(db), getUserNotificationPrefs(db, input.recipientId)]);
    allowInApp = resolveNotificationPref(userPrefs, orgDefaults, type, "inApp");
    allowEmail = resolveNotificationPref(userPrefs, orgDefaults, type, "email");
  } catch {
    /* preference resolution must never suppress a notification — default to allowed */
  }

  if (allowInApp) {
    try {
      await db.insert(notifications).values({
        recipientId: input.recipientId,
        actorId: input.actorId,
        type,
        entityType: input.entityType,
        entityId: input.entityId,
        title: input.title,
        href: input.href,
      });
    } catch {
      /* a failed notification insert must never break the write that triggered it */
    }
  }

  if (allowEmail && emailConfigured()) {
    try {
      const [recipient] = await db.select({ email: users.email }).from(users).where(eq(users.id, input.recipientId)).limit(1);
      if (recipient?.email) {
        const link = `${process.env.APP_BASE_URL ?? ""}${input.href}`;
        await sendEmail(recipient.email, input.title, `<p>${input.title}</p><p><a href="${link}">View in GTM Engine</a></p>`);
      }
    } catch {
      /* email is best-effort — never breaks the write that triggered it */
    }
  }
}

export async function notifyOwnerAssigned(db: AnyPgDb, input: NotifyInput): Promise<void> {
  return insertNotification(db, "owner_assigned", input);
}

/** lib/db/workflow-rules.ts's runWorkflowRules() is the only caller — see that file for the
 *  admin-configured "when [entity] reaches [status], notify the owner" rules this fires for. */
export async function notifyWorkflowTriggered(db: AnyPgDb, input: NotifyInput): Promise<void> {
  return insertNotification(db, "workflow_rule", input);
}

/** Third type (direct ask) — lib/twilio/ingest.ts's ingestInboundSms() and lib/telnyx/ingest.ts's
 *  ingestInboundTelnyxSms() are the callers, only when the inbound text matched an existing Lead
 *  (no lead, no owner, nothing to notify). */
export async function notifySmsReceived(db: AnyPgDb, input: NotifyInput): Promise<void> {
  return insertNotification(db, "sms_received", input);
}

/** Fifth type (M172) — an approval needs a decision, or one you submitted was decided. Callers
 *  are app/d/actions.ts's updateOpportunityStage (fanned out to every Manager/Admin) and the
 *  approve/reject/recall actions (back to the submitter). */
export async function notifyApproval(db: AnyPgDb, input: NotifyInput): Promise<void> {
  return insertNotification(db, "approval", input);
}

/** Everyone who may decide a request: any active Manager or Admin (the configured policy — see
 *  lib/db/approvals.ts's header). Returns ids only; the caller fans notifications out. */
export async function listApproverIds(db: AnyPgDb): Promise<string[]> {
  const rows = await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(eq(users.active, true));
  return rows.filter((u: { role: string }) => u.role === "Manager" || u.role === "Admin").map((u: { id: string }) => u.id);
}

/** Most recent notifications for `userId`, newest first. Degrades to [] instead of throwing if
 *  the notifications table doesn't exist yet (migration 0030 not applied) — same pattern
 *  lib/db/custom-fields.ts's listFieldDefs already uses for a missing table. */
export async function listNotifications(db: AnyPgDb, userId: string, limit = 20): Promise<NotificationView[]> {
  try {
    const rows = await db
      .select({ id: notifications.id, type: notifications.type, title: notifications.title, href: notifications.href, read: notifications.read, createdAt: notifications.createdAt })
      .from(notifications)
      .where(eq(notifications.recipientId, userId))
      .orderBy(desc(notifications.createdAt))
      .limit(limit);
    return rows;
  } catch {
    return [];
  }
}

export async function unreadNotificationCount(db: AnyPgDb, userId: string): Promise<number> {
  try {
    const [row] = await db
      .select({ n: count() })
      .from(notifications)
      .where(and(eq(notifications.recipientId, userId), eq(notifications.read, false)));
    return row?.n ?? 0;
  } catch {
    return 0;
  }
}

/** Scoped to `userId` so one user can never mark (or even discover the existence of) another
 *  user's notification by guessing an id. */
export async function markNotificationRead(db: AnyPgDb, id: string, userId: string): Promise<void> {
  await db.update(notifications).set({ read: true }).where(and(eq(notifications.id, id), eq(notifications.recipientId, userId)));
}

export async function markAllNotificationsRead(db: AnyPgDb, userId: string): Promise<void> {
  await db.update(notifications).set({ read: true }).where(and(eq(notifications.recipientId, userId), eq(notifications.read, false)));
}

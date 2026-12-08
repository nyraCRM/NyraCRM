import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import NotificationDefaultsAdmin from "@/components/admin/NotificationDefaultsAdmin";
import { authEnabled } from "@/lib/auth/config";
import { requireAdmin } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { getNotificationDefaults } from "@/lib/db/notification-prefs";

export const metadata = { title: "Admin · Notifications — Nyra" };
export const dynamic = "force-dynamic";

export default async function AdminNotificationsPage() {
  if (!authEnabled()) {
    return (
      <>
        <Hero
          eyebrow={<>Notifications <Sep /> defaults</>}
          lead="Workspace-wide"
          res="notification defaults."
          stats="Available once the workspace is in production mode."
        />
        <div style={{ height: 20 }} />
        <div className="note">
          <Icon name="sparkles" />
          <span>
            The admin console is live in <b>production mode</b> only. Connect a database and set{" "}
            <code>SESSION_SECRET</code>, then sign in — notification defaults appear here.
          </span>
        </div>
      </>
    );
  }

  await requireAdmin();
  const db = getDb();
  const defaults = await getNotificationDefaults(db);

  return (
    <>
      <Hero
        eyebrow={<>Notifications <Sep /> defaults</>}
        lead="Set the workspace"
        res="default."
        stats="Every user starts here. Anyone can still override a row for themselves from their own Settings page."
      />
      <div style={{ height: 18 }} />
      <NotificationDefaultsAdmin defaults={defaults} />
    </>
  );
}

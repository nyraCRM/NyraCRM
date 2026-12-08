"use client";
/* /o/settings' "Notifications" card — any signed-in user, own row only (not admin-gated, unlike
   the sibling settings on this page, which is why this is its own card rather than a .kv row in
   Preferences — a 4x2 checkbox grid doesn't fit that single-line key/value pattern). Same
   effective-value-first-then-override approach as NotificationDefaultsAdmin.tsx: checkboxes
   start from what the user actually gets today (their own override if set, else the org default,
   else the hardcoded fallback) and saving writes an explicit override for every row. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setMyNotificationPrefsAction } from "@/app/o/settings/actions";
import { NOTIFICATION_TYPES, resolveNotificationPref, type NotificationPrefsMap, type NotificationChannel } from "@/lib/db/notification-prefs";

export default function NotificationPrefsSetting({ userPrefs, orgDefaults }: { userPrefs: NotificationPrefsMap; orgDefaults: NotificationPrefsMap }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [draft, setDraft] = useState<NotificationPrefsMap>(() => {
    const init: NotificationPrefsMap = {};
    for (const t of NOTIFICATION_TYPES) {
      init[t.value] = {
        inApp: resolveNotificationPref(userPrefs, orgDefaults, t.value, "inApp"),
        email: resolveNotificationPref(userPrefs, orgDefaults, t.value, "email"),
      };
    }
    return init;
  });

  function toggle(type: (typeof NOTIFICATION_TYPES)[number]["value"], channel: NotificationChannel) {
    setDraft((prev) => ({ ...prev, [type]: { ...prev[type], [channel]: !prev[type]?.[channel] } }));
  }

  function save() {
    setMsg(null);
    start(async () => {
      const r = await setMyNotificationPrefsAction(draft);
      setMsg({ ok: r.ok, text: r.ok ? r.message ?? "Saved." : r.error });
      if (r.ok) router.refresh();
    });
  }

  return (
    <div className="card">
      <div className="card-h">
        <h3>Notifications</h3>
        <button type="button" className="pillbtn dark" disabled={pending} onClick={save}>{pending ? "Saving…" : "Save changes"}</button>
      </div>
      <div style={{ padding: "0 18px 4px", fontSize: 12, color: "var(--t55)" }}>
        Your own overrides. Anything left at the workspace default updates automatically if an admin changes it.
      </div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginTop: 8 }}>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--t55)", fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.05em" }}>
              <th style={{ padding: "10px 18px" }}>Notification</th>
              <th style={{ padding: "10px 12px", textAlign: "center" }}>In-app</th>
              <th style={{ padding: "10px 12px", textAlign: "center" }}>Email</th>
            </tr>
          </thead>
          <tbody>
            {NOTIFICATION_TYPES.map((t) => (
              <tr key={t.value} style={{ borderTop: "1px solid var(--hair)" }}>
                <td style={{ padding: "11px 18px" }}>
                  <div style={{ fontWeight: 600 }}>{t.label}</div>
                  <div style={{ fontSize: 11.5, color: "var(--t55)", marginTop: 2 }}>{t.description}</div>
                </td>
                <td style={{ padding: "11px 12px", textAlign: "center" }}>
                  <input type="checkbox" aria-label={`${t.label} — in-app`} checked={draft[t.value]?.inApp ?? false} disabled={pending} onChange={() => toggle(t.value, "inApp")} />
                </td>
                <td style={{ padding: "11px 12px", textAlign: "center" }}>
                  <input type="checkbox" aria-label={`${t.label} — email`} checked={draft[t.value]?.email ?? false} disabled={pending} onChange={() => toggle(t.value, "email")} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {msg && (
        <div role="status" aria-live="polite" style={{ margin: "10px 18px 14px", fontSize: 12, color: msg.ok ? "var(--mint)" : "var(--red)" }}>
          {msg.text}
        </div>
      )}
    </div>
  );
}

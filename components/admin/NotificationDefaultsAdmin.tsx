"use client";
/* Admin console → Notifications. One table, rows = notification types, columns = in-app/email —
   edits are local until "Save changes", then written together as one JSON blob (org_settings,
   see lib/db/notification-prefs.ts). Checkboxes start from the *effective* default (an unset row
   still shows what a user would actually get, via resolveNotificationPref's own fallback chain)
   so the table never shows a false "everything unchecked" for a brand-new workspace. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setNotificationDefaultsAction } from "@/app/admin/actions";
import { NOTIFICATION_TYPES, resolveNotificationPref, type NotificationPrefsMap, type NotificationChannel } from "@/lib/db/notification-prefs";

export default function NotificationDefaultsAdmin({ defaults }: { defaults: NotificationPrefsMap }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [draft, setDraft] = useState<NotificationPrefsMap>(() => {
    const init: NotificationPrefsMap = {};
    for (const t of NOTIFICATION_TYPES) {
      init[t.value] = {
        inApp: resolveNotificationPref({}, defaults, t.value, "inApp"),
        email: resolveNotificationPref({}, defaults, t.value, "email"),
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
      const r = await setNotificationDefaultsAction(draft);
      setMsg({ ok: r.ok, text: r.ok ? r.message ?? "Saved." : r.error });
      if (r.ok) router.refresh();
    });
  }

  return (
    <div className="card">
      <div className="card-h">
        <h3>Notification defaults</h3>
        <button className="pillbtn dark" disabled={pending} onClick={save}>{pending ? "Saving…" : "Save changes"}</button>
      </div>

      {msg && (
        <div
          role="status"
          aria-live="polite"
          style={{
            margin: "12px 18px 0",
            fontSize: 12,
            color: msg.ok ? "var(--mint)" : "var(--red)",
            background: `color-mix(in srgb, ${msg.ok ? "var(--mint)" : "var(--red)"} 10%, transparent)`,
            border: `1px solid color-mix(in srgb, ${msg.ok ? "var(--mint)" : "var(--red)"} 30%, transparent)`,
            borderRadius: "var(--r-md)",
            padding: "8px 11px",
          }}
        >
          {msg.text}
        </div>
      )}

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
                  <input
                    type="checkbox"
                    aria-label={`${t.label} — in-app`}
                    checked={draft[t.value]?.inApp ?? false}
                    disabled={pending}
                    onChange={() => toggle(t.value, "inApp")}
                  />
                </td>
                <td style={{ padding: "11px 12px", textAlign: "center" }}>
                  <input
                    type="checkbox"
                    aria-label={`${t.label} — email`}
                    checked={draft[t.value]?.email ?? false}
                    disabled={pending}
                    onChange={() => toggle(t.value, "email")}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

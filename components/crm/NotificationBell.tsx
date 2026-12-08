"use client";
/* Topbar notification bell — replaces AppShell's old hardcoded "9+" placeholder badge. Portal-
   rendered into document.body with `fixed` coordinates from the trigger's own
   getBoundingClientRect(), same convention AccountMenu.tsx and ColumnPicker.tsx already use (a
   nested position:absolute dropdown here would get clipped by the topbar's own layout — see
   AccountMenu's own header comment for the real bug that pattern was built to avoid).

   Polls every 60s so the badge count stays reasonably fresh across users' actions without a real
   push channel — this is a CRM dashboard, not a chat app; a minute of staleness on "you were
   assigned a lead" is a non-issue. Also refetches on open, so clicking the bell always shows the
   truth even between polls. */
import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Icon } from "./icons";
import { getMyNotifications, markNotificationReadAction, markAllNotificationsReadAction, type NotificationsPanelData } from "@/app/actions/notifications";

const POLL_MS = 60_000;

function timeAgo(d: Date): string {
  const s = Math.max(0, (Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export default function NotificationBell() {
  const router = useRouter();
  const [data, setData] = useState<NotificationsPanelData>({ notifications: [], unreadCount: 0 });
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ right: number; top: number } | null>(null);
  const [pending, start] = useTransition();
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  function refresh() {
    getMyNotifications()
      .then(setData)
      .catch(() => {});
  }

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, POLL_MS);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!open) return;
    function onDocMouseDown(e: MouseEvent) {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function toggleOpen() {
    if (open) {
      setOpen(false);
      return;
    }
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    setCoords({ right: Math.max(12, Math.min(window.innerWidth - r.right, window.innerWidth - 352)),
      top: r.bottom + 8 });
    setOpen(true);
    refresh();
  }

  function openNotification(n: NotificationsPanelData["notifications"][number]) {
    setOpen(false);
    if (!n.read) {
      // Optimistic — the panel is closing anyway, no need to wait on the round-trip before
      // navigating to the linked record.
      setData((d) => ({ notifications: d.notifications.map((x) => (x.id === n.id ? { ...x, read: true } : x)), unreadCount: Math.max(0, d.unreadCount - 1) }));
      start(() => markNotificationReadAction(n.id));
    }
    router.push(n.href);
  }

  function markAllRead() {
    setData((d) => ({ notifications: d.notifications.map((x) => ({ ...x, read: true })), unreadCount: 0 }));
    start(() => markAllNotificationsReadAction());
  }

  const panel =
    open &&
    coords &&
    createPortal(
      <div
        ref={panelRef}
        style={{
          position: "fixed",
          right: coords.right,
          top: coords.top,
          width: "min(340px, calc(100vw - 24px))",
          maxHeight: 420,
          display: "flex",
          flexDirection: "column",
          background: "var(--card)",
          border: "1px solid var(--border)",
          borderRadius: "var(--r-md)",
          boxShadow: "var(--shadow-lg)",
          zIndex: 200,
          overflow: "hidden",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "11px 14px", borderBottom: "1px solid var(--hair)" }}>
          <span style={{ fontWeight: 650, fontSize: 13 }}>Notifications</span>
          {data.unreadCount > 0 && (
            <button
              type="button"
              onClick={markAllRead}
              disabled={pending}
              style={{ background: "none", border: "none", color: "var(--p)", fontSize: 11.5, fontWeight: 600, cursor: "pointer", padding: 0 }}
            >
              Mark all read
            </button>
          )}
        </div>
        <div style={{ overflowY: "auto" }}>
          {data.notifications.length === 0 && (
            <div style={{ padding: "24px 16px", textAlign: "center", color: "var(--t40)", fontSize: 12.5 }}>
              Nothing yet — you&rsquo;ll see it here when a record gets assigned to you.
            </div>
          )}
          {data.notifications.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => openNotification(n)}
              style={{
                display: "block", width: "100%", textAlign: "left", padding: "10px 14px",
                background: n.read ? "none" : "var(--soft)", border: "none", borderBottom: "1px solid var(--hair)", cursor: "pointer",
              }}
            >
              <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                {!n.read && <span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--p)", flexShrink: 0, marginTop: 5 }} />}
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, fontWeight: n.read ? 500 : 650, color: "var(--text)" }}>{n.title}</div>
                  <div style={{ fontSize: 10.5, color: "var(--t40)", marginTop: 2 }}>{timeAgo(n.createdAt)}</div>
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>,
      document.body
    );

  return (
    <div style={{ position: "relative" }}>
      <button ref={btnRef} className="tbtn" aria-label="Notifications" onClick={toggleOpen}>
        {data.unreadCount > 0 && <span className="badge9">{data.unreadCount > 9 ? "9+" : data.unreadCount}</span>}
        <Icon name="bell" />
      </button>
      {panel}
    </div>
  );
}

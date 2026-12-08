"use client";
/* Rendered via a portal into document.body — the previous nested position:absolute version
   rendered with correct position/size/opacity/z-index by every computed-style check yet was
   invisible in a real browser, a genuine ancestor-clipping/stacking bug, not a test-harness
   artifact. Positioned with `fixed` coordinates computed from the trigger button's own
   getBoundingClientRect() at open time instead. The "rail" variant opens upward (anchored to the
   trigger's bottom edge) since the avatar sits at the very bottom of the rail — opening downward
   pushed the menu below the viewport entirely, a real reported bug. */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Me = { id: string; name: string; email: string; role: string; image: string | null; demo?: boolean };

export default function AccountMenu({ variant = "topbar" }: { variant?: "topbar" | "footer" | "rail" }) {
  const [me, setMe] = useState<Me | null>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ left?: number; right?: number; top?: number; bottom?: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d) => alive && setMe(d.user))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    function onDocMouseDown(e: MouseEvent) {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || menuRef.current?.contains(target)) return;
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
    if (variant === "footer") {
      setCoords({ left: r.left, bottom: window.innerHeight - r.top + 8 });
    } else if (variant === "rail") {
      // Opens upward, anchored to the trigger's own bottom edge — the avatar sits at the very
      // bottom of the rail, so opening downward (the old `top: r.top`) pushed the menu below the
      // viewport entirely. Same fix as RailPopover's align="bottom".
      setCoords({ left: r.right + 10, bottom: window.innerHeight - r.bottom });
    } else {
      setCoords({ right: window.innerWidth - r.right, top: r.bottom + 8 });
    }
    setOpen(true);
  }

  if (!me) return null;
  const initials = me.name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  const footer = variant === "footer";

  const menu =
    open &&
    coords &&
    createPortal(
      <div
        ref={menuRef}
        style={{
          position: "fixed",
          left: coords.left,
          right: coords.right,
          top: coords.top,
          bottom: coords.bottom,
          minWidth: 210,
          background: "var(--card)",
          border: "1px solid var(--border)",
          borderRadius: "var(--r-md)",
          boxShadow: "var(--shadow-lg)",
          padding: 12,
          zIndex: 200,
        }}
      >
        <div style={{ fontWeight: 600, fontSize: 12.5 }}>{me.name}</div>
        <div style={{ fontSize: 11, color: "var(--t55)", marginTop: 1 }}>{me.email}</div>
        <div style={{ fontSize: 10, color: "var(--t40)", marginTop: 4, textTransform: "uppercase", letterSpacing: "0.05em" }}>
          {me.role}
          {me.demo ? " · demo" : ""}
        </div>
        {!me.demo && (
          <form action="/api/auth/logout" method="post" style={{ marginTop: 10 }}>
            <button
              type="submit"
              style={{
                width: "100%", padding: "7px 10px", borderRadius: "var(--r-sm)",
                border: "1px solid var(--border)", background: "var(--soft)", color: "var(--text)",
                fontSize: 12, fontWeight: 600, cursor: "pointer",
              }}
            >
              Sign out
            </button>
          </form>
        )}
      </div>,
      document.body
    );

  if (variant === "rail") {
    return (
      <div style={{ position: "relative" }}>
        <button ref={btnRef} className="me" aria-label="Account" onClick={toggleOpen} style={{ border: "none" }}>
          {me.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={me.image} alt="" style={{ width: "100%", height: "100%", borderRadius: "50%", objectFit: "cover" }} />
          ) : (
            initials
          )}
        </button>
        {menu}
      </div>
    );
  }

  if (footer) {
    return (
      <div style={{ position: "relative", flex: 1, minWidth: 0 }}>
        <button
          ref={btnRef}
          onClick={toggleOpen}
          aria-label="Account"
          style={{ display: "flex", alignItems: "center", gap: 9, width: "100%", background: "none", border: "none", cursor: "pointer", padding: 0, textAlign: "left" }}
        >
          <span className="av">
            {me.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={me.image} alt="" style={{ width: "100%", height: "100%", borderRadius: "50%", objectFit: "cover" }} />
            ) : (
              initials
            )}
          </span>
          <div style={{ minWidth: 0 }}>
            <div className="nm" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{me.name}</div>
            <div className="rl">{me.role}{me.demo ? " · demo" : ""}</div>
          </div>
        </button>
        {menu}
      </div>
    );
  }

  return (
    <div style={{ position: "relative" }}>
      <button
        ref={btnRef}
        className="tbtn"
        aria-label="Account"
        onClick={toggleOpen}
        style={{ width: 34, height: 34, borderRadius: "50%", fontSize: 11, fontWeight: 700 }}
      >
        {me.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={me.image} alt="" style={{ width: "100%", height: "100%", borderRadius: "50%", objectFit: "cover" }} />
        ) : (
          initials
        )}
      </button>
      {menu}
    </div>
  );
}

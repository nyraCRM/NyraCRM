"use client";
/* Hover tooltip for icon rail triggers — portal-rendered into document.body. A CSS-only
   .rail-tip-wrap/.rail-tip nested inside .iconrail rendered with correct computed styles by every
   check yet was invisible in a real browser — the same ancestor-clipping/stacking issue that broke
   the old rail flyout panels (components/auth/AccountMenu.tsx's own comment has the full story).
   Tracked via mouseenter/mouseleave instead of pure :hover since a portal needs JS to know when to
   render at all.

   The wrapping <span> becomes a normal block-level flex item once it's a direct child of
   .iconrail's `display:flex` (blockification), sized to fit its single button child exactly — no
   visible layout change from today. */
import { useRef, useState } from "react";
import { createPortal } from "react-dom";

export default function RailTip({ label, children }: { label: string; children: React.ReactNode }) {
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);
  const ref = useRef<HTMLSpanElement>(null);

  function onEnter() {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    setCoords({ left: r.right + 10, top: r.top + r.height / 2 });
  }

  return (
    // title is a native-tooltip fallback — hovering the button (which has no title of its own)
    // shows the nearest ancestor's, i.e. this one. Belt-and-suspenders: if the custom portal
    // tooltip below ever fails to fire for some reason, the label is still available on hover
    // via the browser's own mechanism, which needs no JS at all.
    <span ref={ref} title={label} onMouseEnter={onEnter} onMouseLeave={() => setCoords(null)}>
      {children}
      {coords &&
        createPortal(
          <span
            style={{
              position: "fixed",
              left: coords.left,
              top: coords.top,
              transform: "translateY(-50%)",
              whiteSpace: "nowrap",
              background: "#0A0A14",
              color: "#fff",
              fontSize: 11,
              fontWeight: 600,
              padding: "5px 9px",
              borderRadius: "var(--r-sm)",
              boxShadow: "var(--shadow-lg)",
              zIndex: 200,
              pointerEvents: "none",
            }}
          >
            {label}
          </span>,
          document.body
        )}
    </span>
  );
}

"use client";
import { useId } from "react";

/* Icon path set — ported from the GTM Engine prototype. */
export const ICONS: Record<string, string> = {
  dashboard: '<path d="M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z"/>',
  pipeline: '<path d="M3 5h18M3 12h12M3 19h6"/>',
  building:
    '<path d="M4 21V4a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v17M15 9h4a1 1 0 0 1 1 1v11M8 7h2M8 11h2M8 15h2"/>',
  users:
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  check:
    '<path d="M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  mail: '<path d="M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><path d="m22 7-10 6L2 7"/>',
  bell: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
  phone:
    '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3-8.6A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.4-1.2a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>',
  calendar:
    '<path d="M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/>',
  note: '<path d="M4 4h16v12l-4 4H4z"/><path d="M15 20v-4h4"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h4"/>',
  box: '<path d="M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8"/>',
  receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1z"/><path d="M8 8h8M8 12h6"/>',
  star: '<path d="M12 2l3 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.9 21l1.2-6.8-5-4.9 6.9-1z"/>',
  arrowleft: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
  arrowright: '<path d="M5 12h14M12 5l7 7-7 7"/>',
  chev: '<path d="M9 18l6-6-6-6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  sparkles:
    '<path d="M12 3l1.9 4.6L18.5 9.5 13.9 11.4 12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
  link: '<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0-1.1-2.7H2a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H8a1.6 1.6 0 0 0 1-1.5V2a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V8a1.6 1.6 0 0 0 1.5 1H22a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>',
  send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  pause: '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
  play: '<path d="M7 5v14l11-7z"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  trash: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0-1 14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2L4 6"/><path d="M10 11v6M14 11v6"/>',
  columns: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>',
  grid: '<path d="M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z"/>',
  layers: '<path d="M12 2 2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>',
  target:
    '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  handshake:
    '<path d="m11 17 2 2a1 1 0 0 0 1.4 0l3.6-3.6M13 15l3 3M4 14l4-4 3 3M2 9l4-4 5 3M22 12l-3-3-4 4"/>',
  bolt: '<path d="M13 2 3 14h7l-1 8 10-12h-7z"/>',
  linkedin:
    '<rect x="2" y="9" width="4" height="12"/><circle cx="4" cy="4" r="2"/><path d="M10 9h4v2a3 3 0 0 1 3-2 4 4 0 0 1 4 4v7h-4v-6a1.5 1.5 0 0 0-3 0v6h-4z"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>',
  message:
    '<path d="M21 11.5a8.4 8.4 0 0 1-8.9 8.4 9 9 0 0 1-3.2-.6L3 21l1.7-5.1a8.4 8.4 0 0 1-.7-3.4A8.4 8.4 0 0 1 12.5 3a8.4 8.4 0 0 1 8.5 8.5z"/>',
  alert:
    '<path d="m21.7 18-8-14a2 2 0 0 0-3.5 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  // Below: field-type picker icons (Admin → Fields' Add Field wizard) — everything else in that
  // picker reuses an icon already defined above (calendar/clock/link/mail/phone/check/target).
  text: '<path d="M9 4h6M9 20h6M12 4v16"/>',
  hash: '<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/>',
  dollar: '<path d="M12 1v22"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  percent: '<path d="M19 5 5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01"/>',
};

export type IconName = keyof typeof ICONS;

export function Icon({
  name,
  className,
  style,
}: {
  name: IconName | string;
  className?: string;
  /** No intrinsic size (see this file's own dev-gotchas note) — pass width/height here for a
   *  one-off size instead of a CSS class, e.g. a small icon inside a type-picker card. */
  style?: React.CSSProperties;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
      dangerouslySetInnerHTML={{ __html: ICONS[name] ?? "" }}
    />
  );
}

/* Lemlist-style brand mark (stand-in — the real favicon host is network-blocked). */
export function LemlistMark({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      style={{ flexShrink: 0, borderRadius: 5 }}
    >
      <rect width="24" height="24" rx="6" fill="#2C2CE0" />
      <path
        d="M5.5 8.2 12 12.4l6.5-4.2"
        stroke="#fff"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect
        x="5.2"
        y="6.8"
        width="13.6"
        height="10.4"
        rx="2.4"
        stroke="#fff"
        strokeWidth="1.7"
      />
    </svg>
  );
}

export const LEMLIST_URL = "https://app.lemlist.com";

/* Twilio's real logomark — path ported verbatim (viewBox/geometry preserved) from Twilio's own
   open-source Paste design system (github.com/twilio-labs/paste, packages/paste-icons/svg/
   LogoTwilio.svg), recolored to their brand red (#F22F46) since Paste's own copy ships neutral
   gray for recoloring via their component system, which this app doesn't use. Telnyx has no
   equivalent public vector mark (see TelnyxMark below) — this stays SVG rather than being
   downgraded to match, since there's no reason to lose quality on the one brand that has it. */
export function TwilioMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" style={{ flexShrink: 0 }}>
      <path
        fill="#F22F46"
        fillRule="evenodd"
        d="M10,0 C4.4771525,0 0,4.4771525 0,10 C0,15.5228475 4.4771525,20 10,20 C15.5228475,20 20,15.5228475 20,10 C20,7.3478351 18.9464316,4.80429597 17.0710678,2.92893219 C15.195704,1.0535684 12.6521649,0 10,0 Z M10,17.3333333 C5.94991183,17.3333333 2.66666667,14.0500882 2.66666667,10 C2.66666667,5.94991183 5.94991183,2.66666667 10,2.66666667 C14.0500882,2.66666667 17.3333333,5.94991183 17.3333333,10 C17.3333333,11.9449209 16.5607165,13.810183 15.1854497,15.1854497 C13.810183,16.5607165 11.9449209,17.3333333 10,17.3333333 Z M14.5333333,7.53333333 C14.5333333,8.67472182 13.6080551,9.6 12.4666667,9.6 C11.3252782,9.6 10.4,8.67472182 10.4,7.53333333 C10.4,6.39194485 11.3252782,5.46666667 12.4666667,5.46666667 C13.6050285,5.47394077 14.5260592,6.3949715 14.5333333,7.53333333 L14.5333333,7.53333333 Z M14.5333333,12.4666667 C14.5333333,13.6080551 13.6080551,14.5333333 12.4666667,14.5333333 C11.3252782,14.5333333 10.4,13.6080551 10.4,12.4666667 C10.4,11.3252782 11.3252782,10.4 12.4666667,10.4 C13.6050285,10.4072741 14.5260592,11.3283048 14.5333333,12.4666667 L14.5333333,12.4666667 Z M9.6,12.4666667 C9.6,13.6080551 8.67472182,14.5333333 7.53333333,14.5333333 C6.39194485,14.5333333 5.46666667,13.6080551 5.46666667,12.4666667 C5.46666667,11.3252782 6.39194485,10.4 7.53333333,10.4 C8.67169517,10.4072741 9.5927259,11.3283048 9.6,12.4666667 L9.6,12.4666667 Z M9.6,7.53333333 C9.6,8.67472182 8.67472182,9.6 7.53333333,9.6 C6.39194485,9.6 5.46666667,8.67472182 5.46666667,7.53333333 C5.46666667,6.39194485 6.39194485,5.46666667 7.53333333,5.46666667 C8.67169517,5.47394077 9.5927259,6.3949715 9.6,7.53333333 L9.6,7.53333333 Z"
      />
    </svg>
  );
}

/* Telnyx's real logomark — Telnyx publishes no vector/SVG brand asset (their public media kit at
   telnyx.com/media-kit only bundles the full horizontal wordmark as PNG), so this is their site
   favicon (telnyx.com/favicon.ico, their actual icon-only mark in brand green #00E3AA), the
   highest-quality official version available, resized to public/brand/telnyx-mark.png. */
export function TelnyxMark({ size = 16 }: { size?: number }) {
  // eslint-disable-next-line @next/next/no-img-element -- tiny static brand mark, not worth next/image's pipeline
  return <img src="/brand/telnyx-mark.png" alt="" width={size} height={size} style={{ flexShrink: 0 }} />;
}

export type EntityBadgeKind = "leads" | "accounts" | "contacts" | "deals" | "calls";

const BADGE_FILL: Record<EntityBadgeKind, string> = {
  leads: "#2563EB",
  accounts: "#4F46E5",
  contacts: "#0D9488",
  deals: "#16A34A",
  calls: "#DB2777",
};

/* Colourful entity-object badges (nav redesign) — a deliberately different visual language from
   the Icon component above: solid-fill rounded tile + white glyph, matching the one-off LemlistMark
   treatment already in this file, used only for AppShell.tsx's "primary object" rail row, never
   blended into the thin-stroke chrome icons. leads/accounts/contacts/deals paths are ported
   directly from the supplied favicon SVG set (viewBox/geometry preserved exactly). `calls` had no
   supplied favicon, so it's hand-built from the existing `phone` path in ICONS above, redrawn at
   badge weight (thicker stroke, scaled into the tile) so the row reads as one consistent style
   rather than three colourful badges next to a plain outline icon. */
export function EntityBadge({ kind, size = 22 }: { kind: EntityBadgeKind; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" style={{ flexShrink: 0 }}>
      <rect width="64" height="64" rx="14" fill={BADGE_FILL[kind]} />
      {kind === "leads" && (
        <>
          <circle cx="32" cy="24" r="10" fill="#FFFFFF" />
          <path d="M16 50c0-8.8 7.2-16 16-16s16 7.2 16 16" stroke="#FFFFFF" strokeWidth="6" strokeLinecap="round" fill="none" />
        </>
      )}
      {kind === "accounts" && (
        <>
          <rect x="18" y="16" width="28" height="36" rx="2" fill="#FFFFFF" />
          <rect x="24" y="22" width="5" height="5" rx="1" fill={BADGE_FILL.accounts} />
          <rect x="35" y="22" width="5" height="5" rx="1" fill={BADGE_FILL.accounts} />
          <rect x="24" y="31" width="5" height="5" rx="1" fill={BADGE_FILL.accounts} />
          <rect x="35" y="31" width="5" height="5" rx="1" fill={BADGE_FILL.accounts} />
          <rect x="28" y="40" width="8" height="12" rx="1" fill={BADGE_FILL.accounts} />
        </>
      )}
      {kind === "contacts" && (
        <>
          <rect x="18" y="14" width="32" height="36" rx="4" fill="#FFFFFF" />
          <rect x="14" y="14" width="6" height="36" rx="2" fill="#0F766E" />
          <circle cx="17" cy="22" r="2" fill="#FFFFFF" />
          <circle cx="17" cy="32" r="2" fill="#FFFFFF" />
          <circle cx="17" cy="42" r="2" fill="#FFFFFF" />
          <circle cx="34" cy="26" r="4" fill={BADGE_FILL.contacts} />
          <path d="M26 40c0-4.4 3.6-8 8-8s8 3.6 8 8" fill={BADGE_FILL.contacts} />
        </>
      )}
      {kind === "deals" && (
        <>
          <path d="M14 34l12 12 10-10 6 6 8-8" stroke="#FFFFFF" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M50 34l-12-12-10 10" stroke="#FFFFFF" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </>
      )}
      {kind === "calls" && (
        <g
          transform="translate(8,8) scale(2)"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth={1.7}
          strokeLinecap="round"
          strokeLinejoin="round"
          dangerouslySetInnerHTML={{ __html: ICONS.phone }}
        />
      )}
    </svg>
  );
}

/* Generic colourful badge (nav redesign) — same visual language as EntityBadge's hand-drawn
   cases (solid-fill rounded tile + white glyph), but built from any existing line-icon path in
   ICONS above instead of bespoke artwork, redrawn at badge weight the same way EntityBadge's own
   `calls` case is. This is the fallback used for every nav item that has no supplied favicon
   (Dashboard, My tasks, Enrichment, Campaigns, Replies, Vidya, Products, ...) so the
   "All sections" flyout reads as one consistent badge language throughout, not just on the four
   objects with real favicons. */
export function IconBadge({ icon, fill, size = 20 }: { icon: IconName; fill: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" style={{ flexShrink: 0 }}>
      <rect width="64" height="64" rx="14" fill={fill} />
      <g
        transform="translate(8,8) scale(2)"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
        dangerouslySetInnerHTML={{ __html: ICONS[icon] }}
      />
    </svg>
  );
}

/* Generic app mark. state = '' | 'working' | 'thinking' | 'speaking' — a soft pulse only.
   Unique gradient ids per instance via useId so shared defs don't collide. */
export function Mark({ state = "" }: { state?: string }) {
  const raw = useId();
  const u = "mk" + raw.replace(/[:]/g, "");
  return (
    <span className={"sbm " + state} aria-hidden="true">
      <svg className="sbmark" viewBox="0 0 32 32" fill="none">
        <defs>
          <linearGradient id={u} x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#FF6B5B" />
            <stop offset="1" stopColor="#14213D" />
          </linearGradient>
        </defs>
        <rect width="32" height="32" rx="8" fill={`url(#${u})`} />
        <path d="M16 7.6 17.7 13.1 23.4 14.7 17.7 16.3 16 21.8 14.3 16.3 8.6 14.7 14.3 13.1 16 7.6Z" fill="#fff" />
        <path d="M22.4 18.2 23.2 20.2 25.3 21 23.2 21.8 22.4 23.8 21.6 21.8 19.5 21 21.6 20.2 22.4 18.2Z" fill="#fff" opacity="0.9" />
      </svg>
    </span>
  );
}

import type { ReactNode } from "react";
import { Icon, TwilioMark, TelnyxMark } from "./icons";
import { avc, ini, docMeta, stageColor, statusMeta } from "@/lib/crm-data";

/* Twilio/Telnyx call-and-text provider picker — a two-option segmented toggle (reuses the .tabs/
   .tab pill nav already used for page-level tabs, e.g. app/o/calls/page.tsx) instead of a dropdown,
   since there's only ever a binary choice here: which of the two configured backends places this
   call/text. Shared by PowerDialQueue.tsx and DialerDrawer.tsx (call + SMS pickers). */
export function ProviderToggle({
  value,
  onChange,
  disabled,
  ariaLabel,
}: {
  value: "twilio" | "telnyx";
  onChange: (v: "twilio" | "telnyx") => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return (
    <div className="tabs sm" style={{ margin: 0 }} role="group" aria-label={ariaLabel}>
      {(["twilio", "telnyx"] as const).map((p) => (
        <button
          key={p}
          type="button"
          className={"tab" + (value === p ? " on" : "")}
          disabled={disabled}
          onClick={() => onChange(p)}
          style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
        >
          {p === "twilio" ? <TwilioMark size={13} /> : <TelnyxMark size={13} />}
          {p === "twilio" ? "Twilio" : "Telnyx"}
        </button>
      ))}
    </div>
  );
}

/* Avatar — soft tinted */
export function Av({ name, i, s = 30 }: { name: string; i: number; s?: number }) {
  const fs = s < 28 ? 10 : s < 40 ? 12 : 16;
  return (
    <span
      className="av"
      style={{ width: s, height: s, fontSize: fs, background: avc(i) + "26", color: avc(i) }}
    >
      {ini(name)}
    </span>
  );
}

/* Avatar — solid gradient */
export function AvG({ name, i, s = 30 }: { name: string; i: number; s?: number }) {
  const fs = s < 28 ? 10 : s < 40 ? 12 : 16;
  return (
    <span
      className="av"
      style={{ width: s, height: s, fontSize: fs, background: `linear-gradient(135deg,${avc(i)},${avc(i + 2)})` }}
    >
      {ini(name)}
    </span>
  );
}

export function Person({ p, i }: { p: { name: string; role: string }; i: number }) {
  return (
    <div className="person">
      <Av name={p.name} i={i} />
      <div>
        <div className="nm">{p.name}</div>
        <div className="rl">{p.role}</div>
      </div>
    </div>
  );
}

export function Ring({ sc }: { sc: number }) {
  const r = 13,
    c = 2 * Math.PI * r,
    d = (sc / 10) * c,
    col = sc >= 8 ? "#3DD680" : sc >= 6 ? "#8B78F5" : "#E6B800";
  return (
    <div className="ring">
      <svg width="34" height="34" style={{ transform: "rotate(-90deg)" }}>
        <circle cx="17" cy="17" r="13" fill="none" stroke="var(--hair)" strokeWidth="3" />
        <circle
          cx="17"
          cy="17"
          r="13"
          fill="none"
          stroke={col}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={`${d} ${c}`}
        />
      </svg>
      <span>{sc}</span>
    </div>
  );
}

export function Badge({ txt, c }: { txt: string; c: string }) {
  return (
    // Text is the hue mixed toward --text: the raw hue (e.g. mint, grey) fails AA on its own pale
    // tint, while the mix stays readable in both themes since --text flips with them.
    <span className="badge" style={{ background: c + "18", color: `color-mix(in srgb, ${c} 55%, var(--text))`, borderColor: c + "2e" }}>
      <span className="dot" style={{ background: c }} />
      {txt}
    </span>
  );
}

export const StageBadge = ({ s }: { s: string }) => <Badge txt={s} c={stageColor[s]} />;
export const StatusBadge = ({ s }: { s: string }) => <Badge txt={s} c={statusMeta[s] || "#969696"} />;

export function Chip({ icon, children }: { icon?: string; children: ReactNode }) {
  return (
    <span className="chip">
      {icon && <Icon name={icon} />}
      {children}
    </span>
  );
}

export function DocChip({ d, label }: { d: string; label?: string }) {
  const m = docMeta[d];
  return (
    <span className="chip" style={{ color: m.c, borderColor: m.c + "40" }}>
      <Icon name={m.icon} />
      {label || d}
    </span>
  );
}

export function Sdot({ c, label }: { c: string; label: string }) {
  return (
    <span className="sdot">
      <span className="d" style={{ background: c }} />
      {label}
    </span>
  );
}

export function StepDots({ step, total }: { step: number; total: number }) {
  return (
    <span className="steps">
      {Array.from({ length: total }).map((_, i) => (
        <span key={i} className={"s" + (i < step ? " on" : "")} />
      ))}
    </span>
  );
}

export function Stat({ l, v, m }: { l: string; v: ReactNode; m: ReactNode }) {
  return (
    <div className="stat">
      <div className="l">{l}</div>
      <div className="v">{v}</div>
      <div className="m">{m}</div>
    </div>
  );
}

/* Page hero — eyebrow, headline (lead + muted resolution), stats line, actions */
export function Hero({
  eyebrow,
  lead,
  res,
  stats,
  actions,
}: {
  eyebrow?: ReactNode;
  lead: string;
  res?: string;
  stats?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="herobar">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1 className="hero">
          {lead}{res && <> <em>{res}</em></>}
        </h1>
        {stats && <div className="herostats">{stats}</div>}
      </div>
      {actions && <div className="heroactions">{actions}</div>}
    </div>
  );
}

export const Sep = () => <span className="sep">·</span>;

/** A record header's "role · account · added …" line. Drops empty parts (null, "", or the data
 *  layer's "—" placeholder) before placing separators, so a missing account can't leave "· — ·". */
export function MetaLine({ parts }: { parts: ReactNode[] }) {
  const shown = parts.filter((x) => x !== null && x !== undefined && x !== false && x !== "" && x !== "—");
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6, color: "var(--t55)", fontSize: 12.5, flexWrap: "wrap" }}>
      {shown.map((x, i) => (
        <span key={i} style={{ display: "contents" }}>
          {i > 0 && <span className="sep">·</span>}
          <span>{x}</span>
        </span>
      ))}
    </div>
  );
}

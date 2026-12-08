"use client";
/* Opportunity's "Activity" card body — replaces the old icon+count tiles (ActivityTilesCard) with
   a dot-per-event timeline: same hand-rolled inline-SVG approach as DealStatsPanel's ArrTrendChart
   (no chart library anywhere in this codebase), reusing lib/crm-data.ts's typeMeta for per-channel
   color so it stays visually consistent with Timeline.tsx's own row icons below it. Lead/Account/
   Contact keep the tile view (ActivityTilesCard) — this is Opportunity-only.

   Hovering a dot previews it; clicking pins the same popover open (click again, or click outside,
   to unpin) — the pin is what makes this usable on touch, where "hover" never fires. Popover is a
   plain absolutely-positioned div anchored inside this card's own body, same pattern LookupField.tsx's
   dropdown and RecordLayoutDesigner.tsx's AddFieldPopover already use — no portal needed, .card has
   no overflow:hidden to clip it. */
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/crm/icons";
import { typeMeta } from "@/lib/crm-data";
import { fmtDate, fmtDateTime } from "@/lib/format-date";
import type { TimelineItem } from "@/lib/data/timeline";

const COMMS_TYPES = ["email", "call", "meeting", "sms"] as const;
const LABELS: Record<string, string> = { email: "Email", call: "Call", meeting: "Meeting", sms: "Text" };

const W = 320;
const H = 60;
const R = 5;

export default function ActivityCommsTimeline({ items }: { items: TimelineItem[] }) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setPinnedId(null);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  const comms = items
    .filter((i) => (COMMS_TYPES as readonly string[]).includes(i.type))
    .map((i) => ({ ...i, ts: new Date(i.occurredAtRaw).getTime() }))
    .filter((i) => Number.isFinite(i.ts))
    .sort((a, b) => a.ts - b.ts);

  if (comms.length === 0) {
    return <div style={{ padding: "32px 18px 36px", fontSize: 12, color: "var(--t55)" }}>No communication logged yet.</div>;
  }

  const min = comms[0].ts;
  const max = comms[comms.length - 1].ts;
  const span = max - min || 1;
  const rawX = (ts: number) => R + ((ts - min) / span) * (W - 2 * R);

  // ponytail: one-pass left-to-right declutter so same-day dots don't fully overlap and bury
  // each other's hit target; a burst of many same-instant events can still push the last dot
  // past the right edge — add a compress-from-both-ends pass if that shows up in real data.
  const MIN_GAP = 2 * R + 2;
  let prevCx = -Infinity;
  const positioned = comms.map((i) => {
    const cx = Math.max(rawX(i.ts), prevCx + MIN_GAP);
    prevCx = cx;
    return { ...i, cx };
  });

  const sameDay = new Date(min).toDateString() === new Date(max).toDateString();
  const crossesYear = new Date(min).getFullYear() !== new Date(max).getFullYear();
  const axisLabel = (ts: number) =>
    sameDay
      ? fmtDateTime(new Date(ts))
      : crossesYear
        ? new Date(ts).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
        : fmtDate(new Date(ts));

  const present = COMMS_TYPES.filter((t) => comms.some((i) => i.type === t));
  const activeId = hoveredId ?? pinnedId;
  const active = activeId ? positioned.find((i) => i.id === activeId) : null;

  return (
    <div style={{ padding: "32px 18px 20px" }} ref={wrapRef}>
      <div style={{ position: "relative" }}>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ display: "block", width: "100%", height: "auto" }} preserveAspectRatio="xMidYMid meet">
          <line x1={0} y1={H / 2} x2={W} y2={H / 2} stroke="var(--hair)" strokeWidth="1.5" />
          {positioned.map((i) => (
            <circle
              key={i.id}
              cx={i.cx}
              cy={H / 2}
              r={activeId === i.id ? R + 1.5 : R}
              fill={typeMeta[i.type]?.c ?? "var(--t55)"}
              stroke={activeId === i.id ? "var(--card)" : "rgba(0,0,0,0.28)"}
              strokeWidth={activeId === i.id ? 2 : 1}
              tabIndex={0}
              role="button"
              aria-label={`${LABELS[i.type] ?? i.type}: ${i.title}, ${i.date}`}
              style={{ cursor: "pointer" }}
              onMouseEnter={() => setHoveredId(i.id)}
              onMouseLeave={() => setHoveredId(null)}
              onFocus={() => setHoveredId(i.id)}
              onBlur={() => setHoveredId((cur) => (cur === i.id ? null : cur))}
              onClick={() => setPinnedId((cur) => (cur === i.id ? null : i.id))}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setPinnedId((cur) => (cur === i.id ? null : i.id));
                }
              }}
            />
          ))}
          <text x={0} y={H - 4} fontSize="9.5" fill="var(--t40)">{axisLabel(min)}</text>
          <text x={W} y={H - 4} fontSize="9.5" fill="var(--t40)" textAnchor="end">{axisLabel(max)}</text>
        </svg>
        {active && (
          <div
            className="card"
            style={{
              position: "absolute",
              left: `clamp(0px, calc(${(active.cx / W) * 100}% - 100px), calc(100% - 200px))`,
              top: "50%",
              transform: "translateY(-140%)",
              zIndex: 10,
              width: 200,
              padding: "9px 11px",
              fontSize: 11.5,
              pointerEvents: "none",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
              <Icon name={typeMeta[active.type]?.icon ?? "note"} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{active.title}</span>
            </div>
            <div style={{ color: "var(--t55)", marginTop: 2 }}>
              {active.date}
              {active.contactName ? ` · ${active.contactName}` : ""}
            </div>
            {active.text && (
              <div style={{ color: "var(--t72)", marginTop: 5, overflow: "hidden", textOverflow: "ellipsis", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical" }}>
                {active.text}
              </div>
            )}
          </div>
        )}
      </div>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginTop: 10, fontSize: 11.5 }}>
        {present.map((t) => (
          <span key={t} style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--t55)" }}>
            <i style={{ width: 8, height: 8, borderRadius: "50%", background: typeMeta[t].c, display: "inline-block" }} />
            {LABELS[t]}
          </span>
        ))}
      </div>
    </div>
  );
}

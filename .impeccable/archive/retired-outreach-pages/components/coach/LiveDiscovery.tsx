"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon, Mark } from "@/components/crm/icons";
import {
  DEMO_CALL,
  DISCOVERY_FRAMEWORK,
  coverageFor,
  gapsFor,
  lineDurationMs,
  type DiscoveryItem,
  type Line,
} from "@/lib/demo/discovery";

const MINT = "#3DD680";
const YEL = "#E6B800";

export default function LiveDiscovery({
  call = DEMO_CALL,
  framework = DISCOVERY_FRAMEWORK,
}: {
  call?: typeof DEMO_CALL;
  framework?: DiscoveryItem[];
}) {
  const lines = call.lines;
  const [revealed, setRevealed] = useState(0); // count of lines shown
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const streamRef = useRef<HTMLDivElement>(null);

  // reveal loop: while playing and not finished, schedule the next line after the current
  // line's "speaking" time. When there is nothing left to reveal we simply stop scheduling
  // (no setState in the effect body); `live` below derives the running state.
  useEffect(() => {
    if (!playing || revealed >= lines.length) return;
    const justShown: Line | undefined = lines[revealed - 1];
    const delay = justShown ? lineDurationMs(justShown.text) : 450;
    const t = setTimeout(() => setRevealed((r) => r + 1), delay);
    return () => clearTimeout(t);
  }, [playing, revealed, lines]);

  // keep the transcript scrolled to the newest line
  useEffect(() => {
    streamRef.current?.scrollTo({ top: streamRef.current.scrollHeight, behavior: "smooth" });
  }, [revealed]);

  const shown = lines.slice(0, revealed);
  const coverage = useMemo(() => coverageFor(shown.map((l) => l.text).join(" ")), [revealed]); // eslint-disable-line react-hooks/exhaustive-deps
  const gaps = gapsFor(coverage);
  const coveredCount = framework.length - gaps.length;
  const done = revealed >= lines.length;
  const live = playing && !done; // running (as opposed to paused or finished)
  const nearEnd = revealed >= Math.ceil(lines.length * 0.7);
  const showAlert = (nearEnd || done) && gaps.length > 0;
  const activeLine = live ? lines[revealed - 1] : undefined;

  function start() {
    if (revealed >= lines.length) setRevealed(0);
    setStarted(true);
    setPlaying(true);
    if (revealed === 0) setRevealed(1);
  }
  function restart() {
    setPlaying(false);
    setRevealed(0);
    setStarted(false);
  }

  return (
    <div className="card demo-card">
      {/* header */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 18px", borderBottom: "1px solid var(--line)", flexWrap: "wrap" }}>
        <span className="chip">
          <span className="dot" style={{ background: live ? MINT : YEL, boxShadow: live ? "0 0 8px rgba(61,214,128,0.55)" : "none", width: 7, height: 7 }} />
          {call.source} · live capture
        </span>
        <div style={{ fontSize: 12.5, color: "var(--t55)" }}>
          <b style={{ color: "var(--text)" }}>{call.prospectName}</b> · {call.prospectRole} · {call.account}
        </div>
        <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
          {!live ? (
            <button className="pillbtn dark" onClick={start}>
              <Icon name={started ? "phone" : "sparkles"} />
              {revealed === 0 ? "Start live capture" : done ? "Replay" : "Resume"}
            </button>
          ) : (
            <button className="pillbtn" onClick={() => setPlaying(false)}>
              <Icon name="clock" />
              Pause
            </button>
          )}
          {started && (
            <button className="pillbtn" onClick={restart} aria-label="Restart">
              <Icon name="arrowleft" />
              Restart
            </button>
          )}
        </div>
      </div>

      <div className="demo-grid">
        {/* transcript space */}
        <div className="demo-transcript" style={{ position: "relative", minHeight: 0, display: "flex", flexDirection: "column" }}>
          <div className="demo-aurora" />
          {/* orb */}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, padding: "22px 0 14px", position: "relative", zIndex: 1 }}>
            <div className="demo-orb">
              <Mark state={live ? "speaking" : ""} />
            </div>
            <div style={{ fontFamily: "var(--mono)", fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--t40)" }}>
              {live && activeLine
                ? `${activeLine.speaker === "rep" ? call.repName : call.prospectName} speaking`
                : done
                  ? "Call ended"
                  : started
                    ? "Paused"
                    : "Ready to capture"}
            </div>
          </div>

          {/* stream */}
          <div ref={streamRef} style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "6px 20px 20px", display: "flex", flexDirection: "column", gap: 12, position: "relative", zIndex: 1 }}>
            {shown.length === 0 && (
              <div style={{ color: "var(--t40)", fontSize: 13, textAlign: "center", margin: "auto", maxWidth: 320, lineHeight: 1.6 }}>
                A live discovery call, transcribed in real time. Coverage is scored against your
                framework and gaps are flagged before you wrap.
              </div>
            )}
            {shown.map((l) => {
              const rep = l.speaker === "rep";
              return (
                <div key={l.id} className="demo-line" style={{ alignSelf: rep ? "flex-end" : "flex-start", maxWidth: "86%" }}>
                  <div style={{ fontFamily: "var(--mono)", fontSize: 8.5, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--t40)", marginBottom: 4, textAlign: rep ? "right" : "left" }}>
                    {rep ? call.repName : call.prospectName}
                  </div>
                  <div
                    className="demo-bubble"
                    style={{
                      background: "var(--soft)",
                      border: "1px solid " + (rep ? "rgba(255,107,91,0.28)" : "var(--border)"),
                      borderRadius: 12,
                      padding: "9px 13px",
                      fontSize: 13,
                      lineHeight: 1.5,
                      color: "var(--text)",
                    }}
                  >
                    {l.text}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* coverage panel */}
        <div style={{ padding: "16px 18px", display: "flex", flexDirection: "column", overflowY: "auto", minHeight: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
            <span className="demo-ic"><Icon name="target" /></span>
            <h3 style={{ margin: 0, fontSize: 13.5 }}>Discovery coverage</h3>
            <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
              <div className="miniring" style={{ width: 30, height: 30 }}>
                <svg width="30" height="30" style={{ transform: "rotate(-90deg)" }}>
                  <circle cx="15" cy="15" r="12" fill="none" stroke="var(--hair)" strokeWidth="3" />
                  <circle
                    cx="15" cy="15" r="12" fill="none"
                    stroke={coveredCount === framework.length ? MINT : "var(--p)"}
                    strokeWidth="3" strokeLinecap="round"
                    strokeDasharray={`${(coveredCount / framework.length) * 2 * Math.PI * 12} ${2 * Math.PI * 12}`}
                  />
                </svg>
                <span style={{ fontSize: 9 }}>{coveredCount}/{framework.length}</span>
              </div>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            {framework.map((item) => {
              const ok = coverage[item.id];
              return (
                <div key={item.id} style={{ display: "flex", gap: 10, padding: "8px 2px", borderBottom: "1px solid var(--line)", alignItems: "flex-start" }}>
                  <span className="demo-check" style={{ marginTop: 3, flex: "0 0 auto", width: 15, height: 15, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", background: ok ? MINT : "transparent", border: ok ? "none" : "1.5px solid var(--border-s)", color: "#fff", transition: "background .3s" }}>
                    {ok && <Icon name="check" />}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: ok ? "var(--text)" : "var(--t55)" }}>{item.label}</div>
                    <div style={{ fontSize: 11, color: "var(--t40)" }}>{item.hint}</div>
                  </div>
                </div>
              );
            })}
          </div>

          {showAlert && (
            <div className="demo-alert" style={{ marginTop: 14, borderRadius: 12, border: "1px solid rgba(230,184,0,0.35)", background: "rgba(230,184,0,0.08)", padding: 13 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                <span className="orb" style={{ width: 16, height: 16 }} />
                <span style={{ fontWeight: 700, fontSize: 12.5 }}>Discovery coach</span>
                <span style={{ marginLeft: "auto", fontFamily: "var(--mono)", fontSize: 8.5, letterSpacing: "0.1em", textTransform: "uppercase", color: YEL }}>
                  Incomplete discovery
                </span>
              </div>
              <div style={{ fontSize: 12.5, lineHeight: 1.55, color: "var(--text)" }}>
                {done ? "The call has wrapped and " : "You're heading toward the wrap and "}
                <b>{gaps.length}</b> {gaps.length === 1 ? "area is" : "areas are"} still open —{" "}
                <b>{gaps.map((g) => g.label).join(" and ")}</b>. A booked demo without{" "}
                {gaps.length === 1 ? "it" : "these"} tends to stall. A light-touch question now keeps it moving.
              </div>
            </div>
          )}
          {done && gaps.length === 0 && (
            <div style={{ marginTop: 14, borderRadius: 12, border: "1px solid rgba(61,214,128,0.35)", background: "rgba(61,214,128,0.08)", padding: 13, fontSize: 12.5, lineHeight: 1.55 }}>
              <b>Full discovery.</b> Every area covered — this one is genuinely qualified. Convert it to an opportunity.
            </div>
          )}

          <div style={{ marginTop: "auto", paddingTop: 14, fontSize: 10.5, color: "var(--t40)", lineHeight: 1.5 }}>
            Vidya · scripted capture. A live Granola / Fireflies feed slots in here, and this space
            will later nest onto an individual record.
          </div>
        </div>
      </div>
    </div>
  );
}

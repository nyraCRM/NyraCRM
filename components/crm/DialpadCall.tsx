"use client";
/* Dialpad tab (M58) — "type in any number" free dialer, ported from S9N-Dialer-CompanyAcct's
   dialpad drawer onto this app's own useDialerCall() hook (the same call mechanics DialerDrawer
   and PowerDialQueue already share) instead of a bespoke Twilio Device wiring. No lead is picked
   up front; app/o/calls/actions.ts's logAdHocCall() tries to attach the logged call to an existing
   Lead by exact phone match, falling back to a lead-less entry in the Call log tab. */
import { useEffect, useState } from "react";
import { Icon } from "./icons";
import { normalizePhone, formatPhoneDisplay } from "@/lib/leads/phone";
import { CALL_DISPOSITIONS, CALL_SENTIMENTS, SENTIMENT_APPLIES_TO } from "@/lib/dialer/disposition";
import { useDialerCall, fmtTimer, type CallStage } from "./useDialerCall";
import { TranscriptBubbles, TranscriptBubblesFromLines } from "./TranscriptBubbles";
import { logAdHocCall } from "@/app/o/calls/actions";
import { Select } from "./Select";

type Result = { ok: true; message?: string; id?: string } | { ok: false; error: string };

const KEYS: { d: string; l: string }[] = [
  { d: "1", l: "" }, { d: "2", l: "ABC" }, { d: "3", l: "DEF" },
  { d: "4", l: "GHI" }, { d: "5", l: "JKL" }, { d: "6", l: "MNO" },
  { d: "7", l: "PQRS" }, { d: "8", l: "TUV" }, { d: "9", l: "WXYZ" },
  { d: "*", l: "" }, { d: "0", l: "+" }, { d: "#", l: "" },
];

export default function DialpadCall({
  twilioEnabled,
  onStageChange,
}: {
  twilioEnabled: boolean;
  /** Lets a shared parent (DialpadWorkspace.tsx) know a call is live, so it can pass that along
   *  to the sibling Messages panel — the two used to have no way to acknowledge each other. */
  onStageChange?: (stage: CallStage) => void;
}) {
  const [num, setNum] = useState("");
  const [recent, setRecent] = useState<{ phone: string; at: string }[]>([]);
  const normalized = normalizePhone(num);

  async function wrappedLogCall(fd: FormData): Promise<Result> {
    if (!normalized) return { ok: false, error: "No number to log." };
    fd.set("phone", normalized);
    const res = await logAdHocCall(fd);
    if (res.ok) {
      setRecent((r) => [{ phone: normalized, at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) }, ...r].slice(0, 6));
    }
    return res;
  }

  const dialer = useDialerCall({
    leadName: formatPhoneDisplay(normalized) ?? num,
    phone: normalized ?? "",
    twilioEnabled,
    logCall: wrappedLogCall,
  });

  const canType = dialer.stage === "idle";
  const canCall = canType && Boolean(normalized) && dialer.stage === "idle";

  useEffect(() => {
    onStageChange?.(dialer.stage);
  }, [dialer.stage, onStageChange]);

  function press(k: string) {
    if (!canType) return;
    setNum((n) => n + k);
  }
  function backspace() {
    if (!canType) return;
    setNum((n) => n.slice(0, -1));
  }
  function redial(phone: string) {
    if (!canType) return;
    setNum(phone);
  }

  return (
    <div className="dial-panel" style={{ maxWidth: 380, flexShrink: 0 }}>
      <div className="dial-panel-h">
        <Icon name="grid" />
        Dialpad
      </div>
      <div className="dial-panel-b">
        <div className="dp-wrap">
          <div className="dp-screen">
            {dialer.stage === "idle" ? (
              <>
                <input
                  className={"dp-number" + (num ? "" : " empty")}
                  value={num}
                  placeholder="Enter a number"
                  inputMode="tel"
                  onChange={(e) => setNum(e.target.value.replace(/[^\d+*#]/g, ""))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && canCall) dialer.startCall();
                  }}
                  style={{ width: "100%", textAlign: "center", border: "none", background: "transparent", font: "inherit" }}
                />
                {num && !normalized && <div className="dp-status" style={{ color: "var(--red)" }}>Not a valid number</div>}
              </>
            ) : (
              <>
                <div className="dp-number">{formatPhoneDisplay(normalized) ?? num}</div>
                <div className="dp-status">
                  {dialer.stage === "dialing" && "Ringing…"}
                  {dialer.stage === "connected" && `Live — ${fmtTimer(dialer.elapsed)}`}
                  {dialer.stage === "wrapup" && "Call ended"}
                  {dialer.stage === "logged" && "Logged"}
                </div>
              </>
            )}
          </div>

          {dialer.stage === "idle" && (
            <>
              {dialer.callError && <div className="err" style={{ textAlign: "center", marginBottom: 10 }}>{dialer.callError}</div>}
              <div className="dp-grid">
                {KEYS.map((k) => (
                  <button key={k.d} type="button" className="dp-key" onClick={() => press(k.d)} aria-label={k.l ? `${k.d}, ${k.l}` : k.d}>
                    <div className="dp-digit">{k.d}</div>
                    <div className="dp-letters">{k.l}</div>
                  </button>
                ))}
              </div>
              <div className="dp-actions">
                <button className="dialbtn" style={{ width: 56, height: 56 }} onClick={() => dialer.startCall()} disabled={!canCall} aria-label="Call">
                  <Icon name="phone" />
                </button>
                <button className="pillbtn" onClick={backspace} disabled={!num} aria-label="Backspace" style={{ padding: "8px 16px" }}>
                  <Icon name="arrowleft" />
                </button>
              </div>
            </>
          )}

          {dialer.stage === "dialing" && (
            <div className="dial-ring pulsing" style={{ margin: "18px auto" }}>
              <button className="dialbtn end" onClick={dialer.endCall} aria-label="Cancel call"><Icon name="x" /></button>
            </div>
          )}

          {dialer.stage === "connected" && (
            <>
              <div className="dial-ring" style={{ margin: "18px auto" }}>
                <button className="dialbtn end" onClick={dialer.endCall} aria-label="End call"><Icon name="x" /></button>
              </div>
              <div className="transcript-box">
                <span className="live" />
                Transcribing live…
                <div style={{ marginTop: 8 }}>
                  {twilioEnabled ? <TranscriptBubbles lines={dialer.liveTranscript} /> : <TranscriptBubblesFromLines lines={dialer.visibleLines} />}
                </div>
              </div>
            </>
          )}

          {dialer.stage === "wrapup" && !twilioEnabled && (
            <div style={{ textAlign: "center", padding: "10px 0" }}>
              <Icon name="sparkles" className="spin" />
              <div className="dp-status" style={{ marginTop: 8 }}>Generating call notes…</div>
            </div>
          )}

          {dialer.stage === "wrapup" && twilioEnabled && (
            <>
              <div className="field full" style={{ marginTop: 4 }}>
                <label htmlFor="dp-disposition">Disposition</label>
                <Select
                  id="dp-disposition"
                  value={dialer.disposition}
                  disabled={dialer.pending}
                  onChange={dialer.updateDisposition}
                  autoFocus
                  options={[{ value: "", label: "Pick what happened…" }, ...CALL_DISPOSITIONS.map((d) => ({ value: d.value, label: d.label }))]}
                />
              </div>
              {dialer.disposition === SENTIMENT_APPLIES_TO && (
                <div className="field full" style={{ marginTop: 10 }}>
                  <label htmlFor="dp-sentiment">Outcome (optional)</label>
                  <Select
                    id="dp-sentiment"
                    value={dialer.sentiment}
                    disabled={dialer.pending}
                    onChange={dialer.setSentiment}
                    options={[{ value: "", label: "Not captured" }, ...CALL_SENTIMENTS.map((s) => ({ value: s.value, label: s.label }))]}
                  />
                </div>
              )}
              <div className="field full" style={{ marginTop: 10 }}>
                <label>Notes {dialer.liveTranscript.length > 0 && <span style={{ fontWeight: 400, opacity: 0.7 }}>(pre-filled — edit freely)</span>}</label>
                <textarea rows={4} placeholder="What happened on the call?" value={dialer.notes} onChange={(e) => dialer.updateNotes(e.target.value)} />
              </div>
              {dialer.callError && <div className="err" style={{ marginTop: 10 }}>{dialer.callError}</div>}
              <button
                className="pillbtn grad"
                style={{ marginTop: 12, width: "100%", justifyContent: "center" }}
                onClick={dialer.logRealCall}
                disabled={dialer.pending || !dialer.disposition}
                title={!dialer.disposition ? "Pick a disposition first" : undefined}
              >
                <Icon name="check" />
                {dialer.pending ? "Logging…" : "Log call"}
              </button>
            </>
          )}

          {dialer.stage === "logged" && (
            <div style={{ textAlign: "center" }}>
              <div className="logged-chip"><Icon name="check" />Logged</div>
              <button className="pillbtn" style={{ marginTop: 14 }} onClick={() => { dialer.reset(); setNum(""); }}>
                Dial another number
              </button>
            </div>
          )}

          {recent.length > 0 && dialer.stage === "idle" && (
            <div className="dp-recent">
              <div className="dp-recent-h">Recent</div>
              {recent.map((r, i) => (
                <button key={i} type="button" className="dp-recent-row" onClick={() => redial(r.phone)}>
                  <span>{formatPhoneDisplay(r.phone) ?? r.phone}</span>
                  <span className="t">{r.at}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

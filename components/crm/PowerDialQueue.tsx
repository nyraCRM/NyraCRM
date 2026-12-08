"use client";
/* Native power-dial queue working view (Phase 2, docs/twilio-dialer.md) — built on the same
   useDialerCall() hook DialerDrawer uses, so calling/transcription/disposition-capture behaves
   identically; the only new behavior here is auto-advancing to the next queued lead after a call
   is logged, instead of the rep manually closing a drawer. `PowerDial: "1"` on the connect params
   is what tells app/api/twilio/voice to bridge via a named conference + REST-created outbound leg
   with AMD, rather than a direct <Dial><Number> — see that route's own comment.

   Layout (M56): a 3-panel workspace — Active Call (left) | Call (center) | Up Next (right) —
   deliberately modeled on the old embedded S9N dialer's structure the user asked to keep after the
   iframe was retired (M55), rebuilt with this app's own card/theme tokens rather than a one-off
   dark treatment. The right panel's own mini "Call log" list was removed (M58) — it duplicated the
   Calls tab's full, searchable, paginated log one click away, so recentCalls was dropped entirely
   rather than left unused.

   Power dialing (M58): an opt-in toggle — when on, the moment the queue lands on a new lead (after
   a logged call or a skip) this auto-starts that lead's call instead of waiting for the rep to
   press the dial button, i.e. genuine power-dialing rather than "queue + manual dial per lead". */
import { useEffect, useRef, useState } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { Icon, Mark } from "./icons";
import { formatPhoneDisplay } from "@/lib/leads/phone";
import { CALL_DISPOSITIONS, CALL_SENTIMENTS, SENTIMENT_APPLIES_TO } from "@/lib/dialer/disposition";
import { TranscriptBubbles, TranscriptBubblesFromLines } from "./TranscriptBubbles";
import { useDialerCall, fmtTimer } from "./useDialerCall";
import { logLeadActivity } from "@/app/o/leads/actions";
import { advanceQueue, skipCurrent, markQueueTaskDone, getMyQueue } from "@/app/o/calls/queue-actions";
// Type-only — erased at compile time, so this doesn't pull lib/db/dial-queue.ts's Drizzle/server
// code into the client bundle the way importing a real value from it would.
import type { QueueState } from "@/lib/db/dial-queue";
import { Select } from "./Select";
import { ProviderToggle } from "./primitives";
import { DIAL_REGIONS } from "@/lib/dialer/region";

type Result = { ok: true; message?: string; id?: string } | { ok: false; error: string };

export default function PowerDialQueue({
  initialState,
  region = "",
  twilioEnabled,
  telnyxEnabled = false,
}: {
  initialState: QueueState;
  /** Active region filter (lib/dialer/region.ts), "" = all. Lives in the URL (?region=) so the
   *  server page fetches the filtered queue and every router.refresh() below keeps it. */
  region?: string;
  twilioEnabled: boolean;
  /** Server-computed telnyxPowerDialConfigured() — mirrors twilioEnabled. Defaults false so an
   *  older caller that doesn't pass this behaves exactly as before (Twilio-only PowerDial). */
  telnyxEnabled?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [state, setState] = useState(initialState);
  // useState(initialState) only ever reads its argument on the very first mount — this component
  // doesn't remount on a plain router.refresh() (no key/position change), so without this it
  // silently ignores every server-fresh queue built or added to from *outside* itself (Build queue
  // from Lemlist, the CSV import, M98) even though the write genuinely succeeded and the closing
  // modal did call router.refresh(). In-component updates (advanceQueue()/skipCurrent() below)
  // still feel instant via their own direct setState call; this just keeps external ones from
  // requiring a hard reload to actually show up. Adjusting state during render (React's own
  // recommended pattern for "reset state when a prop changes") rather than in a useEffect — the
  // effect version fires setState after the initial commit, an extra render the lint rule
  // (react-hooks/set-state-in-effect) flags for exactly that reason.
  const [prevInitialState, setPrevInitialState] = useState(initialState);
  if (initialState !== prevInitialState) {
    setPrevInitialState(initialState);
    setState(initialState);
  }
  const [skipping, setSkipping] = useState(false);
  const [powerDialing, setPowerDialing] = useState(false);
  const [parallelDialing, setParallelDialing] = useState(false);
  const [parallelLines, setParallelLines] = useState(3);
  // Queue-wide, not per-call (unlike DialerDrawer's own picker) — the rep picks an operator once
  // for the working session rather than re-choosing every lead. Defaults to whichever provider is
  // actually configured, same reasoning as DialerDrawer's own default.
  const [provider, setProvider] = useState<"twilio" | "telnyx">(twilioEnabled ? "twilio" : "telnyx");
  const realProviderEnabled = provider === "telnyx" ? telnyxEnabled : twilioEnabled;
  const telnyxParallel = provider === "telnyx" && telnyxEnabled && powerDialing && parallelDialing;
  const current = state.current;
  const lastAutoDialedId = useRef<string | null>(null);

  async function wrappedLogCall(fd: FormData): Promise<Result> {
    if (!current) return { ok: false, error: "No current lead." };
    const res = await logLeadActivity(current.id, fd);
    if (res.ok) {
      // M65: mark the real lemlist task done for every logged call, any disposition — manual or
      // M62's auto-disposition, both call this same function. Fire-and-forget, matching every
      // other lemlist push in this app: never blocks the queue from advancing.
      if (current.lemlistTaskId) {
        void markQueueTaskDone(current.lemlistTaskId);
      }
      const next = await advanceQueue(region);
      if (next.ok) setState(next.data);
      dialer.reset();
      router.refresh();
    }
    return res;
  }

  const dialer = useDialerCall({
    leadName: current?.name ?? "",
    phone: current?.phone ?? "",
    twilioEnabled,
    telnyxEnabled,
    provider,
    logCall: wrappedLogCall,
    // `PowerDial: "1"` is what tells app/api/twilio/voice to bridge via the named-conference +
    // REST-created-outbound-leg-with-AMD path instead of a plain <Dial><Number> (M60: only sent
    // when the toggle is actually on — previously every call from this tab used the PowerDial
    // path regardless of the toggle, so switching it off only changed auto-advance, not how the
    // call itself was placed). Off means a call from this tab behaves exactly like DialerDrawer's
    // ad-hoc call — no conference, no AMD. Telnyx reads this same flag (useDialerCall's
    // startCallTelnyx) to tag the leg via clientState instead of a TwiML connect param — see
    // app/api/telnyx/webhook/route.ts for the AMD/conference-bridge mechanics on that side.
    extraConnectParams: powerDialing
      ? { PowerDial: "1", ...(telnyxParallel ? { ParallelLines: String(parallelLines) } : {}), ...(region ? { Region: region } : {}) }
      : undefined,
  });

  async function skip() {
    if (!current || dialer.stage !== "idle" || skipping) return;
    setSkipping(true);
    const next = await skipCurrent(region);
    if (next.ok) setState(next.data);
    setSkipping(false);
    router.refresh();
  }

  // Power dialing: fire once per new current lead, only while idle (never interrupts an
  // in-progress call), guarded by a ref so a re-render for an unrelated reason (e.g. router.refresh())
  // doesn't re-trigger the same lead. startCall is read via a ref, not a dependency, so the effect
  // only re-evaluates on an actual lead/stage change rather than on every render (dialer is a fresh
  // object each render).
  const startCallRef = useRef(dialer.startCall);
  useEffect(() => {
    startCallRef.current = dialer.startCall;
  });
  const currentId = current?.id ?? null;
  useEffect(() => {
    if (!powerDialing || !currentId || dialer.stage !== "idle") return;
    if (lastAutoDialedId.current === currentId) return;
    lastAutoDialedId.current = currentId;
    const t = setTimeout(() => startCallRef.current(), 900);
    return () => clearTimeout(t);
  }, [powerDialing, currentId, dialer.stage]);

  useEffect(() => {
    if (!telnyxParallel || !dialer.telnyxCallControlId) return;
    if (dialer.stage !== "dialing" && dialer.stage !== "connected") return;
    const parentId = dialer.telnyxCallControlId;
    let stop = false;
    async function tick() {
      try {
        const res = await fetch(`/api/telnyx/parallel-winner/${encodeURIComponent(parentId)}`);
        if (!res.ok || stop) return;
        const data = (await res.json()) as { ok?: boolean; leadId?: string | null };
        if (!data.ok || !data.leadId || data.leadId === current?.id) return;
        const next = await getMyQueue(region);
        if (next.ok) setState(next.data);
      } catch {
        // best-effort poll
      }
    }
    const t = setInterval(() => void tick(), 1000);
    void tick();
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [telnyxParallel, dialer.telnyxCallControlId, dialer.stage, current?.id, region]);

  function pickRegion(next: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (next) params.set("region", next);
    else params.delete("region");
    router.push(`${pathname}?${params.toString()}`);
  }

  const regionLabel = DIAL_REGIONS.find((r) => r.value === region)?.label;
  const regionPicker = (
    <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600 }}>
      Region
      <select
        value={region}
        onChange={(e) => pickRegion(e.target.value)}
        disabled={dialer.stage !== "idle"}
        aria-label="Region"
        style={{ fontSize: 12, fontWeight: 600, padding: "4px 6px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--card)", color: "var(--text)" }}
      >
        <option value="">All regions ({state.remaining})</option>
        {DIAL_REGIONS.map((r) => (
          <option key={r.value} value={r.value}>
            {r.label} ({state.byRegion[r.value] ?? 0}) · {new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: r.tz })}
          </option>
        ))}
      </select>
    </label>
  );

  if (state.total === 0) {
    return (
      <div className="card" style={{ padding: 32, textAlign: "center" }}>
        <Icon name="phone" className="empty-icon" />
        <div style={{ marginTop: 10, fontWeight: 600 }}>No dial queue yet</div>
        <div style={{ fontSize: 12.5, color: "var(--t55)", marginTop: 4 }}>Add leads from the lead list or import a CSV to get started.</div>
      </div>
    );
  }

  if (!current && region && state.remaining > 0) {
    return (
      <div className="card" style={{ padding: 32, textAlign: "center" }}>
        <Icon name="check" className="empty-icon" />
        <div style={{ marginTop: 10, fontWeight: 600 }}>No {regionLabel} leads left</div>
        <div style={{ fontSize: 12.5, color: "var(--t55)", margin: "4px 0 14px" }}>
          {state.remaining} lead{state.remaining === 1 ? "" : "s"} still pending in other regions.
        </div>
        {regionPicker}
      </div>
    );
  }

  if (!current) {
    return (
      <div className="card" style={{ padding: 32, textAlign: "center" }}>
        <Icon name="check" className="empty-icon" />
        <div style={{ marginTop: 10, fontWeight: 600 }}>Queue complete</div>
        <div style={{ fontSize: 12.5, color: "var(--t55)", marginTop: 4 }}>
          Worked through all {state.total} lead{state.total === 1 ? "" : "s"}. Build a new queue whenever you&rsquo;re ready for more.
        </div>
      </div>
    );
  }

  const worked = state.total - state.remaining;

  return (
    <>
      <div className="pd-toggle-row">
        {regionPicker}
        <button
          type="button"
          className={"pd-toggle" + (powerDialing ? " on" : "")}
          onClick={() => {
            setPowerDialing((v) => {
              if (v) setParallelDialing(false);
              return !v;
            });
          }}
          aria-pressed={powerDialing}
        >
          <span className="pd-toggle-sw" />
          Power dialing
        </button>
        {provider === "telnyx" && telnyxEnabled && powerDialing && (
          <>
            <button
              type="button"
              className={"pd-toggle" + (parallelDialing ? " on" : "")}
              onClick={() => setParallelDialing((v) => !v)}
              aria-pressed={parallelDialing}
            >
              <span className="pd-toggle-sw" />
              Parallel
            </button>
            {parallelDialing && (
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600 }}>
                Lines
                <select
                  value={parallelLines}
                  onChange={(e) => setParallelLines(Number(e.target.value))}
                  disabled={dialer.stage !== "idle"}
                  aria-label="Parallel lines"
                  style={{ fontSize: 12, fontWeight: 600, padding: "4px 6px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--card)", color: "var(--text)" }}
                >
                  {[2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}
        <span className="pd-toggle-note">
          {telnyxParallel
            ? `Rings ${parallelLines} leads at once on Telnyx. First confirmed human is bridged; the rest hang up and stay in the queue.`
            : powerDialing
            ? "Auto-dials the next lead with answering-machine detection as soon as the queue advances."
            : "Off — a regular call, same as dialing from a lead's own page. You dial each lead yourself."}{" "}
          Every real call is transcribed live automatically.
        </span>
        {/* Queue-wide operator picker (mirrors DialerDrawer's own per-call one) — only shown when
            there's an actual choice; with just one backend configured, the queue behaves exactly
            as it always has. */}
        {twilioEnabled && telnyxEnabled && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginLeft: "auto" }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: "var(--t72)" }}>Call via</span>
            <ProviderToggle
              value={provider}
              onChange={(p) => {
                setProvider(p);
                if (p !== "telnyx") setParallelDialing(false);
              }}
              disabled={dialer.stage !== "idle"}
              ariaLabel="Call via"
            />
          </div>
        )}
      </div>
    <div className="dial-workspace">
      {/* ---- Active Call (left) ---- */}
      <div className="dial-panel">
        <div className="dial-panel-h">
          <Icon name="phone" />
          Active call
          <span className="chip" style={{ marginLeft: "auto" }}>{worked + 1} of {state.total}</span>
        </div>
        <div className="dial-panel-b">
          <div className="dial-stage" style={{ padding: "4px 0 0" }}>
            <div style={{ fontWeight: 700, fontSize: 18 }}>{current.name}</div>
            {current.account && <div style={{ fontSize: 12.5, color: "var(--t55)", marginTop: 2 }}>{current.account}</div>}
            <div style={{ fontSize: 12.5, color: "var(--t40)", marginTop: 2 }}>{formatPhoneDisplay(current.phone) ?? current.phone}</div>

            {dialer.stage === "idle" && (
              <>
                {dialer.callError && <div className="err" style={{ marginTop: 10 }}>{dialer.callError}</div>}
                <div className="dial-ring" style={{ marginTop: 18 }}>
                  <button className="dialbtn" onClick={dialer.startCall} aria-label="Call">
                    <Icon name="phone" />
                  </button>
                </div>
                <button className="pillbtn" style={{ marginTop: 14 }} onClick={skip} disabled={skipping}>
                  {skipping ? "Skipping…" : "Skip this lead"}
                </button>
              </>
            )}

            {dialer.stage === "dialing" && (
              <>
                {telnyxParallel && (
                  <div style={{ marginTop: 14, fontSize: 12.5, color: "var(--t55)", textAlign: "left" }}>
                    Ringing {Math.min(parallelLines, 1 + state.upcoming.length)} lines…
                    <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                      <li>{current.name}</li>
                      {state.upcoming.slice(0, parallelLines - 1).map((u) => (
                        <li key={u.id}>{u.name}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="dial-ring pulsing" style={{ marginTop: 18 }}>
                  <button className="dialbtn end" onClick={dialer.endCall} aria-label="Cancel call">
                    <Icon name="x" />
                  </button>
                </div>
              </>
            )}

            {dialer.stage === "connected" && (
              <>
                <div className="dial-timer" style={{ marginTop: 14 }}>{fmtTimer(dialer.elapsed)}</div>
                <div className="dial-ring">
                  <button className="dialbtn end" onClick={dialer.endCall} aria-label="End call">
                    <Icon name="x" />
                  </button>
                </div>
              </>
            )}

            {dialer.stage === "wrapup" && !realProviderEnabled && (
              <>
                <Icon name="sparkles" className="spin" />
                <div className="dial-status" style={{ marginTop: 10 }}>Generating call notes from the transcript…</div>
              </>
            )}

            {dialer.stage === "wrapup" && realProviderEnabled && (
              <>
                <div className="dial-status">Call ended · {fmtTimer(dialer.elapsed)}</div>
                <div className="field full" style={{ marginTop: 12, textAlign: "left" }}>
                  <label htmlFor="queue-disposition">Disposition</label>
                  <Select
                    id="queue-disposition"
                    value={dialer.disposition}
                    disabled={dialer.pending}
                    onChange={dialer.updateDisposition}
                    autoFocus
                    options={[{ value: "", label: "Pick what happened…" }, ...CALL_DISPOSITIONS.map((d) => ({ value: d.value, label: d.label }))]}
                  />
                </div>
                {dialer.disposition === SENTIMENT_APPLIES_TO && (
                  <div className="field full" style={{ marginTop: 10, textAlign: "left" }}>
                    <label htmlFor="queue-sentiment">Outcome (optional)</label>
                    <Select
                      id="queue-sentiment"
                      value={dialer.sentiment}
                      disabled={dialer.pending}
                      onChange={dialer.setSentiment}
                      options={[{ value: "", label: "Not captured" }, ...CALL_SENTIMENTS.map((s) => ({ value: s.value, label: s.label }))]}
                    />
                  </div>
                )}
                <div className="field full" style={{ marginTop: 10, textAlign: "left" }}>
                  <label>Notes {dialer.liveTranscript.length > 0 && <span style={{ fontWeight: 400, opacity: 0.7 }}>(pre-filled — edit freely)</span>}</label>
                  <textarea rows={5} placeholder="What happened on the call?" value={dialer.notes} onChange={(e) => dialer.updateNotes(e.target.value)} />
                </div>
                {dialer.callError && <div className="err" style={{ marginTop: 10 }}>{dialer.callError}</div>}
                <button
                  className="pillbtn grad"
                  style={{ marginTop: 12 }}
                  onClick={dialer.logRealCall}
                  disabled={dialer.pending || !dialer.disposition}
                  title={!dialer.disposition ? "Pick a disposition first" : undefined}
                >
                  <Icon name="check" />
                  {dialer.pending ? "Logging & advancing…" : "Log call & next lead"}
                </button>
              </>
            )}

            {/* Defensive fallback (M64) — normally unreachable now that logRealCall/checkAutoOutcome
                only ever move to "logged" once the write actually succeeded and the queue has
                already advanced (dialer.reset() beats this to "idle" first). Still handled
                explicitly rather than left blank: demo mode (no DATABASE_URL) has nowhere to
                persist a simulated call to, so it genuinely can land here every time — and a
                real write failure, however rare, should never leave the rep staring at nothing
                with no way forward except a page refresh. */}
            {dialer.stage === "logged" && (
              <>
                <div style={{ marginTop: 10, fontWeight: 600 }}>Call ended</div>
                <div style={{ fontSize: 12.5, color: "var(--t55)", marginTop: 4 }}>
                  In demo mode (no database connected) a simulated call has nowhere to save to, so it lands here instead of advancing on its own.
                </div>
                <button className="pillbtn" style={{ marginTop: 14 }} onClick={() => dialer.reset()}>
                  Continue
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* ---- Call (center) — idle status or the live transcript once connected ---- */}
      <div className="dial-panel">
        <div className="dial-panel-h">
          <Icon name="sparkles" />
          Call
        </div>
        <div className="dial-panel-b dial-panel-script">
          {dialer.stage === "connected" ? (
            <div className="transcript-box" style={{ margin: 0, maxHeight: "none", width: "100%", textAlign: "left" }}>
              <span className="live" />
              Transcribing live…
              <div style={{ marginTop: 8 }}>
                {realProviderEnabled ? <TranscriptBubbles lines={dialer.liveTranscript} /> : <TranscriptBubblesFromLines lines={dialer.visibleLines} />}
              </div>
            </div>
          ) : (
            <>
              <div style={{ width: 64, height: 64 }}>
                <Mark state={dialer.stage === "dialing" ? "thinking" : ""} />
              </div>
              <div style={{ marginTop: 14, fontWeight: 600, fontSize: 14 }}>
                {dialer.stage === "dialing" ? (telnyxParallel ? "Parallel dialing…" : "Dialing…") : "Ready when you are."}
              </div>
              <div style={{ fontSize: 12, color: "var(--t40)", marginTop: 4, fontStyle: "italic" }}>
                {dialer.stage === "dialing"
                  ? telnyxParallel
                    ? "Waiting for the first human pickup."
                    : "Connecting the call."
                  : "Listening for the next call."}
              </div>
            </>
          )}
        </div>
      </div>

      {/* ---- Up Next (right) — the mini "Call log" list that used to sit below this was removed
           (M58): it just duplicated the Calls tab's own full, searchable, paginated log. ---- */}
      <div className="dial-panel">
        <div className="dial-panel-h">
          <Icon name="arrowright" />
          Up next
        </div>
        <div className="dial-panel-b" style={{ padding: "8px 16px 14px" }}>
          {state.upcoming.length === 0 ? (
            <div style={{ fontSize: 12, color: "var(--t40)", textAlign: "center", padding: "10px 0" }}>Queue empty</div>
          ) : (
            state.upcoming.map((u, i) => (
              <div key={u.id} className="dial-upcoming-row">
                <span className="dial-upcoming-num">{worked + i + 2}</span>
                <span>{u.name}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
    </>
  );
}

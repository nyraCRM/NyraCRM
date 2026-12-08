"use client";
/* Call mechanics extracted out of DialerDrawer.tsx (M52 -> Phase 2 queue follow-up) so the ad-hoc
   single-lead DialerDrawer and the new native power-dial queue (PowerDialQueue.tsx) share one
   implementation of "place a call, poll its transcript, capture a disposition, log it" instead of
   two diverging copies. Behavior is unchanged from what DialerDrawer already had — this is a pure
   extraction, not a rewrite — except `pending` is now this hook's own useTransition() rather than
   shared with DialerDrawer's text-tab send state (those could never usefully overlap anyway; this
   is a minor, safe correctness improvement, not a behavior change worth flagging further). */
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Call, Device as TwilioDevice } from "@twilio/voice-sdk";
import type { TelnyxRTC, Call as TelnyxCall, INotification as TelnyxNotification } from "@telnyx/webrtc";
import { mintVoiceToken, mintTelnyxToken, mintTelnyxPowerDialTag, hangupTelnyxCall } from "@/app/o/leads/actions";
import { SENTIMENT_APPLIES_TO } from "@/lib/dialer/disposition";

export type DialerProvider = "twilio" | "telnyx";

// One hidden <audio> element, created lazily and reused across calls — Telnyx's SDK (unlike
// Twilio's, which manages its own audio internally) needs a real HTMLMediaElement to attach the
// remote stream to (client.remoteElement). Created here, not in DialerDrawer's JSX, so adding
// Telnyx support requires zero markup changes in any consuming component.
const TELNYX_AUDIO_ELEMENT_ID = "telnyx-remote-audio";
function telnyxAudioElement(): HTMLAudioElement {
  let el = document.getElementById(TELNYX_AUDIO_ELEMENT_ID) as HTMLAudioElement | null;
  if (!el) {
    el = document.createElement("audio");
    el.id = TELNYX_AUDIO_ELEMENT_ID;
    el.autoplay = true;
    el.style.display = "none";
    document.body.appendChild(el);
  }
  return el;
}

type Result = { ok: true; message?: string; id?: string } | { ok: false; error: string };
type LogAction = (fd: FormData) => Promise<Result>;
export type CallStage = "idle" | "dialing" | "connected" | "wrapup" | "logged";

export const MOCK_TRANSCRIPT = [
  "Rep: Hi, this is a quick call about the workflow automation piece we help revenue teams with.",
  "Lead: Sure, I've got a couple of minutes.",
  "Rep: Great — are you currently using anything to route enriched leads into your sequences?",
  "Lead: We're doing it manually today, it's a bottleneck for the team.",
  "Rep: That's exactly what we solve. Worth 20 minutes next week to show you?",
  "Lead: Yes, send me an invite — Thursday works.",
];

// PowerDial auto-outcome reasons (M62, lib/db/dial-auto-outcomes.ts) -> a human-readable note for
// the auto-logged interaction's body. All of these disposition as "No answer" — this is only for
// context in the timeline, not the disposition itself.
const AUTO_OUTCOME_NOTE: Record<string, string> = {
  machine: "Auto-disposed — answering machine detected.",
  unknown: "Auto-disposed — pickup could not be confirmed as human (inconclusive machine detection).",
  no_answer: "Auto-disposed — no answer within the ring timeout.",
  busy: "Auto-disposed — line was busy.",
  failed: "Auto-disposed — call failed to connect.",
  canceled: "Auto-disposed — call was canceled before connecting.",
};

export function fmtTimer(sec: number): string {
  const m = Math.floor(sec / 60).toString().padStart(2, "0");
  const s = (sec % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

export function summarizeSimulated(leadName: string, lines: string[], durationSec: number): string {
  return (
    `Call with ${leadName} (${fmtTimer(durationSec)}). Auto-generated from transcription:\n\n` +
    `- Currently routing enriched leads into sequences manually — a bottleneck for the team.\n` +
    `- Agreed a 20-minute walkthrough next Thursday.\n\n` +
    `Full transcript:\n` +
    lines.join("\n")
  );
}

export function useDialerCall({
  leadName,
  phone,
  twilioEnabled,
  telnyxEnabled = false,
  provider = "twilio",
  logCall,
  extraConnectParams,
}: {
  leadName: string;
  phone: string;
  twilioEnabled: boolean;
  /** Server-computed telnyxConfigured() — mirrors twilioEnabled. Defaults false so every
   *  pre-existing caller (DialpadCall, PowerDialQueue) that doesn't pass this behaves exactly as
   *  before. */
  telnyxEnabled?: boolean;
  /** Which backend to use for the *next* real call this hook places — DialerDrawer's per-call
   *  operator picker (Phase 1, docs/telnyx-dialer.md). Defaults to "twilio", so every caller that
   *  doesn't pass this (DialpadCall, PowerDialQueue) is unaffected: startCall()/endCall() only
   *  take the Telnyx branch when this is explicitly "telnyx" AND telnyxEnabled is true. */
  provider?: DialerProvider;
  /** Bound server action — same `logLeadActivity` the Log Activity button uses. */
  logCall: LogAction;
  /** Extra custom params merged into `device.connect({ params })` — e.g. `PowerDial: "1"` for the
   *  queue, left undefined for DialerDrawer's plain ad-hoc call (unchanged from before). */
  extraConnectParams?: Record<string, string>;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const isPowerDial = extraConnectParams?.PowerDial === "1";
  const parallelLines = Number(extraConnectParams?.ParallelLines ?? 0);
  const region = extraConnectParams?.Region;

  const [stage, setStage] = useState<CallStage>("idle");
  const [visibleLines, setVisibleLines] = useState<string[]>([]);
  const [elapsed, setElapsed] = useState(0);
  const [callError, setCallError] = useState<string | null>(null);
  const [notes, setNotes] = useState(""); // real path: pre-filled from the live transcript once available, still rep-editable
  const [liveTranscript, setLiveTranscript] = useState<{ speaker: string; text: string }[]>([]);
  const [disposition, setDisposition] = useState(""); // real path only — required before "Log call"
  const [sentiment, setSentiment] = useState(""); // real path only — optional, shown when disposition === "connected"
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lineTimeoutsRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const deviceRef = useRef<TwilioDevice | null>(null);
  const callRef = useRef<Call | null>(null);
  const telnyxClientRef = useRef<TelnyxRTC | null>(null);
  const telnyxCallRef = useRef<TelnyxCall | null>(null);
  const telnyxWasActiveRef = useRef(false); // did this Telnyx call ever reach 'active' before hangup — distinguishes a real disconnect from a no-answer/rejected one, mirroring Twilio's cancel-vs-disconnect split
  const telnyxHangupHandledRef = useRef(false); // 'hangup' then 'destroy' both fire on end — only act on the first
  const telnyxCallControlIdRef = useRef<string | null>(null); // captured off call.telnyxIDs — lets endCallTelnyx() also end the call via the Call Control REST API, not just the SDK's local signal (see endCallTelnyx()'s own comment)
  const [telnyxCallControlId, setTelnyxCallControlId] = useState<string | null>(null);
  const transcriptPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const callSidRef = useRef<string | null>(null);
  const notesTouchedRef = useRef(false); // real path — stop auto-filling once the rep has typed anything

  function clearTimers() {
    if (timerRef.current) clearInterval(timerRef.current);
    lineTimeoutsRef.current.forEach(clearTimeout);
    lineTimeoutsRef.current = [];
  }

  function teardownDevice() {
    callRef.current?.disconnect();
    callRef.current = null;
    deviceRef.current?.destroy();
    deviceRef.current = null;
    telnyxCallRef.current?.hangup().catch(() => {});
    telnyxCallRef.current = null;
    // Same REST-hangup safety net as endCallTelnyx() below (see its comment) — reset()/unmount
    // can tear down a still-active Telnyx call (e.g. the rep navigates away mid-call), and a
    // leftover Call-Control-owned leg the local hangup() above didn't actually end would
    // otherwise keep the browser's WebRTC session (and microphone) open indefinitely.
    if (telnyxCallControlIdRef.current) {
      void hangupTelnyxCall(telnyxCallControlIdRef.current).catch(() => {});
    }
    telnyxClientRef.current?.disconnect().catch(() => {});
    telnyxClientRef.current = null;
  }

  function stopTranscriptPoll() {
    if (transcriptPollRef.current) clearInterval(transcriptPollRef.current);
    transcriptPollRef.current = null;
  }

  // Real path only — fetches whatever /api/twilio/transcription has accumulated for this call's
  // CallSid and applies it to the visible transcript box + (if the rep hasn't typed anything yet)
  // the Notes field, so ending the call leaves real notes instead of a blank textarea.
  async function fetchTranscript(callSid: string) {
    try {
      const res = await fetch(`/api/twilio/transcription/${callSid}`);
      if (!res.ok) return;
      const data = (await res.json()) as { ok: boolean; lines?: { speaker: string; text: string }[] };
      if (!data.ok || !data.lines) return;
      setLiveTranscript(data.lines);
      if (!notesTouchedRef.current) {
        setNotes(data.lines.map((l) => `${l.speaker}: ${l.text}`).join("\n"));
      }
    } catch {
      // Best-effort — a missed poll just means the transcript box is a beat behind, try again
      // next interval.
    }
  }

  // Twilio's transcription webhook can take a moment to flush the last couple of lines after the
  // call itself disconnects — one more delayed fetch on top of stopping the regular poll, so the
  // Notes prefill isn't missing the tail end of the conversation.
  function startTranscriptPoll(callSid: string) {
    callSidRef.current = callSid;
    void fetchTranscript(callSid);
    transcriptPollRef.current = setInterval(() => void fetchTranscript(callSid), 2000);
  }

  useEffect(() => () => {
    clearTimers();
    teardownDevice();
    stopTranscriptPoll();
  }, []);

  /** Resets all call-mechanics state back to idle — called by the consumer's own "close"/"next
   *  contact" logic (DialerDrawer's close(), PowerDialQueue's advance-to-next-lead). Does not
   *  touch anything UI-chrome-specific (drawer open/closed, active tab) — that stays owned by
   *  whichever component renders it. */
  function reset() {
    clearTimers();
    teardownDevice();
    stopTranscriptPoll();
    callSidRef.current = null;
    notesTouchedRef.current = false;
    telnyxWasActiveRef.current = false;
    telnyxHangupHandledRef.current = false;
    telnyxCallControlIdRef.current = null;
    setTelnyxCallControlId(null);
    setStage("idle");
    setVisibleLines([]);
    setElapsed(0);
    setNotes("");
    setLiveTranscript([]);
    setDisposition("");
    setSentiment("");
    setCallError(null);
  }

  // ---------------- simulated call path (no Twilio configured) ----------------
  function startCallSimulated() {
    setStage("dialing");
    setTimeout(() => {
      setStage("connected");
      setElapsed(0);
      timerRef.current = setInterval(() => setElapsed((s) => s + 1), 1000);
      MOCK_TRANSCRIPT.forEach((line, i) => {
        const t = setTimeout(() => setVisibleLines((v) => [...v, line]), 1400 * (i + 1));
        lineTimeoutsRef.current.push(t);
      });
    }, 1700);
  }

  function endCallSimulated() {
    if (timerRef.current) clearInterval(timerRef.current);
    lineTimeoutsRef.current.forEach(clearTimeout);
    const durationSec = elapsed;
    const lines = visibleLines.length ? visibleLines : MOCK_TRANSCRIPT;
    setStage("wrapup");
    setTimeout(() => {
      const fd = new FormData();
      fd.set("type", "call");
      fd.set("direction", "outbound");
      fd.set("subject", `Call with ${leadName}`);
      fd.set("body", summarizeSimulated(leadName, lines, durationSec));
      // No occurredAt — the server defaults to a precise new Date() (logLeadActivity), which is
      // exactly right for "logging this right now". A previous version sent a date-only string
      // (toISOString().slice(0, 10)), which parses back as midnight UTC — silently dropping the
      // real time and breaking same-day chronological ordering against anything with a real
      // timestamp (e.g. a full-precision inbound SMS reply logged the same day). Fixed at the
      // root across every call site with the same bug (this file's other two, and
      // DialerDrawer.tsx's two SMS-send paths).
      start(async () => {
        await logCall(fd);
        // Same fix as logRealCall() below (M64) — PowerDialQueue's logCall already resets stage
        // to "idle" itself on success, so don't stomp back over it.
        setStage((s) => (s === "idle" ? s : "logged"));
        router.refresh();
      });
    }, 1300);
  }

  // ---------------- real call path (Twilio Voice SDK) ----------------
  async function startCallReal() {
    setCallError(null);
    setStage("dialing");
    // device.on('error') below can fire asynchronously while device.connect()'s promise is still
    // pending, then that same promise goes on to reject with no useful detail once the device
    // tears the attempt down — without this flag the catch block's generic fallback would
    // overwrite the specific message the device-level handler already set.
    let deviceErrorHandled = false;
    try {
      const tokenResult = await mintVoiceToken();
      if (!tokenResult.ok) throw new Error(tokenResult.error);
      const { Device } = await import("@twilio/voice-sdk");
      const device = new Device(tokenResult.token, { logLevel: "error" });
      deviceRef.current = device;

      // Device extends EventEmitter — a signaling-level error (e.g. a bad TwiML App SID, a
      // malformed request Twilio's servers reject before a Call object even exists) fires here,
      // asynchronously, outside this function's call stack. With no listener attached, that
      // 'error' emit throws uncaught instead of being catchable, and connect()'s own promise
      // rejects with no useful detail (surfaced as `undefined` in the catch block below) — this
      // listener is what actually captures the real TwilioError (code + message).
      device.on("error", (twilioError: Error & { code?: number }) => {
        deviceErrorHandled = true;
        if (timerRef.current) clearInterval(timerRef.current);
        const detail = twilioError.code ? `${twilioError.message} (${twilioError.code})` : twilioError.message;
        setCallError(detail || "Call failed at the device level — see browser console.");
        setStage("idle");
      });

      const call = await device.connect({ params: { To: phone, ...extraConnectParams } });
      callRef.current = call;

      call.on("accept", () => {
        setStage("connected");
        setElapsed(0);
        timerRef.current = setInterval(() => setElapsed((s) => s + 1), 1000);
        // call.parameters.CallSid is the real Twilio CallSid once the call is set up server-side
        // — the same value app/api/twilio/voice and the transcription webhook see, so polling by
        // it lines up with whatever's landed in call_transcripts so far.
        const callSid = call.parameters?.CallSid;
        if (callSid) startTranscriptPoll(callSid);
        else console.warn("useDialerCall: no CallSid on accept — live transcript won't be available for this call");
      });
      call.on("disconnect", () => {
        if (timerRef.current) clearInterval(timerRef.current);
        stopTranscriptPoll();
        const callSid = call.parameters?.CallSid ?? callSidRef.current;
        // PowerDial only (docs/twilio-dialer.md): the browser's own leg sees the exact same
        // 'disconnect' whether a human just hung up after a real conversation, or
        // voice-join.ts/amd-status.ts auto-ended the call because AMD found a machine or the
        // REST-created outbound leg never connected at all (55s ring timeout, busy, failed,
        // canceled) — this is the one check that tells those apart. A recorded reason means no
        // human was ever bridged in, so this auto-disposes "No answer"/"Busy" and advances the
        // queue on its own; no reason found means a real call just ended and falls through to the
        // normal rep-driven wrap-up below, completely unchanged.
        if (isPowerDial && callSid) {
          void checkAutoOutcome("twilio", callSid).then((autoLogged) => {
            if (autoLogged) return;
            if (callSid) setTimeout(() => void fetchTranscript(callSid), 1500);
            setStage((s) => (s === "idle" || s === "logged" ? s : "wrapup"));
          });
          return;
        }
        // Twilio's transcription webhook can still be flushing the last utterance right as the
        // call tears down — one more fetch, delayed, so the Notes prefill doesn't miss it.
        if (callSid) setTimeout(() => void fetchTranscript(callSid), 1500);
        setStage((s) => (s === "idle" || s === "logged" ? s : "wrapup"));
      });
      call.on("cancel", () => {
        if (timerRef.current) clearInterval(timerRef.current);
        setCallError("Call didn't connect — no answer or the line rejected it.");
        setStage("idle");
      });
      call.on("error", (e: Error) => {
        if (timerRef.current) clearInterval(timerRef.current);
        // PowerDial only (M66 follow-up): amd-status.ts now correctly ends the parent call via the
        // REST API for every no-answer/busy/failed/canceled/machine outcome (that's the actual fix
        // — see voice/route.ts's statusCallbackEvent comment) — and the Voice SDK's own _onHangup
        // (node_modules/@twilio/voice-sdk/lib/twilio/call.ts) emits exactly this 'error' (a
        // ConnectionError wrapping "Error sent from gateway in HANGUP") immediately before it goes
        // on to emit 'disconnect' for the very same teardown. The 'disconnect' handler below is
        // already the authoritative one for PowerDial (it calls checkAutoOutcome and correctly
        // auto-disposes/advances the queue) — surfacing this as a scary callError here would be
        // noise on every single normal auto-disposed call, and setting stage "idle" pre-emptively
        // would make the disconnect handler's functional-update guard wrongly treat a genuine
        // unrecorded failure as already-resolved instead of falling through to "wrapup". Let
        // 'disconnect' decide for PowerDial; keep the message for the ad-hoc single-call path,
        // where a real connection error has no such follow-up handler to explain it.
        if (isPowerDial) return;
        setCallError(e.message || "Call failed.");
        setStage("idle");
      });
    } catch (e) {
      // Deliberate console.error: full error shape for debugging a live call-setup failure,
      // since the UI can only show a string and Twilio SDK errors aren't always a plain Error
      // instance (a rejected connect() can carry a TwilioError subtype with its own code/message
      // shape).
      console.error("useDialerCall: startCallReal failed", e);
      if (deviceErrorHandled) return; // the device-level handler above already set a real message
      const message =
        e instanceof Error
          ? e.message
          : typeof e === "string"
            ? e
            : e && typeof e === "object" && "message" in e
              ? String((e as { message: unknown }).message)
              : JSON.stringify(e);
      setCallError(message || "Could not start the call — no error detail available, check the browser console.");
      setStage("idle");
    }
  }

  function endCallReal() {
    callRef.current?.disconnect();
  }

  // ---------------- real call path (Telnyx WebRTC SDK, Phase 1 + PowerDial) ----------------
  // Deliberately narrower than startCallReal() above in one respect: no live-transcription poll
  // (Telnyx's real-time transcription needs its own webhook infrastructure, not built yet — see
  // docs/telnyx-dialer.md's open items). PowerDial auto-outcome handling (below, in the
  // telnyx.notification hangup/destroy branch) mirrors Twilio's own — see
  // app/api/telnyx/webhook/route.ts for the AMD/conference-bridge mechanics this is the client
  // half of. Needs live verification against a real Telnyx account — this sandbox has no network
  // access to Telnyx, same posture as every other external-API integration built this way in this
  // codebase (see docs/handoff.md).
  async function startCallTelnyx() {
    setCallError(null);
    setStage("dialing");
    telnyxWasActiveRef.current = false;
    telnyxHangupHandledRef.current = false;
    try {
      const tokenResult = await mintTelnyxToken();
      if (!tokenResult.ok) throw new Error(tokenResult.error);
      const { TelnyxRTC } = await import("@telnyx/webrtc");
      const client = new TelnyxRTC({ login_token: tokenResult.token });
      telnyxClientRef.current = client;
      client.remoteElement = telnyxAudioElement();

      // Mirrors Twilio's device.on('error', ...) above — a signaling-level failure (bad
      // credential, connection rejected) surfaces here, separately from newCall()'s own
      // call-level state machine below.
      client.on("telnyx.error", (err: unknown) => {
        const errObj = err && typeof err === "object" && "error" in err ? (err as { error: unknown }).error : err;
        const message =
          errObj instanceof Error
            ? errObj.message
            : errObj && typeof errObj === "object" && "message" in errObj
              ? String((errObj as { message: unknown }).message)
              : "Telnyx call failed — see browser console.";
        // Full raw payload, since the one-line UI message above can lose detail (e.g. a nested
        // error code) the generic string extraction above didn't know to pull out.
        console.error("useDialerCall: telnyx.error", err);
        if (timerRef.current) clearInterval(timerRef.current);
        setCallError(message);
        setStage("idle");
      });

      // Telnyx reports every call-state change through one generic notification stream rather
      // than Twilio's per-event-type callbacks (accept/disconnect/cancel/error on the Call
      // object) — this switches on notif.call.state instead. State values confirmed against the
      // SDK's own source (team-telnyx/webrtc): new/requesting/trying/recovering/ringing/
      // answering/early/active/held/hangup/destroy/purge.
      client.on("telnyx.notification", (notif: TelnyxNotification) => {
        if (notif.type !== "callUpdate" || !notif.call) return;
        const call = notif.call;
        telnyxCallRef.current = call;
        // call.id is the SDK's own local/session call id, NOT the same string as the Call
        // Control call_control_id the server's webhook (app/api/telnyx/webhook) and
        // dial_auto_outcomes both key off — telnyxIDs is the SDK's own separate accessor for
        // that. Captured on every notification (cheap, idempotent) so whichever handler needs it
        // — the PowerDial auto-outcome check below, or endCallTelnyx()'s REST fallback — has the
        // real id, not this call's local one. Kept as-is once set (may not be populated on every
        // notification), never cleared back to null here.
        telnyxCallControlIdRef.current = call.telnyxIDs?.telnyxCallControlId || telnyxCallControlIdRef.current;
        if (telnyxCallControlIdRef.current) setTelnyxCallControlId(telnyxCallControlIdRef.current);

        if (call.state === "active") {
          if (telnyxWasActiveRef.current) return; // already handled — a call can re-notify 'active' e.g. after unhold
          telnyxWasActiveRef.current = true;
          setStage("connected");
          setElapsed(0);
          timerRef.current = setInterval(() => setElapsed((s) => s + 1), 1000);
        } else if (call.state === "hangup" || call.state === "destroy") {
          // 'hangup' fires first, then 'destroy' — act once, on whichever arrives first.
          if (telnyxHangupHandledRef.current) return;
          telnyxHangupHandledRef.current = true;
          if (timerRef.current) clearInterval(timerRef.current);
          // PowerDial only: this leg spends its whole life parked in a Telnyx conference
          // (app/api/telnyx/webhook's call.initiated handler) — whether the WebRTC SDK ever
          // reported it "active" isn't a reliable signal for whether a human was actually bridged
          // in, unlike the ad-hoc path below. checkAutoOutcome is the one check that tells a
          // machine/no-answer/busy auto-hangup apart from a real call that just ended, mirroring
          // Twilio's isPowerDial short-circuit in startCallReal() above exactly — same reasoning
          // for suppressing the "didn't connect" error message here too.
          if (isPowerDial) {
            const legId = telnyxCallControlIdRef.current;
            if (legId) {
              void checkAutoOutcome("telnyx", legId).then((autoLogged) => {
                if (autoLogged) return;
                setStage((s) => (s === "idle" || s === "logged" ? s : "wrapup"));
              });
            } else {
              setStage((s) => (s === "idle" || s === "logged" ? s : "wrapup"));
            }
          } else if (!telnyxWasActiveRef.current) {
            // call.cause/causeCode (confirmed fields on the SDK's Call class) carry Telnyx's own
            // reason for the hangup — surfaced verbatim rather than translated, since the exact
            // cause-string vocabulary isn't confirmed against a live account yet (see
            // docs/telnyx-dialer.md). Logged in full too, since the UI can only show one line.
            console.error("useDialerCall: Telnyx call ended before going active", {
              state: call.state,
              cause: call.cause,
              causeCode: call.causeCode,
              id: call.id,
            });
            const reason = call.cause ? ` (${call.cause}${call.causeCode ? ` / ${call.causeCode}` : ""})` : "";
            setCallError(`Call didn't connect — no answer or the line rejected it${reason}.`);
            setStage("idle");
          } else {
            setStage((s) => (s === "idle" || s === "logged" ? s : "wrapup"));
          }
        }
      });

      client.on("telnyx.ready", async () => {
        let clientState: string | undefined;
        if (isPowerDial) {
          try {
            const tag = await mintTelnyxPowerDialTag(parallelLines, region);
            if (!tag.ok) {
              await client.disconnect().catch(() => {});
              setCallError(tag.error);
              setStage("idle");
              return;
            }
            clientState = tag.clientState;
          } catch {
            await client.disconnect().catch(() => {});
            setCallError("PowerDial could not authorize this call.");
            setStage("idle");
            return;
          }
        }
        const call = client.newCall({
          destinationNumber: phone,
          callerNumber: tokenResult.callerNumber,
          remoteElement: telnyxAudioElement(),
          // Same destination as always — the AMD/conference-bridge interception happens
          // server-side (app/api/telnyx/webhook's call.initiated handler) on this leg *after* it's
          // already dialing, not by changing what it dials. This tag is the only signal that
          // distinguishes a PowerDial leg from an ordinary ad-hoc call: Telnyx echoes clientState
          // back verbatim as `client_state` on every webhook for this leg. Parallel mode adds
          // `{par, uid}` so the webhook can dial N queue leads at once.
          ...(clientState ? { clientState } : {}),
        });
        telnyxCallRef.current = call;
      });

      client.connect();
    } catch (e) {
      console.error("useDialerCall: startCallTelnyx failed", e);
      const message =
        e instanceof Error
          ? e.message
          : typeof e === "string"
            ? e
            : e && typeof e === "object" && "message" in e
              ? String((e as { message: unknown }).message)
              : JSON.stringify(e);
      setCallError(message || "Could not start the call — no error detail available, check the browser console.");
      setStage("idle");
    }
  }

  // Bug fix (round 1): the rep's end-call button doing nothing for a live Telnyx call. The SDK's
  // own local hangup() (kept below, best-effort) sends a client-side BYE signal — but once a leg
  // is under full Call Control ownership (PowerDial's conferences.create(), app/api/telnyx/webhook),
  // that local signal isn't guaranteed to still have standalone authority over it. hangupTelnyxCall()
  // (app/o/leads/actions.ts) ends it via the Call Control REST API instead, which is always
  // authoritative regardless of how the leg is currently managed — fired for every Telnyx call,
  // not just PowerDial ones, since a plain ad-hoc call should have this same safety net.
  //
  // Bug fix (round 2 — the actual reported bug): round 1 ends the call on Telnyx's platform but
  // still left the UI stage transition entirely to the async telnyx.notification 'hangup'/'destroy'
  // event (the same handler above, lines ~433-472) — a real hangup/destroy notification riding
  // back over the *same* TelnyxRTC WebSocket the rep is stuck on. If that socket is degraded
  // (exactly the situation when a rep most wants to bail — no telnyx.socket.* listener exists to
  // detect this), the REST call above genuinely ends the call, but the browser never learns about
  // it: stage stays stuck on "dialing"/"connected" forever, and DialerDrawer.tsx blocks close()
  // in both of those stages too, so the rep has no escape at all. Fixed by making the click itself
  // authoritative instead of waiting on that confirmation — the REST hangup is already the
  // authoritative termination, so the UI doesn't need to wait for an echo of it back. Mirrors the
  // exact branch logic the notification handler above already uses (isPowerDial ->
  // checkAutoOutcome; else wasActive -> wrap-up, not-yet-active -> idle+error), just run
  // synchronously on click. telnyxHangupHandledRef is set first so a notification that DOES still
  // arrive (healthy-socket case, most of the time) is a no-op via that handler's own guard,
  // instead of a conflicting second transition.
  function endCallTelnyx() {
    telnyxCallRef.current?.hangup().catch(() => {});
    const callControlId = telnyxCallControlIdRef.current;
    if (callControlId) {
      void hangupTelnyxCall(callControlId).catch((e) => {
        console.error("useDialerCall: server-side Telnyx hangup failed", e);
      });
    }

    if (telnyxHangupHandledRef.current) return; // already resolved (e.g. notification beat the click)
    telnyxHangupHandledRef.current = true;
    if (timerRef.current) clearInterval(timerRef.current);

    if (isPowerDial) {
      const legId = callControlId;
      if (legId) {
        void checkAutoOutcome("telnyx", legId).then((autoLogged) => {
          if (autoLogged) return;
          setStage((s) => (s === "idle" || s === "logged" ? s : "wrapup"));
        });
      } else {
        setStage((s) => (s === "idle" || s === "logged" ? s : "wrapup"));
      }
    } else if (!telnyxWasActiveRef.current) {
      setCallError("Call didn't connect — no answer or the line rejected it.");
      setStage("idle");
    } else {
      setStage((s) => (s === "idle" || s === "logged" ? s : "wrapup"));
    }
  }

  /** PowerDial only, called from the 'disconnect' handler above. Checks whether
   *  voice-join.ts/amd-status.ts recorded an auto-outcome for this CallSid (machine detected, or
   *  the outbound leg never connected at all) — if so, logs it as "No answer" itself and returns
   *  true so the caller skips the manual wrap-up UI entirely. Returns false (no side
   *  effect, and no state changed here at all) for a real, human-connected call that just ended
   *  normally, OR if the auto-log write itself failed — in both cases the caller falls through to
   *  the normal rep-driven wrap-up so nothing is silently lost.
   *
   *  Deliberately does NOT touch `stage`/the device here itself: `logCall` — PowerDialQueue's own
   *  `wrappedLogCall` — already calls `dialer.reset()` (which resets stage to "idle" and tears
   *  down the device) once the write succeeds, the same as a rep's manual "Log call & next lead"
   *  click does. Setting stage again here on top of that reset caused a real bug caught before
   *  shipping: PowerDialQueue's JSX has no "logged" branch (logging normally moves straight to the
   *  next lead, never a static "logged" screen), so a stray extra `setStage("logged")` after
   *  reset() already ran left the Active Call panel rendering nothing at all. */
  async function checkAutoOutcome(outcomeProvider: DialerProvider, callId: string): Promise<boolean> {
    let reason: string | null = null;
    try {
      const url = outcomeProvider === "telnyx" ? `/api/telnyx/dial-outcome/${callId}` : `/api/twilio/dial-outcome/${callId}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = (await res.json()) as { ok: boolean; reason?: string | null };
        if (data.ok) reason = data.reason ?? null;
      }
    } catch {
      // Best-effort — a failed check just falls through to the normal manual wrap-up below.
    }
    if (!reason) return false;

    const fd = new FormData();
    fd.set("type", "call");
    fd.set("direction", "outbound");
    fd.set("subject", `Call with ${leadName}`);
    // Every auto-outcome — machine, ring timeout, busy, failed, or canceled — disposes as "No
    // answer" (per direct instruction, not split by reason): none of them ever reached a human,
    // so there's nothing else to disposition it as. The specific reason is still worth keeping
    // somewhere for anyone reviewing the timeline later, so it goes in the notes instead.
    fd.set("body", AUTO_OUTCOME_NOTE[reason] ?? `Auto-disposed — ${reason}.`);
    fd.set("disposition", "no_answer");
    // No occurredAt — see the simulated call-log comment above.
    fd.set("operator", outcomeProvider);
    const result = await logCall(fd);
    if (!result.ok) return false;
    router.refresh();
    return true;
  }

  function logRealCall() {
    if (!disposition) return; // required — see the wrap-up UI in the consuming component
    const fd = new FormData();
    fd.set("type", "call");
    fd.set("direction", "outbound");
    // Server derives the real subject ("Connected — Interested", etc.) from disposition/sentiment
    // when both are present (lib/db/interactions-write.ts) — this is just the pre-disposition
    // fallback in case that ever changes.
    fd.set("subject", `Call with ${leadName}`);
    fd.set("body", notes.trim());
    fd.set("disposition", disposition);
    if (sentiment) fd.set("sentiment", sentiment);
    // No occurredAt — see the simulated call-log comment above.
    // Only ever reachable from a real call (the wrap-up UI that calls this is gated on a real
    // provider being enabled) — never the simulated path, so `provider` always reflects which
    // backend actually placed it.
    fd.set("operator", provider);
    start(async () => {
      const result = await logCall(fd);
      // M64: the write result used to be discarded entirely — a failure (a DB hiccup, a dropped
      // request) was treated exactly like a success: the disposition/notes the rep just filled in
      // were silently lost, with no error shown. Stay on "wrapup" so nothing already typed is
      // lost and the rep can just retry the same click.
      if (!result.ok) {
        setCallError(result.error || "Failed to log the call — try again.");
        return;
      }
      // `logCall` isn't always a plain "write the row" action — for PowerDialQueue it's
      // `wrappedLogCall`, which already calls `dialer.reset()` (→ stage "idle", device torn down)
      // itself once the write succeeds, so the queue can advance to the next lead. Unconditionally
      // setting "logged" here used to stomp straight back over that reset — and since
      // PowerDialQueue's JSX had no "logged" branch at the time, the Active Call panel rendered
      // nothing at all until a full page refresh remounted the component and reinitialized stage
      // to "idle". Real production report: "the green call button doesn't appear until I refresh."
      // The functional update below checks the *latest* pending state, so if reset() already ran
      // first (as it does for PowerDialQueue), "idle" wins and this becomes a no-op; for
      // DialerDrawer/DialpadCall, whose logCall never touches stage itself, this still moves
      // straight to "logged" as before.
      setStage((s) => (s === "idle" ? s : "logged"));
      deviceRef.current?.destroy();
      deviceRef.current = null;
      router.refresh();
    });
  }

  function startCall() {
    // provider only ever steers this when a caller explicitly opts in (DialerDrawer's operator
    // picker) — every pre-existing caller leaves it at the "twilio" default, so this falls
    // through to the exact same twilioEnabled check as before.
    if (provider === "telnyx" && telnyxEnabled) void startCallTelnyx();
    else if (twilioEnabled) void startCallReal();
    else startCallSimulated();
  }

  function endCall() {
    if (provider === "telnyx" && telnyxEnabled) endCallTelnyx();
    else if (twilioEnabled) endCallReal();
    else endCallSimulated();
  }

  function updateDisposition(value: string) {
    setDisposition(value);
    if (value !== SENTIMENT_APPLIES_TO) setSentiment("");
  }

  function updateNotes(value: string) {
    notesTouchedRef.current = true;
    setNotes(value);
  }

  return {
    stage,
    visibleLines,
    elapsed,
    callError,
    notes,
    liveTranscript,
    disposition,
    sentiment,
    pending,
    startCall,
    endCall,
    logRealCall,
    updateDisposition,
    setSentiment,
    updateNotes,
    reset,
    telnyxCallControlId,
  };
}

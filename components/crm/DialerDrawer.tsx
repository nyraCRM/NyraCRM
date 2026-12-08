"use client";
/* Ad-hoc call/text drawer — slides in from the lead's phone number. Call mechanics (device
   connect/disconnect, live-transcript polling, disposition capture, logging) live in
   useDialerCall.ts (extracted here, Phase 2 queue follow-up) so this component and the new native
   power-dial queue (PowerDialQueue.tsx) share one implementation instead of two diverging copies.
   This file is now just the drawer chrome + the text tab (which the queue doesn't need).

   Calling has three paths, chosen by `twilioEnabled`/`telnyxEnabled` (server-computed from
   `twilioConfigured()`/`telnyxConfigured()`) and, when both are configured, a per-call operator
   picker (Phase 1, docs/telnyx-dialer.md):
   - **Simulated** (neither provider configured, still the default in most deployments): ringing →
     connected → a mock live transcript → wrap-up → an auto-generated summary, all client-side
     timers. Unchanged from before — every deployment without a real provider wired up keeps
     working exactly as it did.
   - **Real, Twilio** (`docs/twilio-dialer.md`): the actual `@twilio/voice-sdk` `Device` places a
     browser WebRTC call bridged by Twilio to the lead's number; ending it shows a disposition
     picker + notes (pre-filled from the live transcript) before logging.
   - **Real, Telnyx** (`docs/telnyx-dialer.md`): `@telnyx/webrtc`'s `TelnyxRTC` places the same
     kind of browser WebRTC call via Telnyx instead — same wrap-up UI, minus the live-transcript
     prefill (not built for this backend yet).
   The text tab has its own, independent operator picker (`twilioSmsEnabled`/`telnyxSmsEnabled`,
   from `twilioSmsConfigured()`/`telnyxSmsConfigured()`) — texting doesn't need voice's WebRTC
   setup at all, so a deployment can have one provider for calls and a different one for texts.
   Whichever path placed a call or sent a text, the "log to Activity" step is identical: the same
   `logLeadActivity` server action the manual Log Activity button uses, tagged with which operator
   placed it, so a completed call/text lands in the lead's timeline the same way regardless of
   provider. */
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./icons";
import { formatPhoneDisplay } from "@/lib/leads/phone";
import { fmtDateTime } from "@/lib/format-date";
import { sendDialerSms, sendTelnyxSms, type SendSmsResult } from "@/app/o/leads/actions";
import { CALL_DISPOSITIONS, CALL_SENTIMENTS, SENTIMENT_APPLIES_TO } from "@/lib/dialer/disposition";
import { useDialerCall, fmtTimer, summarizeSimulated, MOCK_TRANSCRIPT } from "./useDialerCall";
import { TranscriptBubbles, TranscriptBubblesFromLines } from "./TranscriptBubbles";
import { Select } from "./Select";
import { ProviderToggle } from "./primitives";
// Type-only — erased at compile time, so this doesn't pull lib/data/messages.ts's DB/server code
// into the client bundle the way importing a real value from it would (same convention
// PowerDialQueue.tsx's QueueState import already follows).
import type { MessageThreadItem } from "@/lib/data/messages";

type Result = { ok: true; message?: string; id?: string } | { ok: false; error: string };
type LogAction = (fd: FormData) => Promise<Result>;

export default function DialerDrawer({
  leadName,
  phone,
  twilioEnabled = false,
  telnyxEnabled = false,
  twilioSmsEnabled = false,
  telnyxSmsEnabled = false,
  callSentimentHistory = [],
  messageThread = [],
  logCall,
  logText,
}: {
  leadName: string;
  phone: string;
  /** Server-computed twilioConfigured() — real Voice SDK when true, the client-side mock when
   *  false (every deployment without Twilio env vars set). */
  twilioEnabled?: boolean;
  /** Server-computed telnyxConfigured() (Phase 1, docs/telnyx-dialer.md) — mirrors twilioEnabled
   *  for the alternate backend. The operator picker below only appears when BOTH this and
   *  twilioEnabled are true (there's an actual choice to make); with only one configured, calling
   *  behaves exactly as it always has, with no picker shown. */
  telnyxEnabled?: boolean;
  /** Server-computed twilioSmsConfigured() — a stricter, texting-specific check than
   *  twilioEnabled (needs a Messaging Service/number configured on top of voice). Kept as its own
   *  prop rather than reusing twilioEnabled, which the text tab used to do — that was only ever
   *  harmless because Twilio SMS was never actually turned on in prod (a real texting-capable
   *  deployment with voice-only Twilio would have silently tried the real send path and failed). */
  twilioSmsEnabled?: boolean;
  /** Server-computed telnyxSmsConfigured() — independent of telnyxEnabled (texting doesn't need
   *  the WebRTC credential/voice setup at all). */
  telnyxSmsEnabled?: boolean;
  /** Past disposition/sentiment history for this lead, from the S9N dialer integration (M28/M29)
   *  — the native path here doesn't log sentiment, only free-text notes. Shown after logging a
   *  new call so the rep has context on how this lead has trended before. Newest first. */
  callSentimentHistory?: { id: string; occurredAt: Date | string; label: string; notes: string | null; disposition: string | null; sentiment: string | null }[];
  /** Real SMS history for the Text tab (bug fix — it used to only ever show the current session's
   *  own sends, never past messages, inbound or outbound). Oldest-first. */
  messageThread?: MessageThreadItem[];
  /** Bound server action — same `logLeadActivity` the Log Activity button uses. */
  logCall: LogAction;
  logText: LogAction;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"call" | "text">("call");
  const [, startText] = useTransition();
  // Defaults to whichever provider is actually configured — only meaningful (and only shown as a
  // picker, see the "idle" stage below) when both are.
  const [provider, setProvider] = useState<"twilio" | "telnyx">(twilioEnabled ? "twilio" : "telnyx");
  const [smsProvider, setSmsProvider] = useState<"twilio" | "telnyx">(twilioSmsEnabled ? "twilio" : "telnyx");

  const dialer = useDialerCall({ leadName, phone, twilioEnabled, telnyxEnabled, provider, logCall });
  const usingTelnyx = provider === "telnyx" && telnyxEnabled;
  // "Is this call attempt using a real backend at all" — was a plain `twilioEnabled` check before
  // the operator picker existed; every UI branch below that used to read twilioEnabled directly to
  // mean "real vs. simulated" now reads this instead, so choosing Telnyx doesn't fall back to
  // looking like the simulated/demo path.
  const usingReal = usingTelnyx || twilioEnabled;
  const usingTelnyxSms = smsProvider === "telnyx" && telnyxSmsEnabled;

  // -- text tab state (not part of useDialerCall — the queue doesn't need texting) --
  // Bug fix: this used to be the *entire* thread, local-only — every open started empty and only
  // ever grew with the current session's own sends, so past messages (and any inbound reply, sent
  // from this session or not) never showed at all. The real thread now arrives as a prop
  // (messageThread — server-fetched, lib/data/messages.ts's deriveMessageThread()); this local
  // state is now only the current session's *in-flight* sends, shown as pending bubbles until a
  // refresh lands the real, DB-confirmed row.
  type PendingMsg = { id: string; text: string; status: "sending" | "sent" | "failed"; error?: string };
  const [pendingLocal, setPendingLocal] = useState<PendingMsg[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);

  // Once router.refresh() (below) lands a fresh messageThread prop, whatever was just sent is now
  // a real row in it — drop the optimistic entries so they don't double-render next to it. Reset
  // during render (React's own "adjusting state when a prop changes" pattern) rather than in a
  // useEffect, which would commit the stale, still-pending bubbles for one extra frame first.
  const [prevMessageThread, setPrevMessageThread] = useState(messageThread);
  if (prevMessageThread !== messageThread) {
    setPrevMessageThread(messageThread);
    setPendingLocal([]);
  }

  function close() {
    // "wrapup" blocks closing on the simulated path (a brief auto-advancing pause), but on the
    // real path it's a manual notes step the rep should be able to abandon (e.g. a misdial) —
    // dialer.reset() below still cleans up the call either way.
    if (dialer.pending || dialer.stage === "dialing" || dialer.stage === "connected" || (dialer.stage === "wrapup" && !usingReal)) return;
    dialer.reset();
    setOpen(false);
    setTab("call");
    setPendingLocal([]);
    setDraft("");
  }

  // ---------------- text tab ----------------
  function sendTextSimulated() {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    const localId = crypto.randomUUID();
    setPendingLocal((t) => [...t, { id: localId, text, status: "sending" }]);
    setDraft("");
    const fd = new FormData();
    fd.set("type", "sms");
    fd.set("direction", "outbound");
    fd.set("subject", "Text sent");
    fd.set("body", text);
    // No occurredAt here — the server defaults to a precise new Date() (see logLeadActivity),
    // which is exactly right for "sending this right now". A previous version sent
    // toISOString().slice(0, 10) (date-only), which parses back as midnight UTC — silently
    // dropping the actual send time and breaking same-day chronological ordering against real
    // (full-precision) inbound replies. Fixed at the root across every call site with the same
    // bug — see this file's sendTextVia() and useDialerCall.ts's three call-logging sites.
    startText(async () => {
      await logText(fd);
      setPendingLocal((t) => t.map((m) => (m.id === localId ? { ...m, status: "sent" } : m)));
      setSending(false);
      router.refresh();
    });
  }

  /** Shared by both real providers below — sends via whichever `sendFn` the caller picked
   *  (sendDialerSms for Twilio, sendTelnyxSms for Telnyx), then logs the same way either way,
   *  tagged with `operator` so the timeline/Calls-tab-equivalent knows which backend sent it. */
  async function sendTextVia(sendFn: (phone: string, text: string) => Promise<SendSmsResult>, operator: "twilio" | "telnyx") {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    const localId = crypto.randomUUID();
    setPendingLocal((t) => [...t, { id: localId, text, status: "sending" }]);
    setDraft("");

    const result = await sendFn(phone, text);
    if (!result.ok) {
      setPendingLocal((t) => t.map((m) => (m.id === localId ? { ...m, status: "failed", error: result.error } : m)));
      setSending(false);
      return;
    }

    const fd = new FormData();
    fd.set("type", "sms");
    fd.set("direction", "outbound");
    fd.set("subject", "Text sent");
    fd.set("body", text);
    // No occurredAt — see sendTextSimulated()'s comment above.
    fd.set("operator", operator);
    fd.set("providerMessageId", result.sid);
    startText(async () => {
      await logText(fd);
      setPendingLocal((t) => t.map((m) => (m.id === localId ? { ...m, status: "sent" } : m)));
      setSending(false);
      router.refresh();
    });
  }

  const displayThread: { id: string; text: string; direction: "inbound" | "outbound"; when: string }[] = [
    ...messageThread.map((m) => ({
      id: m.id,
      text: m.text,
      direction: m.direction,
      when: fmtDateTime(m.occurredAt) + (m.deliveryStatusLabel ? ` · ${m.deliveryStatusLabel}` : ""),
    })),
    ...pendingLocal.map((m) => ({
      id: m.id,
      text: m.text,
      direction: "outbound" as const,
      when: m.status === "sending" ? "Sending…" : m.status === "failed" ? `Failed — ${m.error}` : "Sent",
    })),
  ];

  // Bug fix ("newer messages need to be below the older ones"): displayThread's DOM order was
  // already oldest-first/newest-last (correct), but the scroll container never jumped to the
  // bottom — opening the Text tab on a lead with any history landed at the default scroll
  // position (the top), so the first thing visible was old messages. Depends on `tab`/`open` too
  // (not just message count) so switching to the Text tab or reopening the drawer also lands at
  // the latest message, not just a new send/receive while already on it.
  const threadScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Deferred to the next paint — see MessagesFeed.tsx's identical comment on why a synchronous
    // assignment here isn't reliable.
    const id = requestAnimationFrame(() => {
      const el = threadScrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
    return () => cancelAnimationFrame(id);
  }, [tab, open, displayThread.length]);

  function sendText() {
    if (usingTelnyxSms) void sendTextVia(sendTelnyxSms, "telnyx");
    else if (twilioSmsEnabled) void sendTextVia(sendDialerSms, "twilio");
    else sendTextSimulated();
  }

  return (
    <>
      <button className="contactrow" style={{ background: "none", border: "none", padding: 0, cursor: "pointer", textAlign: "left" }} onClick={() => setOpen(true)}>
        <Icon name="phone" />
        {phone}
      </button>

      {open && (
        <div className="drawer-overlay">
          <div className="drawer">
            <div className="modal-h">
              <span className="ic">
                <Icon name={tab === "call" ? "phone" : "message"} />
              </span>
              <div>
                <h3>{leadName}</h3>
                <span className="sub">{formatPhoneDisplay(phone) ?? phone}</span>
              </div>
              <button type="button" className="x" onClick={close} aria-label="Close">
                <Icon name="x" />
              </button>
            </div>

            <div className="drawer-tabs">
              <button className={"tab" + (tab === "call" ? " on" : "")} onClick={() => setTab("call")}>
                <Icon name="phone" /> Call
              </button>
              <button className={"tab" + (tab === "text" ? " on" : "")} onClick={() => setTab("text")}>
                <Icon name="message" /> Text
              </button>
            </div>

            <div className="drawer-b">
              {tab === "call" && (
                <div className="dial-stage">
                  {dialer.stage === "idle" && (
                    <>
                      <div className="dial-num">Ready to call</div>
                      {/* Operator picker (Phase 1, docs/telnyx-dialer.md) — only shown when there's
                          an actual choice; with just one backend configured, calling behaves
                          exactly as it always has. */}
                      {twilioEnabled && telnyxEnabled && (
                        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, margin: "10px auto 0" }}>
                          <span style={{ fontSize: 11, fontWeight: 600, color: "var(--t72)" }}>Call via</span>
                          <ProviderToggle value={provider} onChange={setProvider} ariaLabel="Call via" />
                        </div>
                      )}
                      {dialer.callError && <div className="err" style={{ marginTop: 8 }}>{dialer.callError}</div>}
                      <div className="dial-ring">
                        <button className="dialbtn" onClick={dialer.startCall} aria-label="Call">
                          <Icon name="phone" />
                        </button>
                      </div>
                    </>
                  )}

                  {dialer.stage === "dialing" && (
                    <>
                      <div className="dial-status">Calling {leadName}…</div>
                      <div className="dial-ring pulsing">
                        <button className="dialbtn end" onClick={dialer.endCall} aria-label="Cancel call">
                          <Icon name="x" />
                        </button>
                      </div>
                    </>
                  )}

                  {dialer.stage === "connected" && (
                    <>
                      <div className="dial-status">Connected</div>
                      <div className="dial-timer">{fmtTimer(dialer.elapsed)}</div>
                      <div className="dial-ring">
                        <button className="dialbtn end" onClick={dialer.endCall} aria-label="End call">
                          <Icon name="x" />
                        </button>
                      </div>
                      {usingTelnyx ? (
                        <div className="transcript-box">
                          <span style={{ opacity: 0.7 }}>
                            Live transcription isn&rsquo;t available for Telnyx calls yet — notes stay blank until you type them below.
                          </span>
                        </div>
                      ) : usingReal ? (
                        <div className="transcript-box">
                          <span className="live" />
                          Transcribing live…
                          <div style={{ marginTop: 8 }}>
                            <TranscriptBubbles lines={dialer.liveTranscript} />
                          </div>
                        </div>
                      ) : (
                        <div className="transcript-box">
                          <span className="live" />
                          Transcribing live…
                          <div style={{ marginTop: 8 }}>
                            <TranscriptBubblesFromLines lines={dialer.visibleLines} />
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {dialer.stage === "wrapup" && !usingReal && (
                    <>
                      <Icon name="sparkles" className="spin" />
                      <div className="dial-status">Generating call notes from the transcript…</div>
                    </>
                  )}

                  {dialer.stage === "wrapup" && usingReal && (
                    <>
                      <div className="dial-status">Call ended · {fmtTimer(dialer.elapsed)}</div>
                      <div className="field full" style={{ marginTop: 12, textAlign: "left" }}>
                        <label htmlFor="dialer-disposition">Disposition</label>
                        <Select
                          id="dialer-disposition"
                          value={dialer.disposition}
                          disabled={dialer.pending}
                          onChange={dialer.updateDisposition}
                          autoFocus
                          options={[{ value: "", label: "Pick what happened…" }, ...CALL_DISPOSITIONS.map((d) => ({ value: d.value, label: d.label }))]}
                        />
                      </div>
                      {dialer.disposition === SENTIMENT_APPLIES_TO && (
                        <div className="field full" style={{ marginTop: 10, textAlign: "left" }}>
                          <label htmlFor="dialer-sentiment">Outcome (optional)</label>
                          <Select
                            id="dialer-sentiment"
                            value={dialer.sentiment}
                            disabled={dialer.pending}
                            onChange={dialer.setSentiment}
                            options={[{ value: "", label: "Not captured" }, ...CALL_SENTIMENTS.map((s) => ({ value: s.value, label: s.label }))]}
                          />
                        </div>
                      )}
                      <div className="field full" style={{ marginTop: 10, textAlign: "left" }}>
                        <label>Notes {dialer.liveTranscript.length > 0 && <span style={{ fontWeight: 400, opacity: 0.7 }}>(pre-filled from the live transcript — edit freely)</span>}</label>
                        <textarea
                          rows={6}
                          placeholder="What happened on the call?"
                          value={dialer.notes}
                          onChange={(e) => dialer.updateNotes(e.target.value)}
                        />
                      </div>
                      {dialer.callError && <div className="err" style={{ marginTop: 10 }}>{dialer.callError}</div>}
                      <button className="pillbtn grad" style={{ marginTop: 12 }} onClick={dialer.logRealCall} disabled={dialer.pending || !dialer.disposition} title={!dialer.disposition ? "Pick a disposition first" : undefined}>
                        <Icon name="check" />
                        {dialer.pending ? "Logging…" : "Log call"}
                      </button>
                    </>
                  )}

                  {dialer.stage === "logged" && (
                    <>
                      <div className="dial-status">Call ended · {fmtTimer(dialer.elapsed)}</div>
                      <div className="logged-chip">
                        <Icon name="check" /> Logged to Activity
                      </div>
                      {!usingReal && (
                        <div className="transcript-box" style={{ marginTop: 14 }}>
                          {summarizeSimulated(leadName, dialer.visibleLines.length ? dialer.visibleLines : MOCK_TRANSCRIPT, dialer.elapsed)}
                        </div>
                      )}
                      {callSentimentHistory.length > 0 && (
                        <div className="transcript-box" style={{ marginTop: 14 }}>
                          <div style={{ fontWeight: 600, marginBottom: 8, color: "var(--text)" }}>Past calls</div>
                          {callSentimentHistory.map((h) => (
                            <div key={h.id} style={{ marginTop: 6 }}>
                              <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                                <span>{h.label}</span>
                                <span style={{ opacity: 0.6, whiteSpace: "nowrap" }}>{fmtDateTime(h.occurredAt)}</span>
                              </div>
                              {h.notes && <div style={{ opacity: 0.65, marginTop: 2 }}>{h.notes}</div>}
                            </div>
                          ))}
                        </div>
                      )}
                      <button className="pillbtn" style={{ marginTop: 16 }} onClick={close}>
                        Close
                      </button>
                    </>
                  )}
                </div>
              )}

              {tab === "text" && (
                <>
                  <div className="sms-thread" ref={threadScrollRef}>
                    {displayThread.length === 0 && <div className="empty">No messages yet — send one below.</div>}
                    {displayThread.map((m) => (
                      <div key={m.id} className={"msg-bubble-row " + (m.direction === "outbound" ? "out" : "in")}>
                        <div className={"msg-bubble " + (m.direction === "outbound" ? "out" : "in")}>{m.text}</div>
                        <span className="msg-bubble-when">{m.when}</span>
                      </div>
                    ))}
                  </div>
                  {/* Operator picker — only shown when there's an actual choice, same rule as
                      the call tab's picker above. */}
                  {twilioSmsEnabled && telnyxSmsEnabled && (
                    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "0 0 8px", fontSize: 11.5, color: "var(--t55)" }}>
                      <span>Text via</span>
                      <ProviderToggle value={smsProvider} onChange={setSmsProvider} ariaLabel="Text via" />
                    </div>
                  )}
                  <div className="sms-compose">
                    <textarea
                      rows={2}
                      placeholder="Write a text…"
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          sendText();
                        }
                      }}
                    />
                    <button className="pillbtn grad" onClick={sendText} disabled={!draft.trim() || sending}>
                      <Icon name="send" />
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

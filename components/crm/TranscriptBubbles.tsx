"use client";
/* Shared live-call transcript renderer (M59) — used by DialerDrawer, PowerDialQueue and
   DialpadCall wherever a call's transcript is shown. Reuses the same chat-bubble visual language
   Messages (components/crm/MessagesFeed.tsx) already established (.msg-bubble-row/.msg-bubble
   in/out) rather than inventing a new pattern, per the user's explicit ask: the rep ("me") on the
   left, the other party on the right — so Rep maps to the "in" (left) variant and everyone else
   (Lead, or an unrecognized speaker label) maps to "out" (right), even though those class names
   originally meant inbound/outbound message direction, not left/right seating. */
export type TranscriptLine = { speaker: string; text: string };

function isRep(speaker: string): boolean {
  return speaker.trim().toLowerCase() === "rep";
}

export function TranscriptBubbles({ lines }: { lines: TranscriptLine[] }) {
  if (lines.length === 0) return <div style={{ opacity: 0.7 }}>Waiting for the first line…</div>;
  return (
    <div className="transcript-bubbles">
      {lines.map((l, i) => (
        <div key={i} className={"msg-bubble-row " + (isRep(l.speaker) ? "in" : "out")}>
          <div className={"msg-bubble " + (isRep(l.speaker) ? "in" : "out")}>{l.text}</div>
        </div>
      ))}
    </div>
  );
}

/** The simulated-call mock transcript is a flat string array with a "Rep: "/"Lead: " prefix baked
 *  into each line (see useDialerCall.ts's MOCK_TRANSCRIPT) rather than the real path's structured
 *  {speaker, text} shape — this splits that prefix back out so the simulated preview gets the same
 *  left/right bubble treatment as a real call instead of a visibly different plain-text list. */
export function TranscriptBubblesFromLines({ lines }: { lines: string[] }) {
  const parsed: TranscriptLine[] = lines.map((line) => {
    const m = /^([^:]+):\s*(.*)$/.exec(line);
    return m ? { speaker: m[1], text: m[2] } : { speaker: "Lead", text: line };
  });
  return <TranscriptBubbles lines={parsed} />;
}

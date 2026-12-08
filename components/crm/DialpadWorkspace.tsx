"use client";
/* Client wrapper for the Calls page's Dialpad tab (app/o/calls/page.tsx) — exists so DialpadCall
   and MessagesFeed, two otherwise-independent siblings, can share state:

   1. Height parity: DialpadCall has no fixed height (grows/shrinks with the call's current
      stage); MessagesFeed's .msg-inbox is fixed at height:min(640px,70vh). alignItems:"stretch"
      (a plain server-rendered flex row can't do this any differently, this isn't why the wrapper
      exists) makes both cards share one bottom edge instead of leaving ragged dead space under
      the shorter dial pad.
   2. Call-awareness: the two panels used to have zero acknowledgment of each other — a rep could
      be mid-live-call, transcript running, and still freely compose/send an unrelated text with
      no visual signal two real actions were happening at once. DialpadCall's onStageChange
      callback (only a plain client component can hold the useState this needs) feeds a small
      status chip in the Messages card's own header. */
import { useState } from "react";
import DialpadCall from "./DialpadCall";
import MessagesFeed from "./MessagesFeed";
import type { CallStage } from "./useDialerCall";
import type { MessageView } from "@/lib/data/messages";

export default function DialpadWorkspace({
  twilioEnabled,
  messageRows,
  twilioSmsEnabled,
  telnyxSmsEnabled,
}: {
  twilioEnabled: boolean;
  messageRows: MessageView[];
  twilioSmsEnabled: boolean;
  telnyxSmsEnabled: boolean;
}) {
  const [callStage, setCallStage] = useState<CallStage>("idle");
  const onACall = callStage !== "idle";

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "stretch" }}>
      <DialpadCall twilioEnabled={twilioEnabled} onStageChange={setCallStage} />
      <div className="card" style={{ flex: 1, minWidth: 320 }}>
        <div className="card-h">
          <h3>Messages</h3>
          {onACall && (
            <div className="r">
              <span className="chip" style={{ color: "var(--mint)", borderColor: "var(--mint)" }}>
                On a call
              </span>
            </div>
          )}
        </div>
        <MessagesFeed rows={messageRows} twilioSmsEnabled={twilioSmsEnabled} telnyxSmsEnabled={telnyxSmsEnabled} />
      </div>
    </div>
  );
}

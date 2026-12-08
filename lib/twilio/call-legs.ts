/* Pure call-leg pairing, split out of costs.ts specifically so CallCostsPanel.tsx (a client
   component) can import pairCallLegs as a real value without pulling in costs.ts's
   getTwilioClient()/the `twilio` SDK — same reason money.ts exists (see its own header): a value
   import (unlike `import type`) bundles the whole module, twilio SDK included, which needs Node's
   tls/net and breaks the browser build. */
import type { CallChargeRow } from "./costs";

/** Every real call this app places is TWO separate Twilio Call resources: the rep's own browser
 *  leg dialing into the TwiML App (direction "inbound" — this app is outgoing-only, see
 *  docs/twilio-dialer.md, so an "inbound" row is never a real prospect calling in) and the leg
 *  that actually reaches the destination number. A direct single-dial's leg is a TwiML-spawned
 *  <Dial><Number> child, so Twilio itself links it back via parentCallSid — reliable. A PowerDial
 *  leg is created by a plain REST call (voice/route.ts), which Twilio does NOT link back to the
 *  browser leg at all, so it's paired by proximity instead: whichever unclaimed outbound-api leg
 *  started closest to this inbound leg, within PAIR_WINDOW_MS. Best-effort by construction — two
 *  different reps power-dialing in the same instant could theoretically cross-pair — but the
 *  period's grand total is unaffected either way since every row (paired or not) is still summed
 *  once, just possibly grouped under the wrong sibling. */
const PAIR_WINDOW_MS = 5000;

export type CallLegPair = {
  key: string;
  /** The leg with the real destination/status/duration — the browser leg's own if none paired. */
  primary: CallChargeRow;
  /** The paired browser (inbound) leg, if one was found. */
  browserLeg: CallChargeRow | null;
};

export function pairCallLegs(rows: CallChargeRow[]): CallLegPair[] {
  const inboundRows = rows.filter((r) => r.direction === "inbound");
  const outboundRows = rows.filter((r) => r.direction !== "inbound");
  const usedOutbound = new Set<string>();
  const usedInbound = new Set<string>();
  const pairs: CallLegPair[] = [];

  for (const inRow of inboundRows) {
    let match = outboundRows.find((o) => !usedOutbound.has(o.sid) && o.parentCallSid === inRow.sid);
    if (!match && inRow.startTime) {
      const inTime = new Date(inRow.startTime).getTime();
      let best: { row: CallChargeRow; delta: number } | null = null;
      for (const o of outboundRows) {
        if (usedOutbound.has(o.sid) || o.direction !== "outbound-api" || !o.startTime) continue;
        const delta = Math.abs(new Date(o.startTime).getTime() - inTime);
        if (delta <= PAIR_WINDOW_MS && (!best || delta < best.delta)) best = { row: o, delta };
      }
      match = best?.row;
    }
    if (match) {
      usedOutbound.add(match.sid);
      usedInbound.add(inRow.sid);
      pairs.push({ key: match.sid, primary: match, browserLeg: inRow });
    }
  }
  // Anything not claimed above (an unpaired browser leg — e.g. a call twiml.reject()ed before any
  // outbound leg was ever created — or an outbound leg whose browser leg fell outside the pairing
  // window) stays visible as its own row rather than being silently dropped.
  for (const r of rows) {
    const claimed = r.direction === "inbound" ? usedInbound.has(r.sid) : usedOutbound.has(r.sid);
    if (!claimed) pairs.push({ key: r.sid, primary: r, browserLeg: null });
  }
  return pairs;
}

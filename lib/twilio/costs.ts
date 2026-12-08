/* Call costs — direct TypeScript port of S9N-Dialer-CompanyAcct's call_charges.js /
   usage_breakdown.js / balance.js Twilio Functions (the "Call costs" page the user asked to bring
   over as-is), rehomed onto this app's own getTwilioClient() instead of a Twilio Serverless
   `context.getTwilioClient()`. Same per-call cost/recording/transcription join logic, same AMD
   usage-record regex match — see docs/twilio-dialer.md for the rest of the dialer's architecture.

   All three calls hit the Twilio REST API directly (no caching) — the Call Costs tab fetches this
   on demand, not on every /o/calls page load. */
import { getTwilioClient } from "./client";

export type CallChargeRow = {
  sid: string;
  to: string;
  from: string;
  direction: string;
  status: string;
  startTime: string | null; // ISO
  duration: number;
  price: number | null;
  recording: number;
  transcription: number;
  /** Set by Twilio only for a TwiML-verb-spawned child call (e.g. a direct single-dial's
   *  <Dial><Number> leg) — null for a REST-API-created call (PowerDial's outbound-api leg has no
   *  such link back to the browser's own inbound leg, see pairCallLegs() below). */
  parentCallSid: string | null;
};

export type CallChargesResult = {
  since: string;
  currency: string;
  totalCalls: number;
  pricedCalls: number;
  unpricedCalls: number;
  totalCharges: number; // voice/telephony only
  totalRecording: number;
  totalTranscription: number;
  recordedCalls: number;
  byDay: Record<string, { calls: number; cost: number }>;
  calls: CallChargeRow[];
};

/** Every call since `since` (and, if given, strictly before `until` — both YYYY-MM-DD, `until`
 *  exclusive so a caller passes the day AFTER the last day they want included), joined to its
 *  recording + transcription charge by callSid, plus a per-day breakdown and period totals per
 *  cost type. Twilio's own `price` fields are negative (a charge) and may be null until the
 *  call/recording finalizes — surfaced here as positive. */
export async function getCallCharges(since: string, until?: string): Promise<CallChargesResult> {
  const client = getTwilioClient();
  const startTimeAfter = new Date(`${since}T00:00:00Z`);
  const startTimeBefore = until ? new Date(`${until}T00:00:00Z`) : undefined;

  const calls = await client.calls.list({ startTimeAfter, ...(startTimeBefore && { startTimeBefore }), limit: 5000 });

  // Recordings (attributed to a call via callSid) — best-effort, a permissions/API error here must
  // not break the calls view.
  const recByCall = new Map<string, number>();
  const recSidToCall = new Map<string, string>();
  let totalRecording = 0;
  let recordedCalls = 0;
  try {
    const recordings = await client.recordings.list({ dateCreatedAfter: startTimeAfter, ...(startTimeBefore && { dateCreatedBefore: startTimeBefore }), limit: 5000 });
    for (const r of recordings) {
      if (r.callSid) recSidToCall.set(r.sid, r.callSid);
      const c = r.price != null ? Math.abs(parseFloat(r.price)) : 0;
      if (r.callSid) {
        if (!recByCall.has(r.callSid)) {
          recByCall.set(r.callSid, 0);
          recordedCalls++;
        }
        recByCall.set(r.callSid, (recByCall.get(r.callSid) ?? 0) + c);
      }
      totalRecording += c;
    }
  } catch {
    // recordings unavailable — leave zeros
  }

  // Transcriptions (join transcription -> recording -> call). This only ever finds anything for
  // the CLASSIC per-recording Transcriptions resource (opt-in, requested against a completed
  // Recording) — not this app's actual transcription mechanism. app/api/twilio/voice/route.ts
  // always starts a <Start><Transcription> (real-time) session on every call instead, which bills
  // through Twilio Usage Records under its own category, has no per-call Price field, and isn't
  // enumerable via client.transcriptions.list() at all (confirmed against Twilio's docs for the
  // real-time Transcriptions subresource). So this block legitimately returns zero every time for
  // this app's calls — that's not a bug here, it's just the wrong API for what's actually being
  // billed. Kept anyway (harmless, correct if classic transcription is ever also used) — the real
  // total comes from getUsageBreakdown()'s `transcription` field below, which CallCostsPanel folds
  // in as an account-level add-on (same treatment as AMD, which has the identical "not attributable
  // per call" limitation).
  const transByCall = new Map<string, number>();
  let totalTranscription = 0;
  try {
    const transcriptions = await client.transcriptions.list({ limit: 2000 });
    for (const t of transcriptions) {
      const created = t.dateCreated ? new Date(t.dateCreated) : null;
      if (created && created < startTimeAfter) continue; // outside range
      if (created && startTimeBefore && created >= startTimeBefore) continue; // outside range
      const c = t.price != null ? Math.abs(Number(t.price)) : 0;
      const callSid = recSidToCall.get(t.recordingSid);
      if (callSid) transByCall.set(callSid, (transByCall.get(callSid) ?? 0) + c);
      totalTranscription += c;
    }
  } catch {
    // transcriptions unavailable — leave zeros
  }

  let total = 0;
  let priced = 0;
  let unpriced = 0;
  let currency = "USD";
  const byDay: Record<string, { calls: number; cost: number }> = {};
  const rows: CallChargeRow[] = [];

  for (const c of calls) {
    const cost = c.price != null ? Math.abs(parseFloat(c.price)) : null;
    if (cost != null) {
      total += cost;
      priced++;
      if (c.priceUnit) currency = c.priceUnit;
    } else {
      unpriced++;
    }
    const rec = recByCall.get(c.sid) ?? 0;
    const tra = transByCall.get(c.sid) ?? 0;
    const day = c.startTime ? new Date(c.startTime).toISOString().slice(0, 10) : "unknown";
    if (!byDay[day]) byDay[day] = { calls: 0, cost: 0 };
    byDay[day].calls++;
    if (cost != null) byDay[day].cost += cost;
    byDay[day].cost += rec + tra;
    rows.push({
      sid: c.sid,
      to: c.to,
      from: c.from,
      direction: c.direction,
      status: c.status,
      startTime: c.startTime ? new Date(c.startTime).toISOString() : null,
      duration: parseInt(c.duration || "0", 10) || 0,
      price: cost != null ? Number(cost.toFixed(4)) : null,
      recording: rec ? Number(rec.toFixed(4)) : 0,
      transcription: tra ? Number(tra.toFixed(4)) : 0,
      parentCallSid: c.parentCallSid || null,
    });
  }
  for (const d of Object.keys(byDay)) byDay[d].cost = Number(byDay[d].cost.toFixed(4));

  return {
    since,
    currency,
    totalCalls: calls.length,
    pricedCalls: priced,
    unpricedCalls: unpriced,
    totalCharges: Number(total.toFixed(4)),
    totalRecording: Number(totalRecording.toFixed(4)),
    totalTranscription: Number(totalTranscription.toFixed(4)),
    recordedCalls,
    byDay,
    calls: rows,
  };
}

export type UsageAgg = { price: number; count: number; cats: string[] };
export type UsageBreakdownResult = {
  since: string;
  endDate: string;
  currency: string;
  amd: UsageAgg;
  recordingStorage: UsageAgg;
  transcription: UsageAgg;
  /** Everything else Twilio billed this period that isn't a voice-call leg (already counted via
   *  getCallCharges' calls.list()) or one of the three named add-ons above — chiefly SMS/MMS
   *  (this app sends real texts, see app/o/leads/actions.ts's sendDialerSms) and phone-number
   *  rental, but genuinely anything: this account's usage.records.list() call already fetches the
   *  full ledger for the period, this just stops discarding the rows nothing else claims. */
  other: UsageAgg;
  records: { category: string; description: string; count: number; countUnit: string; usage: number; usageUnit: string; price: number; currency: string }[];
};

const AMD_RX = /machine[\s-]*detection|answering[\s-]*machine|(^|[^a-z])amd([^a-z]|$)/i;
const RECORDING_STORAGE_RX = /recording\s*storage/i;
// Real-time Voice transcription (<Start><Transcription>, app/api/twilio/voice/route.ts) bills
// through Usage Records like AMD does — no confirmed public slug for it either, so matched the same
// way: a broad description/category regex, with the raw record list returned for tuning if this
// ever misses. Deliberately excludes "recording" so a future classic-transcription record (already
// covered separately, per-call, in getCallCharges()) doesn't get double-counted here too.
const TRANSCRIPTION_RX = /transcri|speech[\s-]*recognition/i;
// Voice-call usage (however Twilio slugs it — "calls", "calls-outbound", "calls-client", etc.) is
// already counted per-leg via getCallCharges()'s calls.list(), so it's excluded from `other` below
// to avoid double-counting — everything else genuinely isn't tracked anywhere else in this app.
const CALL_RX = /call/i;

/** Authoritative per-cost-type spend pulled from Twilio Usage Records, for the costs that aren't
 *  attributable per call — chiefly Answering Machine Detection, recording storage, and (since this
 *  app only ever uses real-time transcription, not the classic per-recording kind) transcription
 *  itself. These category slugs aren't publicly documented, so each is matched by description/
 *  category regex; the raw record list is returned too so a missed match can be tuned against the
 *  real slug. */
export async function getUsageBreakdown(since: string, until?: string): Promise<UsageBreakdownResult> {
  const client = getTwilioClient();
  // `until` (exclusive, same convention as getCallCharges) is the day AFTER the last day wanted —
  // Twilio's endDate is itself inclusive, so back it off by one day when given; open-ended ranges
  // (no `until`) keep the old "through today" behavior.
  const endDate = until ? new Date(new Date(`${until}T00:00:00Z`).getTime() - 86400000) : new Date();
  const endDateStr = endDate.toISOString().slice(0, 10);

  const records = await client.usage.records.list({
    startDate: new Date(`${since}T00:00:00Z`),
    endDate,
    limit: 500,
  });

  const rows = records
    .map((r) => ({
      category: r.category,
      description: r.description,
      count: r.count != null ? Number(r.count) : 0,
      countUnit: r.countUnit,
      usage: r.usage != null ? Number(r.usage) : 0,
      usageUnit: r.usageUnit,
      price: r.price != null ? Math.abs(Number(r.price)) : 0,
      currency: r.priceUnit || "USD",
    }))
    // Twilio's Usage Categories include "totalprice" — a rollup row for the account's ENTIRE spend
    // across every other category, not a real line item. Left in, it would land straight in
    // `other` below and roughly double whatever this account actually billed. Dropped unconditionally,
    // not just excluded from `other`, since nothing here should ever sum it.
    .filter((r) => r.category !== "totalprice")
    .filter((r) => r.price > 0 || r.count > 0);

  function agg(slugs: string[] | null, rx: RegExp | null): UsageAgg {
    const m = rows.filter((r) => (slugs && slugs.indexOf(r.category) >= 0) || (rx && (rx.test(r.description || "") || rx.test(r.category || ""))));
    return {
      price: Number(m.reduce((s, x) => s + x.price, 0).toFixed(4)),
      count: m.reduce((s, x) => s + x.count, 0),
      cats: m.map((x) => x.category),
    };
  }

  const amd = agg(null, AMD_RX);
  const recordingStorage = agg(["recordingstorage", "recording-storage"], RECORDING_STORAGE_RX);
  const transcription = agg(null, TRANSCRIPTION_RX);
  const namedCats = new Set([...amd.cats, ...recordingStorage.cats, ...transcription.cats]);
  const other = (() => {
    const m = rows.filter((r) => !namedCats.has(r.category) && !CALL_RX.test(r.category || "") && !CALL_RX.test(r.description || ""));
    return {
      price: Number(m.reduce((s, x) => s + x.price, 0).toFixed(4)),
      count: m.reduce((s, x) => s + x.count, 0),
      cats: m.map((x) => x.category),
    };
  })();
  const currency = rows.length ? rows[0].currency : "USD";

  return { since, endDate: endDateStr, currency, amd, recordingStorage, transcription, other, records: rows };
}

// Call-leg pairing (pairCallLegs/CallLegPair) lives in ./call-legs.ts, not here — CallCostsPanel.tsx
// (a client component) needs to import it as a real value, and a value import of this file would
// drag getTwilioClient()/the `twilio` SDK (Node-only) into the browser bundle. See that file's header.

export type BalanceResult = { balance: number; currency: string };

export async function getAccountBalance(): Promise<BalanceResult> {
  const client = getTwilioClient();
  const bal = await client.balance.fetch();
  return { balance: parseFloat(bal.balance), currency: bal.currency };
}

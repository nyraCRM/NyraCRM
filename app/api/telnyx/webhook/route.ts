/* Telnyx webhook receiver — one URL for both the Credential Connection (voice) and the Messaging
   Profile (sms) in the Portal, dispatching on the unwrapped event's data.event_type.

   Voice — PowerDial (docs/telnyx-dialer.md), mirroring Twilio's own queue power-dial flow
   (app/api/twilio/voice.ts + voice-join.ts + amd-status.ts) but built on Telnyx's Call Control
   primitives instead of TwiML, since Telnyx has no synchronous "what should this call do"
   callback the way Twilio's TwiML App does — a browser-to-PSTN WebRTC call just auto-routes with
   no interception point (Phase 1's own reasoning for why this route used to be a pure
   placeholder). Verified against the real `telnyx` SDK's own type definitions, not guessed:

   - `client.conferences.create({ call_control_id, name })` — Telnyx's own docs: "Create a
     conference from an EXISTING call leg... the call will be automatically bridged to the
     conference," regardless of what that leg was already doing. This is what lets us intercept
     the browser's own leg (which is already mid-dial toward the lead by the time call.initiated
     fires) without ever needing to change what number it dials — the direct analogue of Twilio's
     `<Dial><Conference>` rendezvous, just invoked via REST instead of returned as TwiML.
   - Tagging: components/crm/useDialerCall.ts's startCallTelnyx() sets `clientState` on
     `newCall()` (a real field on @telnyx/webrtc's ICallOptions) only when PowerDial is on: Telnyx
     echoes it back verbatim as `client_state` on every webhook for that leg, including
     call.initiated — an ordinary DialerDrawer ad-hoc call sends none, so this is how a PowerDial
     leg is told apart from a plain one.
   - AMD: the REST-dialed PSTN leg (calls.dial with answering_machine_detection: "detect") reports
     call.machine.detection.ended with result: 'human' | 'machine' | 'not_sure'. Same conservative
     posture as Twilio's M63 fix — only a *positive* "human" bridges; "not_sure" is not treated as
     good enough (an inconclusive AMD result left bridged indefinitely was a real Twilio production
     bug once already).
   - call.hangup with a terminal pre-answer cause (no_answer/timeout/user_busy/call_rejected/
     originator_cancel) — the leg never reached AMD at all — gets the same auto-outcome-then-
     hangup-parent treatment as amd-status/route.ts.

   Correlation rides on signed `client_state`, not a DB table — the PSTN leg's own
   client_state carries the agent leg's call_control_id and the conference id it was dialed with,
   mirroring how Twilio's flow keys off `parentCallSid` in query params rather than a lookup table.

   SMS events: real work — message.received writes an inbound interactions row via
   lib/telnyx/ingest.ts's ingestInboundTelnyxSms(), unchanged from Phase 1. message.sent/
   message.finalized (delivery-status tracking) update the *outbound* row this app itself created
   when it sent the text, matched by payload.id === interactions.providerMessageId (set by
   sendTelnyxSms, app/o/leads/actions.ts) — the Twilio counterpart is a separate dedicated route
   (app/api/twilio/sms-status) since Twilio requires an explicit statusCallback URL per send,
   where Telnyx just delivers every message-related event to this one already-configured webhook
   URL, so no new Portal configuration is needed for this half of the feature. Status values per
   Telnyx's own docs: queued/sending/sent/delivered/sending_failed/delivery_failed/
   delivery_unconfirmed — stored verbatim, not remapped, same posture the Twilio route takes with
   Twilio's own MessageStatus strings (the two providers' vocabularies are read as-is, not forced
   into one shared enum, since interactions.deliveryStatus is just a display string, not a value
   any pipeline/rule logic branches on today).

   The endpoint rejects unverified deliveries before dispatch. Processing failures after
   verification are logged and acknowledged to avoid repeatedly dispatching the same event. */
import { readTelnyxCallState, signTelnyxCallState } from "@/lib/telnyx/call-state";
import { findUserById } from "@/lib/auth/users";
import { canWrite } from "@/lib/auth/rbac";
import type { Role } from "@/lib/auth/config";
import { hasDb, getDb } from "@/lib/db/client";
import { getTelnyxClient, telnyxCallerNumber, telnyxConnectionId, telnyxPublicKey } from "@/lib/telnyx/client";
import { verifyTelnyxSignature } from "@/lib/telnyx/verifyWebhook";
import { ingestInboundTelnyxSms } from "@/lib/telnyx/ingest";
import { recordAutoOutcome, type AutoOutcomeReason } from "@/lib/db/dial-auto-outcomes";
import { updateDeliveryStatus } from "@/lib/db/interactions-write";
import { listCallableQueueLeads, bringLeadToFront } from "@/lib/db/dial-queue";
import { isDialRegion } from "@/lib/dialer/region";
import {
  MAX_PARALLEL_LINES,
  openParallelSession,
  getParallelSession,
  claimParallelWinner,
  markParallelLegEnded,
} from "@/lib/db/dial-parallel";
import type Telnyx from "telnyx";

export const runtime = "nodejs";

// Same rationale/values as app/api/twilio/voice/route.ts's own constants — kept identical so the
// two providers behave the same from the rep's perspective.
const MAX_CALL_SECS = 900;
const RING_TIMEOUT_SECS = 55;

type TelnyxEvent = {
  data?: {
    event_type?: string;
    payload?: {
      call_control_id?: string;
      client_state?: string;
      result?: "human" | "machine" | "not_sure";
      hangup_cause?: string;
      to?: string;
      // SMS payload shapes `from` as { phone_number }; call payloads shape it as a plain string —
      // left untyped here and cast per-branch rather than picking one shape for both.
      from?: unknown;
      // SMS-only shape
      id?: string;
      text?: string;
    };
  };
};

type AgentTag = { pd: 1; par?: number; uid?: string; rg?: string };
type PstnTag = { parentId: string; conferenceId: string; leadId?: string };
// message.sent/message.finalized shape `to` as a per-recipient array (unlike the plain-string
// `to` the call payloads above use for the same JSON key) — cast locally rather than widening the
// shared TelnyxEvent.payload.to field, same "left untyped, cast per-branch" convention `from`
// already follows there.
type SmsStatusPayload = { id?: string; to?: { status?: string }[] };

// Telnyx's raw hangup_cause -> our own reason vocabulary. Only causes that mean "this leg never
// got far enough to run AMD at all" are mapped — a normal post-bridge hangup (normal_clearing) or
// one we triggered ourselves after a machine/non-human result is deliberately left unmapped, same
// as amd-status.ts leaving Twilio's non-terminal statuses alone.
const HANGUP_REASON: Record<string, AutoOutcomeReason> = {
  no_answer: "no_answer",
  timeout: "no_answer",
  user_busy: "busy",
  call_rejected: "failed",
  originator_cancel: "canceled",
  not_found: "failed",
};

async function dialPstnLeg(
  client: Telnyx,
  args: { connectionId: string; callerNumber: string; to: string; tag: PstnTag }
) {
  const res = await client.calls.dial({
    connection_id: args.connectionId,
    from: args.callerNumber,
    to: args.to,
    answering_machine_detection: "detect",
    timeout_secs: RING_TIMEOUT_SECS,
    time_limit_secs: MAX_CALL_SECS,
    client_state: await signTelnyxCallState("pstn", args.tag),
  });
  return res.data?.call_control_id ?? null;
}

async function handlePowerDialInitiated(client: Telnyx, agentLegId: string, to: string, tag: AgentTag) {
  const callerNumber = telnyxCallerNumber();
  const connectionId = telnyxConnectionId();
  if (!callerNumber || !connectionId) {
    console.error("telnyx webhook: PowerDial call.initiated but TELNYX_CONNECTION_ID/TELNYX_CALLER_NUMBER missing");
    return;
  }

  const conference = await client.conferences.create({
    call_control_id: agentLegId,
    name: "pd_" + agentLegId,
  });
  const conferenceId = conference.data?.id;
  if (!conferenceId) {
    console.error("telnyx webhook: conferences.create returned no id, aborting PowerDial leg");
    return;
  }

  const par = Math.min(MAX_PARALLEL_LINES, Math.floor(tag.par ?? 1));
  if (par >= 2 && tag.uid && hasDb()) {
    const targets = await listCallableQueueLeads(getDb(), tag.uid, par, isDialRegion(tag.rg) ? tag.rg : undefined);
    if (targets.length >= 2) {
      const legs: { id: string; leadId: string }[] = [];
      for (const lead of targets) {
        const id = await dialPstnLeg(client, {
          connectionId,
          callerNumber,
          to: lead.phone,
          tag: { parentId: agentLegId, conferenceId, leadId: lead.id },
        }).catch((e) => {
          console.error(`telnyx webhook: parallel dial failed for lead ${lead.id}`, e);
          return null;
        });
        if (id) legs.push({ id, leadId: lead.id });
      }
      if (legs.length >= 2) {
        await openParallelSession(getDb(), { parentId: agentLegId, ownerId: tag.uid, conferenceId, legs });
        return;
      }
      // One (or zero) legs actually placed — fall through to the single-line dial of `to`.
    }
  }

  await dialPstnLeg(client, {
    connectionId,
    callerNumber,
    to,
    tag: { parentId: agentLegId, conferenceId },
  });
}

async function endLegs(client: Telnyx, ...callControlIds: string[]) {
  await Promise.all(
    callControlIds.map((id) =>
      client.calls.actions.hangup(id, {}).catch((e) => {
        console.error(`telnyx webhook: failed to hang up ${id}`, e);
      })
    )
  );
}

async function finishParallelIfQuiet(client: Telnyx, parentId: string, reason: AutoOutcomeReason) {
  if (hasDb()) {
    await recordAutoOutcome(getDb(), parentId, reason).catch((e) => {
      console.error("telnyx webhook: failed to record auto-outcome", e);
    });
  }
  await endLegs(client, parentId);
}

async function handleParallelHuman(client: Telnyx, pstnLegId: string, tag: PstnTag) {
  if (!hasDb() || !tag.leadId) {
    await client.conferences.actions.join(tag.conferenceId, { call_control_id: pstnLegId });
    return;
  }
  const won = await claimParallelWinner(getDb(), tag.parentId, pstnLegId, tag.leadId);
  if (!won) {
    await endLegs(client, pstnLegId);
    return;
  }
  await client.conferences.actions.join(tag.conferenceId, { call_control_id: pstnLegId });
  const session = await getParallelSession(getDb(), tag.parentId);
  const siblings = (session?.legs ?? []).map((l) => l.id).filter((id) => id !== pstnLegId);
  if (siblings.length) await endLegs(client, ...siblings);
  if (session?.ownerId && tag.leadId) {
    await bringLeadToFront(getDb(), session.ownerId, tag.leadId).catch((e) => {
      console.error("telnyx webhook: bringLeadToFront failed", e);
    });
  }
}

async function handleMachineDetectionEnded(client: Telnyx, pstnLegId: string, tag: PstnTag, result: string | undefined) {
  const session = hasDb() ? await getParallelSession(getDb(), tag.parentId) : null;
  if (session) {
    if (result === "human") {
      await handleParallelHuman(client, pstnLegId, tag);
      return;
    }
    const reason: AutoOutcomeReason = result === "machine" ? "machine" : "unknown";
    const { hasWinner, ringingLeft } = await markParallelLegEnded(getDb(), tag.parentId, pstnLegId);
    await endLegs(client, pstnLegId);
    if (!hasWinner && ringingLeft === 0) await finishParallelIfQuiet(client, tag.parentId, reason);
    return;
  }

  if (result === "human") {
    await client.conferences.actions.join(tag.conferenceId, { call_control_id: pstnLegId });
    return;
  }
  const reason: AutoOutcomeReason = result === "machine" ? "machine" : "unknown"; // not_sure (or any unexpected value) -> unknown, same conservative posture as voice-join.ts's M63 fix
  if (hasDb()) {
    await recordAutoOutcome(getDb(), tag.parentId, reason).catch((e) => {
      console.error("telnyx webhook: failed to record auto-outcome", e);
    });
  }
  await endLegs(client, pstnLegId, tag.parentId);
}

async function handleTerminalHangup(client: Telnyx, pstnLegId: string | undefined, tag: PstnTag, reason: AutoOutcomeReason) {
  const session = hasDb() ? await getParallelSession(getDb(), tag.parentId) : null;
  if (session) {
    if (session.winnerLegId) return; // a human already won — this is a losing/sibling hangup
    if (pstnLegId) {
      const { hasWinner, ringingLeft } = await markParallelLegEnded(getDb(), tag.parentId, pstnLegId);
      if (hasWinner || ringingLeft > 0) return;
    }
    await finishParallelIfQuiet(client, tag.parentId, reason);
    return;
  }

  if (hasDb()) {
    await recordAutoOutcome(getDb(), tag.parentId, reason).catch((e) => {
      console.error("telnyx webhook: failed to record auto-outcome", e);
    });
  }
  await endLegs(client, tag.parentId);
}

export async function POST(req: Request) {
  const publicKey = telnyxPublicKey();
  if (!publicKey) return new Response(null, { status: 503 });

  const raw = await req.text();
  const headers: Record<string, string> = {};
  req.headers.forEach((v, k) => {
    headers[k] = v;
  });

  const valid = await verifyTelnyxSignature(raw, headers, publicKey).catch(() => false);
  if (!valid) return new Response(null, { status: 401 });

  try {
    const client = getTelnyxClient();
    const event = JSON.parse(raw) as TelnyxEvent;
    const eventType = event.data?.event_type ?? "unknown event_type";
    const payload = event.data?.payload;
    console.log(`telnyx webhook: ${eventType}`);

    if (eventType === "message.received" && hasDb()) {
      const from = (payload?.from as { phone_number?: string } | undefined)?.phone_number;
      if (payload?.id && from) {
        await ingestInboundTelnyxSms(getDb(), {
          messageId: payload.id,
          from,
          body: payload.text ?? null,
        }).catch((e) => {
          console.error("telnyx webhook: ingestInboundTelnyxSms failed", e);
        });
      } else {
        console.warn("telnyx webhook: message.received missing id/from", payload);
      }
    } else if ((eventType === "message.sent" || eventType === "message.finalized") && hasDb()) {
      const smsPayload = payload as SmsStatusPayload | undefined;
      const status = smsPayload?.to?.[0]?.status;
      if (smsPayload?.id && status) {
        await updateDeliveryStatus(getDb(), smsPayload.id, status).catch((e) => {
          console.error("telnyx webhook: updateDeliveryStatus failed", e);
        });
      }
    } else if (eventType === "call.initiated") {
      const tag = await readTelnyxCallState("agent", payload?.client_state);
      if (tag?.pd === 1 && hasDb() && payload?.call_control_id && payload?.to) {
        const user = await findUserById(getDb(), tag.uid);
        if (!user?.active || !canWrite(user.role as Role)) return new Response(null, { status: 200 });
        await handlePowerDialInitiated(client, payload.call_control_id, payload.to, tag).catch((e) => {
          console.error("telnyx webhook: PowerDial call.initiated handling failed", e);
        });
      }
    } else if (eventType === "call.machine.detection.ended") {
      const tag = await readTelnyxCallState("pstn", payload?.client_state);
      if (tag?.parentId && tag.conferenceId && payload?.call_control_id) {
        await handleMachineDetectionEnded(client, payload.call_control_id, tag, payload.result).catch((e) => {
          console.error("telnyx webhook: call.machine.detection.ended handling failed", e);
        });
      }
    } else if (eventType === "call.hangup") {
      const tag = await readTelnyxCallState("pstn", payload?.client_state);
      const reason = tag ? HANGUP_REASON[payload?.hangup_cause ?? ""] : undefined;
      if (tag?.parentId && reason) {
        await handleTerminalHangup(client, payload?.call_control_id, tag, reason).catch((e) => {
          console.error("telnyx webhook: call.hangup handling failed", e);
        });
      }
    }
  } catch (e) {
    // Signature failures have already returned. Log processing errors without retrying side effects.
    console.warn("telnyx webhook: could not process", e instanceof Error ? e.message : e);
  }

  return new Response(null, { status: 200 });
}

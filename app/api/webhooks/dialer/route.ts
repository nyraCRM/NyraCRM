/* S9N Power Dialer → Engine inbound webhook.
   Two dialer-side callers share this one endpoint, distinguished by payload shape:
   - `update.js` POSTs a single call-outcome object right after logging a disposition (same
     place it already pushes to Lemlist + Google Sheets).
   - `upload.js` POSTs `{ contacts: [...] }` — every contact it queues to call (CSV upload or a
     Lemlist campaign pull), so a Lead exists here *before* the call happens.
   See S9N-Dialer-CompanyAcct's update.js/upload.js. The dialer frontend itself is embedded
   read-only (app/o/calls); this is the one seam where its data lands in our own DB so it shows
   up on the Lead/Opportunity timeline.

   Security: same shared-secret pattern as app/api/webhooks/lemlist — Twilio Functions don't
   HMAC-sign outbound fetches, so the endpoint is guarded by `?token=` (or `x-webhook-token`).

   Idempotency: call-outcome writes go through ingestDialerCall(), which de-dups on the Twilio
   CallSid. Queue-sync writes go through syncDialerQueueContacts(), which matches before
   creating so re-queueing the same contacts never duplicates a Lead. */
import { getDb, hasDb } from "@/lib/db/client";
import { tokenAuthError, webhookFail } from "@/lib/webhooks/fail";
import { ingestDialerCall, syncDialerQueueContacts, type DialerCallPayload, type DialerQueuedContact } from "@/lib/dialer/ingest";

export const runtime = "nodejs";
export const maxDuration = 60; // a CSV-sourced queue-sync batch can be up to ~100 contacts

export async function POST(req: Request) {
  const authError = tokenAuthError(req, "DIALER_WEBHOOK_SECRET"); // fails closed when unset
  if (authError) return webhookFail("dialer", 401, authError);

  // Can't persist without a database — ack with 200 so the dialer doesn't retry-storm.
  if (!hasDb()) {
    return webhookFail("dialer", 200, "no database connected; event dropped");
  }

  let payload: DialerCallPayload | { contacts: DialerQueuedContact[] };
  try {
    payload = await req.json();
  } catch {
    return webhookFail("dialer", 400, "body is not valid JSON");
  }

  try {
    if ("contacts" in payload && Array.isArray(payload.contacts)) {
      const result = await syncDialerQueueContacts(getDb(), payload.contacts);
      return Response.json({ ok: true, result });
    }
    const result = await ingestDialerCall(getDb(), payload as DialerCallPayload);
    return Response.json({ ok: true, result });
  } catch (err) {
    // Swallow failures behind a 200 — same tolerance as the lemlist webhook, so the dialer
    // doesn't retry-storm on one bad row.
    return webhookFail("dialer", 200, `ingest failed: ${(err as Error).message}`);
  }
}

/** Lightweight liveness check for the endpoint (does not accept events). */
export async function GET() {
  return Response.json({ ok: true, endpoint: "dialer-webhook", db: hasDb() });
}

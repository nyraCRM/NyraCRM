/* Lemlist → Engine inbound webhook.
   Lemlist POSTs here in near-real-time on campaign activity (replies, intent, unsub, bounce…). The
   payload signals that something happened but may not carry the full body/profile — we store what
   the event has and hydrate the rest via the API elsewhere.

   Security: lemlist does not HMAC-sign webhooks, so the endpoint is guarded by a shared secret
   passed as `?token=` (or an `x-webhook-token` header). Register with:
     create_webhook({ targetUrl: "https://<host>/api/webhooks/lemlist?token=<LEMLIST_WEBHOOK_SECRET>" })

   Idempotency: activity writes go through ingestLemlistActivity(), de-duped on the activity id, so
   lemlist's retries (any non-2xx is retried) and the reconciliation poll are both safe. Lead
   creation/matching writes go through ingestLemlistLeadAdded(), which dedups by email (falling
   back to lemlistLeadId) before ever inserting a Lead, so a retried event there is also safe.

   Lead creation on first touch: lemlist has no "lead added to campaign" webhook event at all — its
   full real event catalog (confirmed 2026-08-04 straight from the Create Webhook dialog's Events
   list) is entirely activity-triggered, not membership-triggered. FIRST_TOUCH_TYPES below is the
   practical substitute: the first outbound message on any channel is the earliest real signal
   lemlist publishes that a lead is now live in a campaign. These events get BOTH treatments — the
   existing ingestLemlistActivity() call (unchanged, still logs the interaction on the timeline
   exactly as before) AND a new ingestLemlistLeadAdded() call (creates the Lead if it doesn't exist
   yet, or if it does, patches the campaign id and gets it into the owner's call queue). Every other
   event type keeps going through ingestLemlistActivity() alone, same as before this addition. */
import { getDb, hasDb } from "@/lib/db/client";
import { ingestLemlistActivity, ingestLemlistLeadAdded } from "@/lib/lemlist/ingest";
import { tokenAuthError, webhookFail } from "@/lib/webhooks/fail";

export const runtime = "nodejs";

// First-send-per-channel events — see the file header above for why these (not a dedicated
// "enrolled" event, which doesn't exist) are what triggers lead creation/matching. Fires once per
// sequence step, not just the very first ever, so a lead already in the CRM will hit this
// repeatedly across their sequence (step 2's email, a later LinkedIn touch, etc.) — that's fine
// for lead creation (dedups) but means the matched-lead queue-append (ingestLemlistLeadAdded ->
// appendToQueue in lib/db/dial-queue.ts) has to be idempotent per owner/lead, not a blind insert.
const FIRST_TOUCH_TYPES = new Set(["emailsSent", "linkedinSent", "whatsappMessageSent", "smsSent", "aircallCreated"]);

export async function POST(req: Request) {
  const authError = tokenAuthError(req, "LEMLIST_WEBHOOK_SECRET"); // fails closed when unset
  if (authError) return webhookFail("lemlist", 401, authError);

  // Can't persist without a database — ack with 200 so lemlist doesn't retry-storm a demo deploy.
  if (!hasDb()) {
    return webhookFail("lemlist", 200, "no database connected; event dropped");
  }

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return webhookFail("lemlist", 400, "body is not valid JSON");
  }

  // Lemlist sends one activity per call; tolerate an array too.
  const activities = Array.isArray(payload)
    ? payload
    : [payload as Record<string, unknown>];

  const db = getDb();
  const results = [];
  for (const activity of activities) {
    try {
      const a = activity as Record<string, unknown>;
      if (typeof a.type === "string" && FIRST_TOUCH_TYPES.has(a.type)) {
        results.push(await ingestLemlistLeadAdded(db, a));
      }
      results.push(await ingestLemlistActivity(db, a));
    } catch (err) {
      // Swallow per-activity failures: return 200 so lemlist doesn't replay the whole batch for
      // one bad row. The reconciliation poll / manual import will backfill anything genuinely missed.
      const a = activity as Record<string, unknown>;
      console.error(`[webhook:lemlist] activity ${a?.type ?? "?"} ${a?._id ?? ""} failed: ${(err as Error).message}`);
      results.push({ ok: false, reason: (err as Error).message });
    }
  }

  return Response.json({ ok: true, processed: results.length, results });
}

/** Lightweight liveness check for the endpoint (does not accept events). */
export async function GET() {
  return Response.json({ ok: true, endpoint: "lemlist-webhook", db: hasDb() });
}

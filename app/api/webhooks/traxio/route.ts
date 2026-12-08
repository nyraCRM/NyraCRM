/* Traxio → Engine inbound webhook.

     POST https://<host>/api/webhooks/traxio
     X-Traxio-Signature: sha256=<hex HMAC-SHA256 of the raw body, keyed with TRAXIO_WEBHOOK_SECRET>

   Unlike lemlist/Gojiberry (shared secret in the URL), Traxio signs each delivery, so the secret
   never travels — the route recomputes the HMAC over the exact bytes received and compares in
   constant time. Fails closed when TRAXIO_WEBHOOK_SECRET isn't set. Ingest: lib/traxio/ingest.ts. */
import { getDb, hasDb } from "@/lib/db/client";
import { ingestTraxioEvent, traxioSignatureError } from "@/lib/traxio/ingest";
import { webhookFail } from "@/lib/webhooks/fail";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const raw = await req.text();
  const authError = traxioSignatureError(raw, req.headers.get("x-traxio-signature"), process.env.TRAXIO_WEBHOOK_SECRET);
  if (authError) return webhookFail("traxio", 401, authError);

  // Can't persist without a database — ack with 200 so Traxio doesn't retry-storm a demo deploy.
  if (!hasDb()) return webhookFail("traxio", 200, "no database connected; event dropped");

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(raw);
  } catch {
    return webhookFail("traxio", 400, "body is not valid JSON");
  }

  try {
    const result = await ingestTraxioEvent(getDb(), payload);
    if (!result.ok) return webhookFail("traxio", 200, `event not ingested: ${result.reason}`, { event: payload.event, id: payload.id });
    return Response.json({ ok: true, event: payload.event, result });
  } catch (err) {
    // 200 rather than 500 — a payload we can't handle shouldn't retry-storm.
    return webhookFail("traxio", 200, `ingest crashed: ${(err as Error).message}`, { event: payload.event, id: payload.id });
  }
}

/** Liveness check (does not accept events). */
export async function GET() {
  return Response.json({ ok: true, endpoint: "traxio-webhook", db: hasDb(), secretConfigured: Boolean(process.env.TRAXIO_WEBHOOK_SECRET) });
}

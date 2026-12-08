/* Gojiberry AI → Engine inbound webhook.
   Gojiberry doesn't publish a public API/webhook reference beyond its OpenAPI spec (see
   docs/gojiberry-sync.md for what was and wasn't confirmed) — this route and lib/gojiberry/
   ingest.ts are built against the two triggers Gojiberry's dashboard can create a webhook for:
   "lead creation" and "lead reply". Each is registered as its OWN webhook URL in Gojiberry (their
   dashboard issues a separate secret per webhook, not one shared secret — see below), distinguished
   here by `?event=`:

     https://<host>/api/webhooks/gojiberry?event=lead_created&token=<GOJIBERRY_WEBHOOK_SECRET>
     https://<host>/api/webhooks/gojiberry?event=lead_reply&token=<GOJIBERRY_WEBHOOK_SECRET_REPLY>

   Security: no confirmed signing scheme, so this follows the same shared-secret-in-the-URL
   convention as lemlist's webhook (app/api/webhooks/lemlist/route.ts) — a token in `?token=` or
   the `x-webhook-token` header. Two separate env vars (GOJIBERRY_WEBHOOK_SECRET /
   GOJIBERRY_WEBHOOK_SECRET_REPLY) since Gojiberry's own UI generates a distinct secret per
   webhook integration rather than letting you reuse one across triggers. Fails closed with no
   secret configured for the relevant trigger; when `?event=` itself is missing (the body-sniffed
   routing fallback below), the token is accepted against EITHER configured secret since which
   trigger it is isn't known yet at auth time.

   Idempotency: writes go through lib/gojiberry/ingest.ts, de-duped on interactions.gojiberryEventId
   (always a content hash of the payload — see that file's header for why Gojiberry's own Contact
   id must not be reused for this), so a retried delivery is a safe no-op. */
import { getDb, hasDb } from "@/lib/db/client";
import { ingestGojiberryLeadCreated, ingestGojiberryLeadReply } from "@/lib/gojiberry/ingest";
import { webhookFail } from "@/lib/webhooks/fail";

export const runtime = "nodejs";

function secretForEvent(event: string | null): string | undefined {
  if (event === "lead_created") return process.env.GOJIBERRY_WEBHOOK_SECRET;
  if (event === "lead_reply") return process.env.GOJIBERRY_WEBHOOK_SECRET_REPLY;
  return undefined;
}

function authorized(req: Request, event: string | null): boolean {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? req.headers.get("x-webhook-token");
  if (!token) return false;

  const expected = secretForEvent(event);
  if (expected) return token === expected;
  if (event) return false; // a known event with no secret configured for it — fail closed

  // `?event=` wasn't in the URL (relying on the body-sniffed fallback below) — accept a match
  // against either configured secret, since which trigger this is isn't known until the body is
  // parsed. Still fails closed if neither secret is configured.
  const candidates = [process.env.GOJIBERRY_WEBHOOK_SECRET, process.env.GOJIBERRY_WEBHOOK_SECRET_REPLY].filter(
    (s): s is string => Boolean(s)
  );
  return candidates.includes(token);
}

export async function POST(req: Request) {
  const url = new URL(req.url);
  // `?event=` is the primary signal (see file header — one URL per trigger registered in
  // Gojiberry's dashboard); a `type`/`event` field in the body itself is a fallback in case a
  // single shared URL is registered instead and the payload does carry a discriminator.
  let event = url.searchParams.get("event");

  if (!authorized(req, event)) {
    const env = event === "lead_reply" ? "GOJIBERRY_WEBHOOK_SECRET_REPLY" : event === "lead_created" ? "GOJIBERRY_WEBHOOK_SECRET" : "GOJIBERRY_WEBHOOK_SECRET(_REPLY)";
    const hasToken = Boolean(url.searchParams.get("token") ?? req.headers.get("x-webhook-token"));
    return webhookFail("gojiberry", 401, hasToken ? `token doesn't match ${env} (or it isn't set on this deployment)` : "no token — pass ?token=<secret> or an X-Webhook-Token header");
  }

  // Can't persist without a database — ack with 200 so Gojiberry doesn't retry-storm a demo deploy.
  if (!hasDb()) {
    return webhookFail("gojiberry", 200, "no database connected; event dropped");
  }

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return webhookFail("gojiberry", 400, "body is not valid JSON");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return webhookFail("gojiberry", 400, "body must be an object");
  }
  const p = payload as Record<string, unknown>;

  if (!event) {
    const t = (typeof p.event === "string" ? p.event : typeof p.type === "string" ? p.type : "").toLowerCase();
    event = t.includes("repl") ? "lead_reply" : t.includes("creat") || t.includes("new") ? "lead_created" : null;
  }

  if (event !== "lead_created" && event !== "lead_reply") {
    return webhookFail("gojiberry", 400, "unknown or missing event — pass ?event=lead_created or ?event=lead_reply");
  }

  if (!authorized(req, event)) return webhookFail("gojiberry", 401, "credential does not match the resolved event");

  const db = getDb();
  try {
    const result =
      event === "lead_created" ? await ingestGojiberryLeadCreated(db, p) : await ingestGojiberryLeadReply(db, p);
    return Response.json({ ok: true, event, result });
  } catch (err) {
    // Swallow and log rather than 500 — a malformed/unexpected payload shouldn't retry-storm, and
    // the raw payload is in the logs either way (see lib/gojiberry/ingest.ts's logUnmapped for the
    // unidentifiable-person case; this catches anything else, e.g. a genuine DB error).
    console.error(`gojiberry: ${event} webhook failed`, err, JSON.stringify(p));
    return Response.json({ ok: false, event, reason: (err as Error).message });
  }
}

/** Lightweight liveness check for the endpoint (does not accept events). */
export async function GET() {
  return Response.json({ ok: true, endpoint: "gojiberry-webhook", db: hasDb() });
}

/* Generic web-to-lead webhook — generalizes the single-vendor Lemlist/Gojiberry webhooks
   (app/api/webhooks/{lemlist,gojiberry}/route.ts) for any external tool (a Webflow/Typeform form,
   Zapier, a bespoke script) via an admin-issued token instead of a hardcoded env-var secret. See
   lib/webhooks/tokens.ts and the admin console's Webhooks tab (/admin/integrations/webhooks) to issue one.

   POST https://<host>/api/webhooks/lead
   Authorization: Bearer whl_<token>   (or ?token=whl_<token> if the sender can't set headers)
   Content-Type: application/json
   { "firstName": "...", "lastName": "...", "email": "...", "company": "...", "phone": "...", ... }

   Verifying the mapping: GET this route for the accepted field names and their synonyms, and POST
   with `?dryRun=1` to see exactly which payload key was tied to which CRM field for a real payload
   without creating a lead. Every response (dry run or not, success or 422) carries `fields`
   (CRM field -> the payload key it took, null when unmapped) and `ignored` (keys dropped).

   Field names are matched the exact same way CSV import guesses columns (lib/leads/field-mapping
   .ts's guessMapping/applyMapping/CRM_FIELDS' synonym lists) — "Company"/"company"/"organisation"
   all resolve to the same lead field, so most senders work without any configuration on their
   end. Unmatched keys are dropped, not stored — this endpoint creates typed lead fields only, not
   arbitrary custom-field data (a real gap for a payload with useful extra keys, but matches the
   "generic, zero-config" framing this endpoint is for; a source needing more should get a
   bespoke ingest path the way Lemlist/Gojiberry did).

   Lead source: if the payload includes something guessMapping resolves to "Lead source" (or its
   synonyms — "source", "channel", "campaign", ...), that wins; otherwise it falls back to the
   token's own configured sourceLabel, so a sender never has to know or care about this app's
   source taxonomy.

   Idempotency: importLeadRows (shared with CSV import) already skips a row whose email matches
   an existing lead/contact — a retried delivery is a safe no-op (reported back as `skipped`, not
   silently swallowed), not a duplicate lead. */
import { getDb, hasDb } from "@/lib/db/client";
import { verifyWebhookToken } from "@/lib/webhooks/tokens";
import { webhookFail } from "@/lib/webhooks/fail";
import { buildWebhookLeadRow, describeMapping } from "@/lib/webhooks/lead-payload";
import { applyMapping, missingRequired, CRM_FIELDS } from "@/lib/leads/field-mapping";
import { importLeadRows } from "@/lib/db/import-leads";

export const runtime = "nodejs";

function tokenFromRequest(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  const url = new URL(req.url);
  return url.searchParams.get("token");
}

export async function POST(req: Request) {
  const token = tokenFromRequest(req);
  if (!token) {
    return webhookFail("lead", 401, "missing token — pass Authorization: Bearer <token> or ?token=", {
      ...(req.headers.get("user-agent") ? { userAgent: req.headers.get("user-agent") } : {}),
    });
  }

  // Can't verify or persist without a database — ack with 200 so a real sender's retry logic
  // doesn't retry-storm a demo deploy, same convention the Gojiberry webhook uses.
  if (!hasDb()) {
    return webhookFail("lead", 200, "no database connected; event dropped");
  }
  const db = getDb();

  const tokenRow = await verifyWebhookToken(db, token);
  if (!tokenRow) {
    return webhookFail("lead", 401, "invalid or revoked token — issue a new one in Admin → Integrations → Webhooks → Inbound");
  }

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return webhookFail("lead", 400, "body is not valid JSON");
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return webhookFail("lead", 400, "body must be a single JSON object — one lead per request");
  }

  const { row, mapping } = buildWebhookLeadRow(payload as Record<string, unknown>, tokenRow.sourceLabel);

  const { fields, ignored } = describeMapping(row, mapping);

  // Surface *why* a lead didn't import in the response itself (not just imported:0) — the sender
  // is very likely a no-code tool an admin is configuring live and watching the response for.
  const mapped = applyMapping(row, mapping);
  const missing = missingRequired(mapped);
  if (missing.length) {
    return webhookFail("lead", 422, `missing required field(s): ${missing.map((f) => f.label).join(", ")}`, {
      hint: "field names are matched case-insensitively against common synonyms (e.g. \"company\"/\"organisation\", \"first_name\"/\"fname\") — see this route's own file header for the full list",
      fields,
      ignored,
    });
  }

  // ?dryRun=1 — report the mapping without creating a lead, so a sender can be verified with a
  // real payload before it's pointed at production.
  if (new URL(req.url).searchParams.get("dryRun")) {
    return Response.json({ ok: true, dryRun: true, source: mapped.leadSource, fields, ignored });
  }

  try {
    const result = await importLeadRows(db, [row], mapping, null);
    return Response.json({ ok: true, source: mapped.leadSource, result, fields, ignored });
  } catch (err) {
    return webhookFail("lead", 200, `import failed: ${(err as Error).message}`);
  }
}

/** Lightweight liveness check (does not accept events or require a token), plus the field names
 *  this endpoint accepts — so the synonym list can be read off the live deploy instead of this
 *  file, and a sender's keys can be renamed to match before anything is POSTed. */
export async function GET() {
  return Response.json({
    ok: true,
    endpoint: "generic-web-to-lead-webhook",
    db: hasDb(),
    fields: CRM_FIELDS.map((f) => ({ field: f.label, required: f.required, accepts: f.synonyms })),
  });
}

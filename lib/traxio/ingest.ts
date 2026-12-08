/* Ingest a Traxio webhook event into the leads timeline.
   Traxio is a LinkedIn outreach tool. Its webhooks are signed (X-Traxio-Signature: sha256=<hex
   HMAC of the raw body>, verified in app/api/webhooks/traxio/route.ts) and look like:

     { "id": "evt_…", "event": "message.sent", "campaign_id": "…",
       "message":  { "text": "…", "timestamp": "…", "platform_message_id": "…" },
       "prospect": { "evangelist_id": "…", "name": "Nirav Mehta", "linkedin_url": "…" } }

   No email in the payload, so the person is matched on customFields.linkedin, and a prospect we
   don't know yet is created as a lead (Traxio has already messaged them — they're in play).

   Idempotency: Traxio's event `id` is stored in interactions.messageId and checked before insert.
   ponytail: select-then-insert, not a unique constraint — two concurrent deliveries of the same
   event could both land. Add a unique traxio_event_id column if Traxio ever retries in parallel. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { interactions, leads } from "../db/schema";
import { createLeadRecord, promoteLeadToWorking } from "../db/leads-write";
import { autoCreateFollowUpTask } from "../db/tasks-write";
import { logAudit } from "../audit";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type TraxioPayload = Record<string, any>;

const SOURCE_LABEL = "Traxio";

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const normLinkedin = (u: string) => u.replace(/\/+$/, "").toLowerCase();

/** X-Traxio-Signature is `sha256=<hex HMAC-SHA256 of the raw body>`; compared in constant time. */
export function traxioSignatureError(rawBody: string, header: string | null, secret: string | undefined): string | null {
  if (!secret) return "TRAXIO_WEBHOOK_SECRET is not set on this deployment — add it in Vercel and redeploy";
  if (!header) return "no X-Traxio-Signature header — is this request really from Traxio?";
  const given = header.trim().replace(/^sha256=/i, "");
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const ok = given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  return ok ? null : "X-Traxio-Signature doesn't match TRAXIO_WEBHOOK_SECRET — the secret in Vercel differs from Traxio's, or the body was altered";
}

export function validTraxioSignature(rawBody: string, header: string | null, secret: string | undefined): boolean {
  return traxioSignatureError(rawBody, header, secret) === null;
}

export type IngestResult =
  | { ok: true; status: "created" | "matched" | "duplicate"; leadId: string }
  | { ok: false; reason: string };

/** Anything that reads like an incoming message is a reply; everything else (message.sent,
 *  connection requests, …) is our own outbound touch. */
function isInbound(event: string): boolean {
  return /repl|receiv|inbound/i.test(event);
}

export async function ingestTraxioEvent(db: AnyPgDb, p: TraxioPayload): Promise<IngestResult> {
  const eventId = str(p.id);
  const event = str(p.event) ?? "unknown";
  const prospect = (p.prospect ?? {}) as TraxioPayload;
  const message = (p.message ?? {}) as TraxioPayload;
  const linkedinRaw = str(prospect.linkedin_url);
  if (!eventId) return { ok: false, reason: "no event id in payload" };
  if (!linkedinRaw) {
    console.error("traxio: webhook has no prospect.linkedin_url — raw payload:", JSON.stringify(p));
    return { ok: false, reason: "no prospect.linkedin_url in payload" };
  }
  const linkedin = normLinkedin(linkedinRaw);

  const [dupe] = await db
    .select({ id: interactions.id, leadId: interactions.leadId })
    .from(interactions)
    .where(and(eq(interactions.source, "traxio"), eq(interactions.messageId, eventId)))
    .limit(1);
  if (dupe?.leadId) return { ok: true, status: "duplicate", leadId: dupe.leadId };

  let created = false;
  let [lead] = await db
    .select({ id: leads.id })
    .from(leads)
    .where(sql`lower(rtrim(${leads.customFields}->>'linkedin', '/')) = ${linkedin}`)
    .limit(1);

  if (!lead) {
    const [firstName, ...rest] = (str(prospect.name) ?? "").split(/\s+/);
    if (!firstName) return { ok: false, reason: "no prospect.name for a new lead" };
    const customFields = Object.fromEntries(
      Object.entries({ last_name: rest.join(" ") || null, linkedin: linkedinRaw }).filter(([, v]) => v != null)
    );
    lead = await createLeadRecord(db, { firstName, sourceLabel: SOURCE_LABEL, customFields });
    created = true;
    await logAudit(db, {
      actorId: null,
      action: "lead.auto_created_from_traxio",
      entityType: "lead",
      entityId: lead.id,
      summary: `Auto-created ${firstName} from a ${SOURCE_LABEL} webhook`,
    });
  }

  const inbound = isInbound(event);
  const ts = str(message.timestamp);
  await db.insert(interactions).values({
    leadId: lead.id,
    channel: "linkedin",
    direction: inbound ? "inbound" : "outbound",
    kind: inbound ? "reply" : "sent",
    subject: null,
    body: str(message.text),
    source: "traxio",
    messageId: eventId,
    meta: p,
    occurredAt: ts && !Number.isNaN(Date.parse(ts)) ? new Date(ts) : new Date(),
  });

  // Same hot-reply treatment as lemlist/Gojiberry: a reply promotes an Open lead and books a
  // same-day follow-up.
  if (inbound) {
    await promoteLeadToWorking(db, lead.id);
    const [row] = await db.select({ firstName: leads.firstName, leadOwnerId: leads.leadOwnerId }).from(leads).where(eq(leads.id, lead.id)).limit(1);
    await autoCreateFollowUpTask(db, {
      title: `${row?.firstName ?? "Lead"} replied on LinkedIn — follow up`,
      leadId: lead.id,
      ownerId: row?.leadOwnerId ?? null,
    });
  }

  return { ok: true, status: created ? "created" : "matched", leadId: lead.id };
}

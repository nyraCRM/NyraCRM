/* Ingest a Gojiberry AI webhook event into the leads timeline.
   Gojiberry is a signal-based lead-gen agent: it detects buying intent, builds a lead (their
   "Contact"), runs outreach, and can fire a webhook on two dashboard-configurable triggers —
   "lead creation" (a new Contact the agent sourced) and "lead reply" (someone replied via
   email/LinkedIn). Field names below are taken from Gojiberry's real OpenAPI spec (their `Contact`
   schema, shared 2026-08-16 — see docs/gojiberry-sync.md) — confirmed, not guessed, unlike the
   first pass at this file. One thing that IS still unconfirmed: the doc's prose never gives a
   payload example for the reply trigger specifically, so this defensively also checks a nested
   `contact` object and Unibox-shaped fields (`lastMessage`, `interested`) in case a reply fires as
   a Unibox event (Gojiberry's LinkedIn-inbox schema, which embeds a full Contact) rather than a
   bare Contact — see pick()'s wrapper-nesting check.

   Dedup: Gojiberry's Contact `id` (numeric, always present per the schema's `required` list) is
   the definitive person-matching key when present — mirrors lemlist's lemlistLeadId-first
   convention. Email is NOT guaranteed present (Gojiberry has a separate "enrich email" endpoint,
   meaning plenty of real contacts have none yet), so it's the fallback match key, not primary.

   Event idempotency: Gojiberry's webhook docs don't describe a per-delivery event id at all (only
   the Contact's own permanent `id`, which must NOT be reused here — the same contact fires this
   webhook again on every later reply, and reusing their id as our idempotency key would silently
   drop every event after the first for that person). So this always falls back to a content hash
   of the payload — a retried delivery of the identical JSON still no-ops via the unique
   constraint; two genuinely different deliveries for the same person (a create, then later a
   reply) hash differently and both land, which is exactly what should happen. */
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { interactions, leads } from "../db/schema";
import { createLeadRecord, promoteLeadToWorking } from "../db/leads-write";
import { autoCreateFollowUpTask } from "../db/tasks-write";
import { logAudit } from "../audit";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type GojiberryPayload = Record<string, any>;

const SOURCE_LABEL = "GojiberryAI";

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown): string | null => (typeof v === "number" && Number.isFinite(v) ? String(v) : str(v));

/** First non-empty string across a Contact field name (and a couple of real Gojiberry aliases —
 *  e.g. email/email_2/secondEmail are BOTH real fields per their schema, not a guess). Also checks
 *  a nested `contact` object, for the case where a reply arrives Unibox-wrapped (their LinkedIn
 *  inbox object embeds a full Contact under `contact` — see file header). */
function pick(payload: GojiberryPayload, ...keys: string[]): string | null {
  for (const k of keys) {
    const v = str(payload[k]);
    if (v) return v;
  }
  const inner = payload.contact;
  if (inner && typeof inner === "object") {
    for (const k of keys) {
      const v = str((inner as GojiberryPayload)[k]);
      if (v) return v;
    }
  }
  return null;
}
function pickNum(payload: GojiberryPayload, ...keys: string[]): string | null {
  for (const k of keys) {
    const v = num(payload[k]);
    if (v) return v;
  }
  const inner = payload.contact;
  if (inner && typeof inner === "object") {
    for (const k of keys) {
      const v = num((inner as GojiberryPayload)[k]);
      if (v) return v;
    }
  }
  return null;
}

function extractEmail(p: GojiberryPayload): string | null {
  return pick(p, "email", "email_2", "secondEmail", "email_3", "thirdEmail");
}
function extractFirstName(p: GojiberryPayload): string | null {
  return pick(p, "firstName");
}
function extractLastName(p: GojiberryPayload): string | null {
  return pick(p, "lastName");
}
function extractCompany(p: GojiberryPayload): string | null {
  return pick(p, "company");
}
function extractWebsite(p: GojiberryPayload): string | null {
  return pick(p, "website", "companyUrl");
}
function extractJobTitle(p: GojiberryPayload): string | null {
  return pick(p, "jobTitle");
}
function extractLinkedin(p: GojiberryPayload): string | null {
  return pick(p, "profileUrl");
}
function extractLocation(p: GojiberryPayload): string | null {
  return pick(p, "location");
}
function extractIndustry(p: GojiberryPayload): string | null {
  return pick(p, "industry");
}
function extractPhone(p: GojiberryPayload): string | null {
  return pick(p, "phone", "phone_2", "secondPhone", "phone_3", "thirdPhone");
}
/** No dedicated reply-body field exists on Contact — `lastMessage` is Unibox's (their LinkedIn
 *  inbox object) most-recent-message field, used when a reply arrives Unibox-wrapped; `intent`/
 *  `note` are Contact's own free-text signal fields, used as a fallback when it doesn't. */
function extractReplyBody(p: GojiberryPayload): string | null {
  return pick(p, "lastMessage", "intent", "note");
}
/** Gojiberry's outreach is LinkedIn-first (Contact has both `email_template` and
 *  `linkedin_template`, and Unibox is LinkedIn-only) — a payload with a LinkedIn profile URL but
 *  no clean signal otherwise is called "linkedin"; anything with a resolvable email defaults to
 *  "email". */
function extractChannel(p: GojiberryPayload): string {
  if (typeof p.lastMessage === "string" || typeof p.attendeeId !== "undefined") return "linkedin";
  return extractEmail(p) ? "email" : "linkedin";
}
/** Gojiberry's own permanent Contact id — always present per their schema's `required` list.
 *  The definitive natural key for matching (see file header) — NOT safe to reuse as the
 *  interactions dedup key (extractEventId below is deliberately separate). */
function extractContactId(p: GojiberryPayload): string | null {
  return pickNum(p, "id");
}

/** Stable content hash used as the interactions.gojiberryEventId idempotency key — see file header
 *  for why Gojiberry's Contact `id` itself must not be reused for this. */
function fallbackEventId(p: GojiberryPayload): string {
  return "hash_" + createHash("sha1").update(JSON.stringify(p)).digest("hex");
}

/** The one piece of real diagnostic tooling for whatever's still unconfirmed (the reply-payload
 *  shape — see file header): any event missing a firstName AND missing both an email and a
 *  Contact id gets its raw JSON logged so a live payload can be copy-pasted back out of server
 *  logs to adjust the extractors above. */
function logUnmapped(event: string, p: GojiberryPayload): void {
  console.error(`gojiberry: ${event} webhook could not be matched to a person — raw payload:`, JSON.stringify(p));
}

export type IngestResult =
  | { ok: true; status: "created" | "matched" | "duplicate"; leadId: string }
  | { ok: false; reason: string };

/** Match-or-create a Lead by Gojiberry Contact id first (their permanent identifier), falling back
 *  to email — the reverse priority of email-first, deliberately: Gojiberry contacts routinely have
 *  no email yet (there's a whole separate "enrich email" endpoint in their API), so id is the more
 *  reliable key when present. Fills in currently-missing custom fields either way (never clobbers
 *  a rep's manual edit) — mirrors lib/lemlist/ingest.ts's fill-only-if-missing convention. Shared
 *  by both webhook triggers since a reply can arrive for someone this app never got a "lead
 *  created" event for (e.g. the webhook was registered after their campaign started). */
async function matchOrCreateLead(
  db: AnyPgDb,
  p: GojiberryPayload
): Promise<{ id: string; created: boolean } | { error: string }> {
  const contactId = extractContactId(p);
  const email = extractEmail(p);
  if (!contactId && !email) return { error: "no Gojiberry contact id or email in payload" };

  let existing = contactId
    ? (await db.select().from(leads).where(eq(leads.gojiberryLeadId, contactId)).limit(1))[0]
    : undefined;
  if (!existing && email) {
    existing = (await db.select().from(leads).where(eq(leads.email, email)).limit(1))[0];
  }

  if (existing) {
    const existingCf = (existing.customFields as Record<string, unknown> | null) ?? {};
    const patch = Object.fromEntries(
      Object.entries({
        last_name: existingCf.last_name ? undefined : extractLastName(p),
        organisation: existingCf.organisation ? undefined : extractCompany(p),
        website: existingCf.website ? undefined : extractWebsite(p),
        job_title: existingCf.job_title ? undefined : extractJobTitle(p),
        linkedin: existingCf.linkedin ? undefined : extractLinkedin(p),
        location: existingCf.location ? undefined : extractLocation(p),
        industry: existingCf.industry ? undefined : extractIndustry(p),
      }).filter(([, v]) => v != null)
    );
    const set: Record<string, unknown> = {};
    if (Object.keys(patch).length) set.customFields = { ...existingCf, ...patch };
    if (contactId && !existing.gojiberryLeadId) set.gojiberryLeadId = contactId;
    if (email && !existing.email) set.email = email;
    if (Object.keys(set).length) await db.update(leads).set(set).where(eq(leads.id, existing.id));
    return { id: existing.id, created: false };
  }

  const firstName = extractFirstName(p);
  if (!firstName) return { error: "no firstName in payload for a new lead" };

  const customFields = Object.fromEntries(
    Object.entries({
      last_name: extractLastName(p),
      organisation: extractCompany(p),
      website: extractWebsite(p),
      job_title: extractJobTitle(p),
      linkedin: extractLinkedin(p),
      location: extractLocation(p),
      industry: extractIndustry(p),
    }).filter(([, v]) => v != null)
  );

  const { id } = await createLeadRecord(db, {
    firstName,
    email,
    // No statusLabel — createLeadRecord's own default resolves the status tagged "open" by role.
    sourceLabel: SOURCE_LABEL,
    customFields,
    verifiedPhone: extractPhone(p),
    gojiberryLeadId: contactId,
  });

  await logAudit(db, {
    actorId: null,
    action: "lead.auto_created_from_gojiberry",
    entityType: "lead",
    entityId: id,
    summary: `Auto-created ${firstName} from a ${SOURCE_LABEL} webhook`,
  });

  return { id, created: true };
}

/** "Lead creation" webhook — Gojiberry sourced a new Contact. Creates or matches the Lead and logs
 *  a timeline entry so it's visible from the Leads tab the moment it fires. Does not promote
 *  status (a brand-new lead stays "Open") and does not touch the dial queue — unlike lemlist's
 *  enrollment webhook, there's no signal here that this person is ready to be called yet, just
 *  that Gojiberry has them on file (often pre-enrichment — see matchOrCreateLead's own comment on
 *  why email isn't guaranteed). */
export async function ingestGojiberryLeadCreated(db: AnyPgDb, payload: GojiberryPayload): Promise<IngestResult> {
  const matched = await matchOrCreateLead(db, payload);
  if ("error" in matched) {
    logUnmapped("lead_created", payload);
    return { ok: false, reason: matched.error };
  }

  const inserted = await db
    .insert(interactions)
    .values({
      leadId: matched.id,
      channel: extractChannel(payload),
      direction: "outbound",
      kind: "gojiberry_lead_created",
      subject: null,
      body: null,
      source: "gojiberry",
      gojiberryEventId: fallbackEventId(payload),
      meta: payload,
      occurredAt: new Date(),
    })
    .onConflictDoNothing({ target: interactions.gojiberryEventId })
    .returning({ id: interactions.id });

  return { ok: true, status: inserted.length ? (matched.created ? "created" : "matched") : "duplicate", leadId: matched.id };
}

/** "Lead reply" webhook — someone replied to Gojiberry's outreach (email or LinkedIn). Logs an
 *  inbound timeline entry, promotes the lead to "Working" (mirrors lemlist's
 *  ingestLemlistActivity — any genuine new activity against an Open lead promotes it), and creates
 *  a same-day follow-up task exactly like lemlist's hot-reply treatment. */
export async function ingestGojiberryLeadReply(db: AnyPgDb, payload: GojiberryPayload): Promise<IngestResult> {
  const matched = await matchOrCreateLead(db, payload);
  if ("error" in matched) {
    logUnmapped("lead_reply", payload);
    return { ok: false, reason: matched.error };
  }

  const inserted = await db
    .insert(interactions)
    .values({
      leadId: matched.id,
      channel: extractChannel(payload),
      direction: "inbound",
      // `interested` is a real Unibox sentiment-analysis field — treated the same as lemlist's
      // "interested" kind (a stronger hot signal than a plain reply) when present and true.
      kind: payload.interested === true ? "interested" : "reply",
      subject: null,
      body: extractReplyBody(payload),
      source: "gojiberry",
      gojiberryEventId: fallbackEventId(payload),
      meta: payload,
      occurredAt: new Date(),
    })
    .onConflictDoNothing({ target: interactions.gojiberryEventId })
    .returning({ id: interactions.id });

  if (inserted.length) {
    await promoteLeadToWorking(db, matched.id);
    const [leadRow] = await db.select({ firstName: leads.firstName, leadOwnerId: leads.leadOwnerId }).from(leads).where(eq(leads.id, matched.id)).limit(1);
    await autoCreateFollowUpTask(db, {
      title: `${leadRow?.firstName ?? "Lead"} replied — follow up`,
      leadId: matched.id,
      ownerId: leadRow?.leadOwnerId ?? null,
    });
  }

  return { ok: true, status: inserted.length ? (matched.created ? "created" : "matched") : "duplicate", leadId: matched.id };
}

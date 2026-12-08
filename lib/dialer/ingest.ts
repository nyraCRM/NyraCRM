/* Ingest a S9N Power Dialer call outcome into the interactions timeline.
   Called by the webhook receiver (app/api/webhooks/dialer) once per disposed call — the
   dialer's own `update.js` Twilio Function POSTs here right after it pushes the same outcome
   to Lemlist + Google Sheets (see S9N-Dialer-CompanyAcct's update.js). This engine owns the
   lead/contact record; the dialer stays a thin, serverless calling frontend.

   Idempotency: `dialerCallSid` (the Twilio CallSid) is unique — a retried webhook post can't
   create a second row. Batch AMD-drop entries have no meaningful per-leg CallSid available to
   the browser, so they're posted with callSid unset; Postgres treats multiple NULLs as
   non-conflicting, so those just insert every time (best-effort, same tolerance the dialer's
   own logging already accepts elsewhere for that path). */
import { eq, inArray, isNull, or } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { interactions, leads, contacts, users } from "../db/schema";
import { ensureLeadSource } from "../db/reference";
import { getOrCreateStatusByRole } from "../db/lead-statuses";
import { promoteLeadToWorking } from "../db/leads-write";
import { normalizePhone } from "../leads/phone";
import { mapCallOutcome, summarizeCallOutcome } from "./disposition";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type DialerCallPayload = {
  callSid?: string | null;
  phone?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  disposition?: string | null;
  sentiment?: string | null;
  notes?: string | null;
  lemlistLeadId?: string | null;
  lemlistCampaignId?: string | null;
};

/** Kept as thin re-exports — M52 moved the actual taxonomy to lib/dialer/disposition.ts so the
 *  native DialerDrawer's wrap-up picker can share it (this file has DB imports, unsafe for a
 *  "use client" component to pull in). Behavior unchanged. */
export const mapDialerOutcome = mapCallOutcome;
const summarize = summarizeCallOutcome;

export type DialerIngestResult =
  | { ok: true; status: "inserted" | "duplicate"; kind: string; leadMatched: boolean }
  | { ok: false; reason: string };

/** Upsert one dialer call outcome as an interaction. Idempotent on callSid when present. */
export async function ingestDialerCall(db: AnyPgDb, p: DialerCallPayload): Promise<DialerIngestResult> {
  const kind = mapDialerOutcome(p.disposition, p.sentiment);
  const email = p.email?.trim() || undefined;
  const phone = normalizePhone(p.phone);
  const lemlistLeadId = p.lemlistLeadId?.trim() || undefined;

  // Resolve the local person: lemlist lead id first, then verified phone, then email —
  // same precedence lib/lemlist/ingest.ts uses for lead-id-then-email.
  let leadRow = lemlistLeadId
    ? (await db.select().from(leads).where(eq(leads.lemlistLeadId, lemlistLeadId)).limit(1))[0]
    : undefined;
  if (!leadRow && phone) {
    const rows = await db.select().from(leads).where(eq(leads.verifiedPhone, phone)).limit(1);
    leadRow = rows[0];
  }
  if (!leadRow && email) {
    leadRow = (await db.select().from(leads).where(eq(leads.email, email)).limit(1))[0];
  }

  // Contacts have no typed phone column (it lives in customFields JSON), so only lemlist-lead-id
  // and email resolve a post-conversion contact — a known gap vs. the lead-side phone match.
  let contactRow = lemlistLeadId
    ? (await db.select().from(contacts).where(eq(contacts.lemlistLeadId, lemlistLeadId)).limit(1))[0]
    : undefined;
  if (!contactRow && email) {
    contactRow = (await db.select().from(contacts).where(eq(contacts.email, email)).limit(1))[0];
  }

  const inserted = await db
    .insert(interactions)
    .values({
      leadId: leadRow?.id ?? null,
      contactId: contactRow?.id ?? null,
      accountId: contactRow?.accountId ?? null,
      channel: "call",
      direction: "outbound",
      kind,
      subject: summarize(p.disposition, p.sentiment),
      body: p.notes || null,
      source: "dialer",
      lemlistCampaignId: p.lemlistCampaignId || null,
      lemlistLeadId: lemlistLeadId ?? null,
      dialerCallSid: p.callSid || null,
      meta: p,
      occurredAt: new Date(),
    })
    .onConflictDoNothing({ target: interactions.dialerCallSid })
    .returning({ id: interactions.id });

  if (inserted.length && leadRow) await promoteLeadToWorking(db, leadRow.id);

  return {
    ok: true,
    status: inserted.length ? "inserted" : "duplicate",
    kind,
    leadMatched: Boolean(leadRow || contactRow),
  };
}

/* ============================ Queue → Lead sync ============================
   Every contact the dialer queues to call (CSV upload or a Lemlist campaign pull, both funnel
   through that repo's upload.js) gets a matching Lead here, *before* any call happens — so
   ingestDialerCall() above always has something to attach the outcome to, rather than only
   working for contacts someone happened to already import via the Leads page. */
export type DialerQueuedContact = {
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  email?: string | null;
  company?: string | null;
  title?: string | null;
  linkedin?: string | null;
  /** Company domain/website — same `website` Field Def key the Lemlist-import path
   *  (app/o/leads/lemlist-actions.ts) already writes to, so both import paths land in the same
   *  slot. Optional because the dialer repo doesn't send this yet as of writing — see
   *  s9n-dialer-companyacct's lemlist_contacts.js/upload.js. */
  website?: string | null;
  lemlistLeadId?: string | null;
  lemlistCampaignId?: string | null;
};

export type QueueSyncResult = { created: number; matched: number; skipped: number };

function nonNull(obj: Record<string, unknown>): Record<string, unknown> | null {
  const out = Object.fromEntries(Object.entries(obj).filter(([, v]) => v != null && v !== ""));
  return Object.keys(out).length ? out : null;
}

/** Upsert-ish sync of a batch of dialer-queued contacts onto Leads. Never updates an existing
 *  lead's name/company (those may have been hand-edited since); only backfills verifiedPhone /
 *  lemlistLeadId when a match was found by a *different* key and one of those was missing —
 *  so a later call from the same person can also match on it. Batched: a handful of `inArray`
 *  lookups plus one bulk insert, regardless of how many contacts are in the batch (CSV uploads
 *  can be up to ~100 at once — see docs/handoff.md §11 on why this can't be N round trips). */
export async function syncDialerQueueContacts(db: AnyPgDb, rawContacts: DialerQueuedContact[]): Promise<QueueSyncResult> {
  const status = await getOrCreateStatusByRole(db, "open");
  const source = await ensureLeadSource(db, "Dialer queue", 0);
  const [owner] = await db.select().from(users).limit(1);

  const lemlistIds = [...new Set(rawContacts.map((c) => c.lemlistLeadId?.trim()).filter(Boolean))] as string[];
  const phones = [...new Set(rawContacts.map((c) => normalizePhone(c.phone)).filter(Boolean))] as string[];
  const emails = [...new Set(rawContacts.map((c) => c.email?.trim().toLowerCase()).filter(Boolean))] as string[];

  const existing = await db
    .select({
      id: leads.id,
      lemlistLeadId: leads.lemlistLeadId,
      verifiedPhone: leads.verifiedPhone,
      email: leads.email,
      customFields: leads.customFields,
    })
    .from(leads)
    .where(
      or(
        lemlistIds.length ? inArray(leads.lemlistLeadId, lemlistIds) : isNull(leads.id), // isNull(id): always-false placeholder when this key is absent from the batch
        phones.length ? inArray(leads.verifiedPhone, phones) : isNull(leads.id),
        emails.length ? inArray(leads.email, emails) : isNull(leads.id)
      )
    );

  const byLemlistId = new Map(existing.filter((r) => r.lemlistLeadId).map((r) => [r.lemlistLeadId!, r]));
  const byPhone = new Map(existing.filter((r) => r.verifiedPhone).map((r) => [r.verifiedPhone!, r]));
  const byEmail = new Map(existing.filter((r) => r.email).map((r) => [r.email!.toLowerCase(), r]));

  let created = 0;
  let matched = 0;
  let skipped = 0;
  const seenThisBatch = new Set<string>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const toInsert: any[] = [];
  const backfills: { id: string; verifiedPhone?: string; lemlistLeadId?: string; customFields?: Record<string, unknown> }[] = [];

  for (const c of rawContacts) {
    const firstName = (c.firstName ?? "").trim();
    const phone = normalizePhone(c.phone);
    const email = c.email?.trim().toLowerCase() || undefined;
    const lemlistLeadId = c.lemlistLeadId?.trim() || undefined;

    const found = (lemlistLeadId && byLemlistId.get(lemlistLeadId)) || (phone && byPhone.get(phone)) || (email && byEmail.get(email));
    const dedupeKey = lemlistLeadId || phone || email;
    if (found) {
      matched++;
      const backfill: { id: string; verifiedPhone?: string; lemlistLeadId?: string; customFields?: Record<string, unknown> } = { id: found.id };
      if (phone && !found.verifiedPhone) backfill.verifiedPhone = phone;
      if (lemlistLeadId && !found.lemlistLeadId) backfill.lemlistLeadId = lemlistLeadId;

      // Backfill company/title/linkedin/website/last name too — a lead the dialer matches (rather
      // than creates) previously had none of this written anywhere, so a lead imported into the
      // dialer from a Lemlist campaign pull (matched here by lemlistLeadId/phone/email) never
      // got its Account/company filled in even though the dialer had it on hand.
      const existingCf = (found.customFields as Record<string, unknown> | null) ?? {};
      const cfPatch = nonNull({
        last_name: existingCf.last_name ? undefined : c.lastName,
        organisation: existingCf.organisation ? undefined : c.company,
        job_title: existingCf.job_title ? undefined : c.title,
        linkedin: existingCf.linkedin ? undefined : c.linkedin,
        website: existingCf.website ? undefined : c.website,
      });
      if (cfPatch) backfill.customFields = { ...existingCf, ...cfPatch };

      if (backfill.verifiedPhone || backfill.lemlistLeadId || backfill.customFields) backfills.push(backfill);
      continue;
    }
    if (dedupeKey && seenThisBatch.has(dedupeKey)) {
      matched++; // a duplicate within this same batch (e.g. the same page re-sent)
      continue;
    }
    if (!firstName) {
      skipped++;
      continue;
    }
    if (dedupeKey) seenThisBatch.add(dedupeKey);

    toInsert.push({
      firstName,
      email: c.email?.trim() || null,
      statusId: status.id,
      sourceId: source.id,
      verifiedPhone: phone,
      enrichmentStatus: "Not enriched",
      outreachStatus: "Not started",
      leadOwnerId: owner?.id ?? null,
      // No real actor is ever involved on this path (a CSV upload or lemlist pull synced from
      // the dialer repo, not a signed-in rep clicking something) — same reasoning as
      // createLeadRecord's own createdBy fix; leave it honestly null rather than attributing to
      // whichever user happens to sort first.
      createdBy: null,
      lemlistLeadId: lemlistLeadId ?? null,
      lemlistCampaignId: c.lemlistCampaignId?.trim() || null,
      customFields: nonNull({ last_name: c.lastName, organisation: c.company, job_title: c.title, linkedin: c.linkedin, website: c.website }),
    });
    created++;
  }

  for (let i = 0; i < toInsert.length; i += 500) {
    await db.insert(leads).values(toInsert.slice(i, i + 500));
  }
  for (const b of backfills) {
    await db
      .update(leads)
      .set({
        ...(b.verifiedPhone ? { verifiedPhone: b.verifiedPhone } : {}),
        ...(b.lemlistLeadId ? { lemlistLeadId: b.lemlistLeadId } : {}),
        ...(b.customFields ? { customFields: b.customFields } : {}),
      })
      .where(eq(leads.id, b.id));
  }

  return { created, matched, skipped };
}

/* CSV → dial queue import. Unlike importLeadRows (lib/db/import-leads.ts), this doesn't require
   email or a lead source — the one thing every row needs is a usable phone number, since the whole
   point is queuing it for a call. Matches an existing Lead by phone first, then email, before
   creating a new one (direct ask: "match existing, create if not found") — mirrors
   app/o/calls/queue-actions.ts's buildDialQueue() resolve-or-create pattern for lemlist-sourced
   rows. Newly created leads are owned by the importer (ownerId === actorId — self-import only, no
   rep picker) so they land straight in the queue this same person is about to work.

   M171 bug fix — real report: "I map fields but it fails to upload." Root cause was performance,
   not logic: the original version called createLeadRecord() + appendToQueue() per row, each doing
   several of their own sequential DB round trips (status/source lookup, an owner fallback select,
   an "already queued?" select, a "last position" select, then the insert) — ~7 round trips for
   every newly-created row, exactly the shape a fresh dial list is (mostly brand-new numbers). A
   realistic 50-200 row CSV was tens of seconds of sequential round trips against a pooled
   connection, well past Vercel's default Function timeout — and with no try/catch anywhere in the
   request path (see app/o/calls/queue-actions.ts's importDialQueueCsv and
   components/crm/DialCsvImportModal.tsx's submit()), a timeout was an unhandled rejection that
   silently reverted the modal to the mapping step instead of showing an error.

   Fixed by mirroring importLeadRows' already-proven pattern: resolve the constant status/source
   once (not per row), resolve existing-pending/last-position once, and batch both the lead inserts
   and the queue inserts (chunked at 500, matching importLeadRows) instead of one INSERT per row. */
import { eq, and, desc } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { leads, contacts, dialQueueItems } from "./schema";
import { ensureLeadSource } from "./reference";
import { getOrCreateStatusByRole } from "./lead-statuses";
import { applyMapping, type FieldMapping } from "../leads/field-mapping";
import { normalizePhone } from "../leads/phone";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

const clean = (v: string | null | undefined) => {
  const t = (v ?? "").trim();
  return t ? t : null;
};

export type DialImportSummary = {
  queued: number;
  matched: number;
  created: number;
  skipped: number;
  errors: { row: number; reason: string }[];
};

export async function importDialQueueRows(
  db: AnyPgDb,
  rawRows: Record<string, unknown>[],
  mapping: FieldMapping,
  ownerId: string,
  actorId: string
): Promise<DialImportSummary> {
  const leadByPhone = new Map<string, string>();
  const leadByEmail = new Map<string, string>();
  for (const r of await db.select({ id: leads.id, phone: leads.verifiedPhone, email: leads.email }).from(leads)) {
    if (r.phone) leadByPhone.set(r.phone, r.id);
    if (r.email) leadByEmail.set(r.email.toLowerCase(), r.id);
  }
  // A row that only matches a Contact (already converted) has no Lead row to queue against — the
  // native dialer works Leads only, same rule buildDialQueue() already applies. Contact has no
  // typed phone column (it's a reserved custom field there), so this checks email only, same as
  // buildDialQueue's own contact-skip check.
  const contactEmails = new Set<string>();
  for (const r of await db.select({ email: contacts.email }).from(contacts)) {
    if (r.email) contactEmails.add(r.email.toLowerCase());
  }

  // Resolved once — this file always uses the same status ("open") and source label, unlike
  // importLeadRows' per-row source. Re-fetching per row (the original bug) was pure waste.
  const status = await getOrCreateStatusByRole(db, "open");
  const source = await ensureLeadSource(db, "CSV import — dial queue");

  // appendToQueue()'s own "already pending?" and "last position" checks, inlined and run ONCE
  // instead of once per row (see that function's own comment, lib/db/dial-queue.ts, for the
  // position/createdAt semantics this replicates exactly).
  const alreadyPending = new Set<string>(); // leadId
  for (const r of await db
    .select({ leadId: dialQueueItems.leadId })
    .from(dialQueueItems)
    .where(and(eq(dialQueueItems.ownerId, ownerId), eq(dialQueueItems.status, "pending")))) {
    alreadyPending.add(r.leadId);
  }
  const [lastPending] = await db
    .select({ position: dialQueueItems.position, createdAt: dialQueueItems.createdAt })
    .from(dialQueueItems)
    .where(and(eq(dialQueueItems.ownerId, ownerId), eq(dialQueueItems.status, "pending")))
    .orderBy(desc(dialQueueItems.position))
    .limit(1);
  let nextPosition = (lastPending?.position ?? -1) + 1;
  const batchCreatedAt = lastPending?.createdAt ?? new Date();

  let queued = 0;
  let matched = 0;
  let created = 0;
  let skipped = 0;
  const errors: { row: number; reason: string }[] = [];
  const seenPhones = new Set<string>(); // de-dup within this file
  const queuedThisBatch = new Set<string>(alreadyPending); // leadId -> already has (or will have) a pending row

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const leadsToInsert: any[] = [];
  // Deferred until the new leads' generated ids come back from the bulk insert below.
  const pendingForNewLead: { phone: string }[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const queueToInsert: any[] = [];

  for (let idx = 0; idx < rawRows.length; idx++) {
    const mapped = applyMapping(rawRows[idx], mapping);
    // Same "keep the raw value rather than drop the row" fallback importLeadRows uses (lib/db/
    // import-leads.ts) — an odd/unparseable phone still shows up queued for a human to notice and
    // fix, rather than silently vanishing from the import. Only a genuinely blank phone column is
    // a hard skip, since there's nothing at all to dial or fix.
    const phone = mapped.phone ? (normalizePhone(mapped.phone) ?? mapped.phone) : null;
    if (!phone) {
      errors.push({ row: idx + 1, reason: "missing phone number" });
      skipped++;
      continue;
    }
    if (seenPhones.has(phone)) {
      errors.push({ row: idx + 1, reason: `duplicate phone in file (${phone})` });
      skipped++;
      continue;
    }
    seenPhones.add(phone);

    const emailKey = mapped.email?.toLowerCase();
    const leadId = leadByPhone.get(phone) ?? (emailKey ? leadByEmail.get(emailKey) : undefined);

    if (!leadId && emailKey && contactEmails.has(emailKey)) {
      errors.push({ row: idx + 1, reason: "matches an existing Contact, not a Lead — the dialer can't queue a converted contact" });
      skipped++;
      continue;
    }

    if (!leadId) {
      if (!mapped.firstName) {
        errors.push({ row: idx + 1, reason: "no existing match and missing first name — can't create a new lead without one" });
        skipped++;
        continue;
      }
      const customFields = Object.fromEntries(
        Object.entries({
          last_name: mapped.lastName,
          organisation: mapped.organization,
          job_title: mapped.jobTitle,
          website: mapped.website,
        }).filter(([, v]) => v != null && v !== "")
      );
      leadsToInsert.push({
        firstName: clean(mapped.firstName), // non-null: checked above
        email: clean(mapped.email),
        statusId: status.id,
        sourceId: source.id,
        verifiedPhone: normalizePhone(phone) ?? clean(phone),
        enrichmentStatus: "Not enriched",
        outreachStatus: "Not started",
        leadOwnerId: ownerId,
        createdBy: actorId,
        customFields: Object.keys(customFields).length ? customFields : null,
      });
      pendingForNewLead.push({ phone });
      created++;
      queued++; // matches the pre-batching code's unconditional `queued++` after every resolved row
    } else {
      matched++;
      queued++;
      if (!queuedThisBatch.has(leadId)) {
        queuedThisBatch.add(leadId);
        queueToInsert.push({ leadId, ownerId, position: nextPosition++, status: "pending" as const, createdAt: batchCreatedAt });
      }
    }
  }

  // Bulk-create every new lead, then correlate the generated ids back by phone (unique within this
  // batch via seenPhones above) — order-independent, so it holds even if a chunked multi-row
  // RETURNING doesn't preserve input order.
  const createdIdByPhone = new Map<string, string>();
  for (let i = 0; i < leadsToInsert.length; i += 500) {
    const inserted = await db
      .insert(leads)
      .values(leadsToInsert.slice(i, i + 500))
      .returning({ id: leads.id, verifiedPhone: leads.verifiedPhone });
    for (const row of inserted) {
      if (row.verifiedPhone) createdIdByPhone.set(row.verifiedPhone, row.id);
    }
  }
  for (const { phone } of pendingForNewLead) {
    const leadId = createdIdByPhone.get(normalizePhone(phone) ?? clean(phone) ?? phone);
    if (!leadId) continue; // shouldn't happen — every inserted row's verifiedPhone was set from this same phone
    queueToInsert.push({ leadId, ownerId, position: nextPosition++, status: "pending" as const, createdAt: batchCreatedAt });
  }

  for (let i = 0; i < queueToInsert.length; i += 500) {
    await db.insert(dialQueueItems).values(queueToInsert.slice(i, i + 500));
  }

  return { queued, matched, created, skipped, errors };
}

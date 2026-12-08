/* CSV → Leads import. Takes an explicit column mapping chosen in the UI (not re-guessed here,
   so what the user previewed is exactly what gets imported), enforces the required fields
   (first name, last name, email, lead source), resolves/creates the per-row lead source, and
   de-dups by email against existing leads/contacts and within the file. */
import type { PgDatabase } from "drizzle-orm/pg-core";
import { leads, contacts, users } from "./schema";
import { ensureLeadSource } from "./reference";
import { getOrCreateStatusByRole } from "./lead-statuses";
import { applyMapping, missingRequired, type FieldMapping } from "../leads/field-mapping";
import { normalizePhone } from "../leads/phone";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type ImportSummary = {
  imported: number;
  skipped: number;
  errors: { row: number; reason: string }[];
};

export async function importLeadRows(
  db: AnyPgDb,
  rawRows: Record<string, unknown>[],
  mapping: FieldMapping,
  actorId: string | null = null
): Promise<ImportSummary> {
  const status = await getOrCreateStatusByRole(db, "open");
  const [admin] = await db.select().from(users).limit(1);

  // de-dup keys: existing lead + contact emails, plus emails seen earlier in this file
  const seenEmails = new Set<string>();
  for (const r of await db.select({ email: leads.email }).from(leads))
    if (r.email) seenEmails.add(r.email.toLowerCase());
  for (const r of await db.select({ email: contacts.email }).from(contacts))
    if (r.email) seenEmails.add(r.email.toLowerCase());

  // lead sources are created on demand and reused within the batch (one label -> one row, even
  // if hundreds of leads cite it) rather than re-querying/inserting per row.
  const sourceCache = new Map<string, string>(); // label (lower) -> source id

  let imported = 0;
  let skipped = 0;
  const errors: { row: number; reason: string }[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const toInsert: any[] = [];

  for (let idx = 0; idx < rawRows.length; idx++) {
    const mapped = applyMapping(rawRows[idx], mapping);
    const missing = missingRequired(mapped);
    if (missing.length) {
      errors.push({ row: idx + 1, reason: `missing ${missing.map((f) => f.label).join(", ")}` });
      skipped++;
      continue;
    }
    const key = mapped.email!.toLowerCase();
    if (seenEmails.has(key)) {
      errors.push({ row: idx + 1, reason: `duplicate email (${mapped.email})` });
      skipped++;
      continue;
    }
    seenEmails.add(key);

    const sourceLabel = mapped.leadSource!.trim();
    const sourceKey = sourceLabel.toLowerCase();
    let sourceId = sourceCache.get(sourceKey);
    if (!sourceId) {
      const source = await ensureLeadSource(db, sourceLabel, sourceCache.size);
      sourceId = source.id;
      sourceCache.set(sourceKey, sourceId);
    }

    // Keep the raw value if it can't be parsed into a real number rather than dropping it —
    // an odd CSV export still shows up for someone to fix, not silently vanishes.
    const phone = mapped.phone ? (normalizePhone(mapped.phone) ?? mapped.phone) : null;

    const customFields = Object.fromEntries(
      Object.entries({
        last_name: mapped.lastName,
        organisation: mapped.organization,
        job_title: mapped.jobTitle,
        phone,
        website: mapped.website,
      }).filter(([, v]) => v != null && v !== "")
    );

    toInsert.push({
      firstName: mapped.firstName!, // non-null: missingRequired() already checked above
      email: mapped.email,
      statusId: status.id,
      sourceId,
      enrichmentStatus: "Not enriched",
      outreachStatus: "Not started",
      leadOwnerId: admin?.id ?? null,
      // A real person is always behind a CSV import (they picked the file and confirmed the
      // mapping) — attribute to them when known, rather than the old "first user on file" guess
      // or a blanket null. Falls back to null only if this ran with no session (e.g. a script).
      createdBy: actorId,
      customFields: Object.keys(customFields).length ? customFields : null,
    });
    imported++;
  }

  for (let i = 0; i < toInsert.length; i += 500) {
    await db.insert(leads).values(toInsert.slice(i, i + 500));
  }
  return { imported, skipped, errors };
}

/* Admin -> Duplicates. M116 (lib/db/leads-write.ts, lib/db/deals-write.ts) only warns at
   create time; this catches records that already exist — pre-M116 imports, webhook races, manual
   double-entry. Same natural-key matching M116 already uses: Lead by email, Contact by email
   scoped to its account (see deals-write.ts's findContactByEmail for why it's account-scoped, not
   global — a shared personal email across two unrelated companies isn't a duplicate). */
import { sql, eq, inArray, isNull, and, type SQL } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import {
  leads,
  contacts,
  opportunities,
  opportunityContacts,
  interactions,
  callTranscripts,
  dialQueueItems,
  tasks,
  msas,
} from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type LeadDuplicateGroup = {
  email: string;
  leads: { id: string; firstName: string; createdAt: Date }[];
};

export type ContactDuplicateGroup = {
  email: string;
  accountId: string;
  contacts: { id: string; firstName: string; lastName: string | null; createdAt: Date }[];
};

function groupByKey<T>(rows: T[], keyOf: (row: T) => string): T[][] {
  const byKey = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)!.push(row);
  }
  return [...byKey.values()].filter((g) => g.length > 1);
}

// ponytail: hard row cap, not a true "first N groups" limit — grouping happens in JS after the
// fetch, so this bounds worst-case query/memory size rather than guaranteeing an exact group
// count. 500 rows comfortably covers realistic near-term duplicate volumes; revisit with real
// pagination if that stops being true.
const DUPLICATE_ROW_CAP = 500;

export async function findLeadDuplicateGroups(db: AnyPgDb): Promise<LeadDuplicateGroup[]> {
  const rows = await db
    .select({ id: leads.id, firstName: leads.firstName, email: leads.email, createdAt: leads.createdAt })
    .from(leads)
    .where(and(isNull(leads.deletedAt), sql`${leads.email} is not null and ${leads.email} <> ''`))
    .orderBy(leads.createdAt)
    .limit(DUPLICATE_ROW_CAP);
  return groupByKey(rows, (r) => r.email!.trim().toLowerCase()).map((g) => ({
    email: g[0].email!.trim().toLowerCase(),
    leads: g.map(({ id, firstName, createdAt }) => ({ id, firstName, createdAt })),
  }));
}

export async function findContactDuplicateGroups(db: AnyPgDb): Promise<ContactDuplicateGroup[]> {
  const rows = await db
    .select({
      id: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      email: contacts.email,
      accountId: contacts.accountId,
      createdAt: contacts.createdAt,
    })
    .from(contacts)
    .where(and(isNull(contacts.deletedAt), sql`${contacts.email} is not null and ${contacts.email} <> ''`, sql`${contacts.accountId} is not null`))
    .orderBy(contacts.createdAt)
    .limit(DUPLICATE_ROW_CAP);
  return groupByKey(rows, (r) => `${r.accountId}::${r.email!.trim().toLowerCase()}`).map((g) => ({
    email: g[0].email!.trim().toLowerCase(),
    accountId: g[0].accountId!,
    contacts: g.map(({ id, firstName, lastName, createdAt }) => ({ id, firstName, lastName, createdAt })),
  }));
}

/** customFields merge direction for a "duplicate absorbed into a survivor" merge: the OPPOSITE of
 *  jsonbMerge's (a normal edit's new values should win over what's stored) — here the keeper's own
 *  values must win, the duplicate only fills gaps the keeper never had. */
function fillGapsFrom(column: unknown, donor: Record<string, unknown>): SQL {
  return sql`${JSON.stringify(donor)}::jsonb || COALESCE(${column}, '{}'::jsonb)`;
}

/** Merges every mergeId's data into keepId (reassigns every FK that points at a Lead — see
 *  schema.ts's leads.id references — and fills any customFields gap keepId doesn't already have),
 *  then soft-deletes each mergeId. keepId itself is untouched beyond gaining the filled-in fields. */
export async function mergeLeadRecords(db: AnyPgDb, keepId: string, mergeIds: string[]): Promise<void> {
  const ids = mergeIds.filter((id) => id !== keepId);
  if (!ids.length) return;

  const donors = await db.select({ id: leads.id, customFields: leads.customFields }).from(leads).where(inArray(leads.id, ids));
  for (const donor of donors) {
    if (donor.customFields) {
      await db.update(leads).set({ customFields: fillGapsFrom(leads.customFields, donor.customFields as Record<string, unknown>) }).where(eq(leads.id, keepId));
    }
  }

  await db.update(opportunities).set({ leadId: keepId }).where(inArray(opportunities.leadId, ids));
  await db.update(interactions).set({ leadId: keepId }).where(inArray(interactions.leadId, ids));
  await db.update(callTranscripts).set({ leadId: keepId }).where(inArray(callTranscripts.leadId, ids));
  await db.update(dialQueueItems).set({ leadId: keepId }).where(inArray(dialQueueItems.leadId, ids));
  await db.update(tasks).set({ leadId: keepId }).where(inArray(tasks.leadId, ids));

  await db.update(leads).set({ deletedAt: new Date() }).where(inArray(leads.id, ids));
}

/** Same shape as mergeLeadRecords, for Contacts. opportunity_contacts has a composite
 *  (opportunityId, contactId) primary key, so a straight reassign can collide when keepId is
 *  already linked to the same opportunity as a mergeId — drop those collisions first, then
 *  reassign what's left. */
export async function mergeContactRecords(db: AnyPgDb, keepId: string, mergeIds: string[]): Promise<void> {
  const ids = mergeIds.filter((id) => id !== keepId);
  if (!ids.length) return;

  const donors = await db.select({ id: contacts.id, customFields: contacts.customFields }).from(contacts).where(inArray(contacts.id, ids));
  for (const donor of donors) {
    if (donor.customFields) {
      await db.update(contacts).set({ customFields: fillGapsFrom(contacts.customFields, donor.customFields as Record<string, unknown>) }).where(eq(contacts.id, keepId));
    }
  }

  const keepOpps = await db.select({ opportunityId: opportunityContacts.opportunityId }).from(opportunityContacts).where(eq(opportunityContacts.contactId, keepId));
  const keepOppIds = keepOpps.map((r) => r.opportunityId);
  if (keepOppIds.length) {
    await db.delete(opportunityContacts).where(and(inArray(opportunityContacts.contactId, ids), inArray(opportunityContacts.opportunityId, keepOppIds)));
  }
  await db.update(opportunityContacts).set({ contactId: keepId }).where(inArray(opportunityContacts.contactId, ids));

  await db.update(interactions).set({ contactId: keepId }).where(inArray(interactions.contactId, ids));
  await db.update(opportunities).set({ meddpiccEconomicBuyerContactId: keepId }).where(inArray(opportunities.meddpiccEconomicBuyerContactId, ids));
  await db.update(opportunities).set({ meddpiccChampionContactId: keepId }).where(inArray(opportunities.meddpiccChampionContactId, ids));
  await db.update(msas).set({ signedByContactId: keepId }).where(inArray(msas.signedByContactId, ids));
  await db.update(tasks).set({ contactId: keepId }).where(inArray(tasks.contactId, ids));
  await db.update(leads).set({ convertedContactId: keepId }).where(inArray(leads.convertedContactId, ids));

  await db.update(contacts).set({ deletedAt: new Date() }).where(inArray(contacts.id, ids));
}

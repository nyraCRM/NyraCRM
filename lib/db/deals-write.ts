/* Deal-mode record creation — pure DB logic; the server actions in app/d/actions.ts wrap these.
   Mirrors lib/db/leads-write.ts. Accounts/Contacts/Opportunities are normally born at lead
   conversion; these are the manual (AE) create paths for the Deals surface. */
import { getDefaultCurrency } from "./org-settings";
import { eq, and, isNull, inArray } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import {
  accounts,
  contacts,
  opportunities,
  opportunityContacts,
  opportunityStages,
  commercialDocuments,
  msas,
  products,
} from "./schema";
import { jsonbMerge } from "./jsonb-merge";
import { emitWebhook } from "../webhooks/outbound";
import { syncRecordToSupermemory } from "@/lib/supermemory/sync";
import { ensureLeadSource } from "./reference";
import { listStageRows } from "./opportunity-stages";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

const clean = (v: string | null | undefined) => {
  const t = (v ?? "").trim();
  return t ? t : null;
};

/** Find-or-create an opportunity stage by label (keeps create resilient on an unseeded DB). Used
 *  only when a caller names a specific stage explicitly — see resolveDefaultStage below for the
 *  "no stage given" case, which no longer hardcodes a label (M159). */
async function ensureOppStage(db: AnyPgDb, label: string, position = 0, color: string | null = null) {
  const [r] = await db.select().from(opportunityStages).where(eq(opportunityStages.label, label)).limit(1);
  if (r) return r;
  const [n] = await db.insert(opportunityStages).values({ label, position, color }).returning();
  return n;
}

/** M159 — the stage a freshly-created opportunity lands on when nothing explicit was picked:
 *  whichever stage currently sits first in position order, queried live, rather than a hardcoded
 *  label. Admin-reordering the pipeline (Admin → Pipeline) changes the entry point automatically
 *  instead of silently creating opportunities on a stage that's no longer first. Creates a
 *  fallback "Demo Done" stage only in the pathological case of a totally unseeded stages table. */
async function resolveDefaultStage(db: AnyPgDb) {
  const [first] = await listStageRows(db);
  if (first) return first;
  return ensureOppStage(db, "Demo Done", 0, "#E24AF2");
}

/** Duplicate check for the manual New Account form — domain is accounts' real unique constraint
 *  (see schema.ts), so without this the create would 500 with a raw Postgres constraint-violation
 *  message instead of a friendly warning. Excludes soft-deleted accounts. */
export async function findAccountByDomain(db: AnyPgDb, domain: string): Promise<{ id: string; name: string } | null> {
  const d = clean(domain);
  if (!d) return null;
  const [row] = await db
    .select({ id: accounts.id, name: accounts.name })
    .from(accounts)
    .where(and(eq(accounts.domain, d), isNull(accounts.deletedAt)))
    .limit(1);
  return row ?? null;
}

/** Duplicate check for the manual New Contact form — email has no unique constraint (a household
 *  can share one), but a same-account repeat is almost always an accidental double-entry. Scoped
 *  to the account being created under, not global, so e.g. two different companies' contacts
 *  sharing a personal email never false-positive. Excludes soft-deleted contacts. */
export async function findContactByEmail(db: AnyPgDb, email: string, accountId: string): Promise<{ id: string; firstName: string; lastName: string | null } | null> {
  const e = clean(email);
  if (!e || !accountId) return null;
  const [row] = await db
    .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName })
    .from(contacts)
    .where(and(eq(contacts.email, e), eq(contacts.accountId, accountId), isNull(contacts.deletedAt)))
    .limit(1);
  return row ?? null;
}

export async function createAccountRecord(
  db: AnyPgDb,
  input: { name: string; domain?: string; lifecycleStatus?: string; ownerId?: string | null; customFields?: Record<string, unknown> },
  actorId: string | null
): Promise<{ id: string }> {
  const name = clean(input.name);
  if (!name) throw new Error("Company name is required");
  const [row] = await db
    .insert(accounts)
    .values({
      name,
      domain: clean(input.domain),
      lifecycleStatus: clean(input.lifecycleStatus) ?? "Lead",
      ownerId: input.ownerId ?? actorId, // the account "owns" its book; contacts/opps mirror it
      createdBy: actorId,
      customFields: input.customFields && Object.keys(input.customFields).length ? input.customFields : null,
    })
    .returning();
  // Outbound sync (lib/webhooks/outbound.ts) — voided, never awaited; see createLeadRecord's
  // comment in lib/db/leads-write.ts for the reasoning.
  void emitWebhook(db, "account", "created", row.id);
  void syncRecordToSupermemory(db, "account", "created", row.id);
  return { id: row.id };
}

/** The member who owns an account (its book of contacts + opportunities mirror this). */
async function accountOwner(db: AnyPgDb, accountId: string): Promise<string | null> {
  const [a] = await db.select({ ownerId: accounts.ownerId }).from(accounts).where(eq(accounts.id, accountId)).limit(1);
  return a?.ownerId ?? null;
}

export async function createContactRecord(
  db: AnyPgDb,
  input: { firstName: string; lastName?: string; email?: string; accountId: string; customFields?: Record<string, unknown> },
  actorId: string | null
): Promise<{ id: string }> {
  const firstName = clean(input.firstName);
  if (!firstName) throw new Error("First name is required");
  if (!clean(input.accountId)) throw new Error("An account is required");
  const [row] = await db
    .insert(contacts)
    .values({
      firstName,
      lastName: clean(input.lastName),
      email: clean(input.email),
      accountId: input.accountId,
      ownerId: (await accountOwner(db, input.accountId)) ?? actorId, // mirror the account
      createdBy: actorId,
      customFields: input.customFields && Object.keys(input.customFields).length ? input.customFields : null,
    })
    .returning();
  void emitWebhook(db, "contact", "created", row.id);
  void syncRecordToSupermemory(db, "contact", "created", row.id);
  return { id: row.id };
}

export async function createOpportunityRecord(
  db: AnyPgDb,
  input: { name: string; accountId: string; stageLabel?: string; sourceLabel?: string | null; estimatedValue?: number | null; primaryContactId?: string | null; customFields?: Record<string, unknown> },
  actorId: string | null
): Promise<{ id: string }> {
  const name = clean(input.name);
  if (!name) throw new Error("Opportunity name is required");
  if (!clean(input.accountId)) throw new Error("An account is required");
  const explicitStageLabel = clean(input.stageLabel);
  const stage = explicitStageLabel ? await ensureOppStage(db, explicitStageLabel, 0, "#E24AF2") : await resolveDefaultStage(db);
  // M147 — same find-or-create-by-label pattern createLeadRecord already uses; shared lead_sources
  // table, see that column's own schema comment for why.
  const source = input.sourceLabel ? await ensureLeadSource(db, input.sourceLabel) : null;
  const [row] = await db
    .insert(opportunities)
    .values({
      name,
      accountId: input.accountId,
      stageId: stage.id,
      sourceId: source?.id ?? null,
      estimatedValue: input.estimatedValue ?? null,
      value: input.estimatedValue ?? null,
      ownerId: (await accountOwner(db, input.accountId)) ?? actorId, // always mirror the account owner
      createdBy: actorId,
      customFields: input.customFields && Object.keys(input.customFields).length ? input.customFields : null,
    })
    .returning();
  const primary = clean(input.primaryContactId);
  if (primary) {
    await db.insert(opportunityContacts).values({ opportunityId: row.id, contactId: primary, isPrimary: true });
  }
  void emitWebhook(db, "opportunity", "created", row.id);
  void syncRecordToSupermemory(db, "opportunity", "created", row.id);
  return { id: row.id };
}

/** Link another contact. The first contact on an opportunity becomes primary. */
export async function addOpportunityContactLink(db: AnyPgDb, opportunityId: string, contactId: string): Promise<void> {
  const contact = clean(contactId);
  if (!contact) throw new Error("Pick a contact.");
  const [person] = await db.select({ id: contacts.id }).from(contacts).where(and(eq(contacts.id, contact), isNull(contacts.deletedAt))).limit(1);
  if (!person) throw new Error("Contact not found.");
  const [existing] = await db
    .select({ contactId: opportunityContacts.contactId })
    .from(opportunityContacts)
    .where(and(eq(opportunityContacts.opportunityId, opportunityId), eq(opportunityContacts.contactId, contact)))
    .limit(1);
  if (existing) throw new Error("That contact is already on this opportunity.");
  const [primary] = await db
    .select({ contactId: opportunityContacts.contactId })
    .from(opportunityContacts)
    .where(and(eq(opportunityContacts.opportunityId, opportunityId), eq(opportunityContacts.isPrimary, true)))
    .limit(1);
  await db.insert(opportunityContacts).values({ opportunityId, contactId: contact, isPrimary: !primary });
}

/** Move the single primary checkmark. Clears the previous primary first so the unique index holds. */
export async function setOpportunityPrimaryContact(db: AnyPgDb, opportunityId: string, contactId: string): Promise<void> {
  const contact = clean(contactId);
  if (!contact) throw new Error("Pick a contact.");
  await db.transaction(async (tx) => {
    const [link] = await tx
      .select({ contactId: opportunityContacts.contactId })
      .from(opportunityContacts)
      .where(and(eq(opportunityContacts.opportunityId, opportunityId), eq(opportunityContacts.contactId, contact)))
      .limit(1);
    if (!link) throw new Error("That contact is not on this opportunity.");
    await tx.update(opportunityContacts).set({ isPrimary: false }).where(eq(opportunityContacts.opportunityId, opportunityId));
    await tx
      .update(opportunityContacts)
      .set({ isPrimary: true })
      .where(and(eq(opportunityContacts.opportunityId, opportunityId), eq(opportunityContacts.contactId, contact)));
  });
}

/** A primary contact stays until another contact is marked primary. */
export async function removeOpportunityContactLink(db: AnyPgDb, opportunityId: string, contactId: string): Promise<void> {
  const contact = clean(contactId);
  if (!contact) throw new Error("Pick a contact.");
  const [link] = await db
    .select({ isPrimary: opportunityContacts.isPrimary })
    .from(opportunityContacts)
    .where(and(eq(opportunityContacts.opportunityId, opportunityId), eq(opportunityContacts.contactId, contact)))
    .limit(1);
  if (!link) throw new Error("That contact is not on this opportunity.");
  if (link.isPrimary) throw new Error("Make another contact primary before removing this one.");
  await db
    .delete(opportunityContacts)
    .where(and(eq(opportunityContacts.opportunityId, opportunityId), eq(opportunityContacts.contactId, contact)));
}

export async function createProductRecord(
  db: AnyPgDb,
  input: { sku: string; name: string; listPrice?: number | null; productLine?: string; unit?: string; billingFrequency?: string; active?: boolean },
  actorId: string | null
): Promise<{ id: string }> {
  const sku = clean(input.sku);
  const name = clean(input.name);
  if (!sku) throw new Error("SKU is required");
  if (!name) throw new Error("Product name is required");
  const [row] = await db
    .insert(products)
    .values({
      sku,
      name,
      listPrice: input.listPrice ?? 0,
      currency: await getDefaultCurrency(db),
      productLine: clean(input.productLine),
      unit: clean(input.unit),
      billingFrequency: clean(input.billingFrequency),
      active: input.active ?? true,
      createdBy: actorId,
    })
    .returning();
  return { id: row.id };
}

export async function updateProductRecord(
  db: AnyPgDb,
  id: string,
  input: { sku?: string; name?: string; listPrice?: number | null; productLine?: string; unit?: string; billingFrequency?: string; active?: boolean }
): Promise<void> {
  const patch: Partial<typeof products.$inferInsert> = {};
  if (input.sku !== undefined) {
    const sku = clean(input.sku);
    if (!sku) throw new Error("SKU is required");
    patch.sku = sku;
  }
  if (input.name !== undefined) {
    const name = clean(input.name);
    if (!name) throw new Error("Product name is required");
    patch.name = name;
  }
  if (input.listPrice !== undefined) patch.listPrice = input.listPrice ?? 0;
  if (input.productLine !== undefined) patch.productLine = clean(input.productLine);
  if (input.unit !== undefined) patch.unit = clean(input.unit);
  if (input.billingFrequency !== undefined) patch.billingFrequency = clean(input.billingFrequency);
  if (input.active !== undefined) patch.active = input.active;
  if (Object.keys(patch).length === 0) return;
  await db.update(products).set({ ...patch, updatedAt: new Date() }).where(eq(products.id, id));
}

export async function createQuoteRecord(
  db: AnyPgDb,
  input: {
    opportunityId: string;
    status?: string;
    documentNumber?: string;
    subtotal?: number | null;
    currency?: string | null;
    /** Optional historical rate supplied by the caller. */
    exchangeRate?: number | null;
  },
  actorId: string | null
): Promise<{ id: string }> {
  if (!clean(input.opportunityId)) throw new Error("An opportunity is required");
  const subtotal = input.subtotal ?? 0;
  const [row] = await db
    .insert(commercialDocuments)
    .values({
      opportunityId: input.opportunityId,
      status: clean(input.status) ?? "Quote",
      documentNumber: clean(input.documentNumber),
      subtotal,
      total: subtotal,
      currency: clean(input.currency) ?? await getDefaultCurrency(db),
      exchangeRate: input.exchangeRate ?? null,
      createdBy: actorId,
    })
    .returning();
  return { id: row.id };
}

export async function createMsaRecord(
  db: AnyPgDb,
  input: { opportunityId: string; title?: string; status?: string; termMonths?: number | null; contractValue?: number | null; documentNumber?: string },
  actorId: string | null
): Promise<{ id: string }> {
  if (!clean(input.opportunityId)) throw new Error("An opportunity is required");
  // denormalise the account from the opportunity for account-level MSA views
  const [opp] = await db.select({ accountId: opportunities.accountId }).from(opportunities).where(eq(opportunities.id, input.opportunityId)).limit(1);
  const [row] = await db
    .insert(msas)
    .values({
      opportunityId: input.opportunityId,
      accountId: opp?.accountId ?? null,
      title: clean(input.title),
      documentNumber: clean(input.documentNumber),
      status: clean(input.status) ?? "Draft",
      termMonths: input.termMonths ?? null,
      contractValue: input.contractValue ?? null,
      currency: await getDefaultCurrency(db),
      createdBy: actorId,
    })
    .returning();
  return { id: row.id };
}

/** Every field is optional and, if omitted (`undefined`, not just falsy), is left completely
 *  untouched in the database — this is what makes it safe for a single card/"bubble" on the
 *  record page to save just its own fields without a caller needing to fetch-and-resupply
 *  everything else first (previously every field here was unconditional, so a partial caller
 *  would have nulled out whatever it didn't mention). `customFields`, when given, merges into the
 *  existing JSONB via jsonbMerge rather than replacing the column — see that function's own
 *  comment. `name`/`firstName` still validate as non-empty *when present*, since the column itself
 *  is NOT NULL; a caller that isn't the card owning that field simply never includes it. */
export async function updateAccountRecord(
  db: AnyPgDb,
  id: string,
  input: { name?: string; domain?: string | null; lifecycleStatus?: string | null; customFields?: Record<string, unknown>; createdAt?: Date }
): Promise<void> {
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (input.name !== undefined) {
    const name = clean(input.name);
    if (!name) throw new Error("Company name is required");
    set.name = name;
  }
  if (input.domain !== undefined) set.domain = clean(input.domain);
  if (input.lifecycleStatus !== undefined) set.lifecycleStatus = clean(input.lifecycleStatus) ?? "Lead";
  if (input.customFields !== undefined) set.customFields = jsonbMerge(accounts.customFields, input.customFields);
  if (input.createdAt) set.createdAt = input.createdAt;
  await db.update(accounts).set(set).where(eq(accounts.id, id));
  void emitWebhook(db, "account", "updated", id);
  void syncRecordToSupermemory(db, "account", "updated", id);
}

export async function updateContactRecord(
  db: AnyPgDb,
  id: string,
  input: { firstName?: string; lastName?: string | null; email?: string | null; customFields?: Record<string, unknown>; createdAt?: Date }
): Promise<void> {
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (input.firstName !== undefined) {
    const firstName = clean(input.firstName);
    if (!firstName) throw new Error("First name is required");
    set.firstName = firstName;
  }
  if (input.lastName !== undefined) set.lastName = clean(input.lastName);
  if (input.email !== undefined) set.email = clean(input.email);
  if (input.customFields !== undefined) set.customFields = jsonbMerge(contacts.customFields, input.customFields);
  if (input.createdAt) set.createdAt = input.createdAt;
  await db.update(contacts).set(set).where(eq(contacts.id, id));
  void emitWebhook(db, "contact", "updated", id);
  void syncRecordToSupermemory(db, "contact", "updated", id);
}

export type MeddpiccInput = {
  metrics?: string | null;
  economicBuyerContactId?: string | null;
  decisionCriteria?: string | null;
  decisionProcess?: string | null;
  paperProcess?: string | null;
  identifyPain?: string | null;
  championContactId?: string | null;
  competition?: string | null;
};

/** No `stageLabel`/stage handling here on purpose — `updateOpportunityStage` (this file's own
 *  export used by components/crm/StageSelect.tsx) is the sole owner of stage changes, since it
 *  also runs the validateTransition gate this function's old duplicate stageLabel path never had.
 *  Every other field is optional and, if omitted, left untouched — see updateAccountRecord's doc
 *  comment for why (the short version: a single bubble/card on the record page only ever supplies
 *  its own fields). `estimatedValue` and `value` are still a matched pair (see the inline comment
 *  below) but only move together when the bubble that owns `estimatedValue` actually submits it. */
export async function updateOpportunityRecord(
  db: AnyPgDb,
  id: string,
  input: {
    name?: string;
    sourceLabel?: string | null;
    estimatedValue?: number | null;
    expectedCloseDate?: string | null;
    lossReason?: string | null;
    nextStep?: string | null;
    nextStepDue?: string | null;
    customFields?: Record<string, unknown>;
    createdAt?: Date;
    meddpicc?: MeddpiccInput;
  }
): Promise<void> {
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (input.name !== undefined) {
    const name = clean(input.name);
    if (!name) throw new Error("Opportunity name is required");
    set.name = name;
  }
  if (input.sourceLabel !== undefined) {
    const source = input.sourceLabel ? await ensureLeadSource(db, input.sourceLabel) : null;
    set.sourceId = source?.id ?? null;
  }
  if (input.estimatedValue !== undefined) {
    // No quote-sync exists yet (see docs/crm-plan.md §4's money-flow rule — not wired up: a
    // Commercial Document never updates opportunities.value after creation either), so `value`
    // is still just a snapshot of estimatedValue, same as createOpportunityRecord sets it.
    // Leaving it untouched here would let the old figure permanently mask a new
    // estimatedValue via getOppDetail's `row.value ?? row.estimatedValue` fallback.
    set.estimatedValue = input.estimatedValue ?? null;
    set.value = input.estimatedValue ?? null;
  }
  if (input.expectedCloseDate !== undefined) set.expectedCloseDate = input.expectedCloseDate || null;
  if (input.lossReason !== undefined) set.lossReason = input.lossReason || null;
  // M169 — item 8: just the current value here; the caller (updateOpportunityOverview) is
  // responsible for reading the OLD value first and rolling it into the Timeline as a note before
  // calling this, since this function only ever performs the write.
  if (input.nextStep !== undefined) set.nextStep = input.nextStep || null;
  if (input.nextStepDue !== undefined) set.nextStepDue = input.nextStepDue || null;
  if (input.customFields !== undefined) set.customFields = jsonbMerge(opportunities.customFields, input.customFields);
  if (input.meddpicc !== undefined) {
    const m = input.meddpicc;
    if (m.metrics !== undefined) set.meddpiccMetrics = clean(m.metrics);
    if (m.economicBuyerContactId !== undefined) set.meddpiccEconomicBuyerContactId = clean(m.economicBuyerContactId);
    if (m.decisionCriteria !== undefined) set.meddpiccDecisionCriteria = clean(m.decisionCriteria);
    if (m.decisionProcess !== undefined) set.meddpiccDecisionProcess = clean(m.decisionProcess);
    if (m.paperProcess !== undefined) set.meddpiccPaperProcess = clean(m.paperProcess);
    if (m.identifyPain !== undefined) set.meddpiccIdentifyPain = clean(m.identifyPain);
    if (m.championContactId !== undefined) set.meddpiccChampionContactId = clean(m.championContactId);
    if (m.competition !== undefined) set.meddpiccCompetition = clean(m.competition);
  }
  if (input.createdAt) set.createdAt = input.createdAt;
  await db.update(opportunities).set(set).where(eq(opportunities.id, id));
  void emitWebhook(db, "opportunity", "updated", id);
  void syncRecordToSupermemory(db, "opportunity", "updated", id);
}

/** Reassign an account's owner and cascade to its whole book — every contact + opportunity moves
    with it (the opportunity owner always mirrors the account). Returns the previous owner. */
export async function setAccountOwner(
  db: AnyPgDb,
  accountId: string,
  newOwnerId: string
): Promise<{ previousOwnerId: string | null }> {
  const previousOwnerId = await accountOwner(db, accountId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (db as any).transaction(async (tx: any) => {
    await tx.update(accounts).set({ ownerId: newOwnerId, updatedAt: new Date() }).where(eq(accounts.id, accountId));
    await tx.update(opportunities).set({ ownerId: newOwnerId }).where(eq(opportunities.accountId, accountId));
    await tx.update(contacts).set({ ownerId: newOwnerId }).where(eq(contacts.accountId, accountId));
  });
  return { previousOwnerId };
}

/** Bulk owner reassignment — Mass Update (Contacts list view's checkbox multi-select). Direct
 *  column write, unlike setAccountOwner's cascade: a Contact owns nothing downstream. */
export async function bulkSetContactOwner(db: AnyPgDb, contactIds: string[], newOwnerId: string): Promise<void> {
  if (contactIds.length === 0) return;
  await db.update(contacts).set({ ownerId: newOwnerId, updatedAt: new Date() }).where(inArray(contacts.id, contactIds));
}

/** Bulk owner reassignment — Mass Update (Opportunities list view's checkbox multi-select). A
 *  direct override of the normally-mirrored account owner (see oppsFromDb's own comment,
 *  lib/data/deals.ts) — same one-off-correction precedent createAccountRecord's owner select
 *  already establishes elsewhere; doesn't touch the parent Account or its other Opportunities. */
export async function bulkSetOpportunityOwner(db: AnyPgDb, opportunityIds: string[], newOwnerId: string): Promise<void> {
  if (opportunityIds.length === 0) return;
  await db.update(opportunities).set({ ownerId: newOwnerId, updatedAt: new Date() }).where(inArray(opportunities.id, opportunityIds));
}

/** Soft deletes (Admin-only, from the Contacts/Accounts/Opportunities list views —
 *  app/d/actions.ts's bulkDeleteContacts/bulkDeleteAccounts/bulkDeleteOpportunities). Set
 *  deletedAt rather than remove the row — each of these entities sits under a NOT NULL foreign
 *  key elsewhere (opportunity_contacts.contactId, opportunities.accountId, and
 *  opportunity_contacts/commercial_documents/msas.opportunityId respectively), so a real delete
 *  would either throw or require cascading away real sales history. Every list/detail query
 *  filters `deletedAt IS NULL` (lib/data/deals.ts). No cascade to dependents (a deleted Account's
 *  Contacts/Opportunities are untouched and still independently visible/deletable) and no restore
 *  UI yet — both explicit, low-risk scoping choices, not oversights. Idempotent. */
export async function softDeleteContactRecord(db: AnyPgDb, contactId: string): Promise<void> {
  await db.update(contacts).set({ deletedAt: new Date() }).where(eq(contacts.id, contactId));
}
export async function softDeleteAccountRecord(db: AnyPgDb, accountId: string): Promise<void> {
  await db.update(accounts).set({ deletedAt: new Date() }).where(eq(accounts.id, accountId));
}
export async function softDeleteOpportunityRecord(db: AnyPgDb, opportunityId: string): Promise<void> {
  await db.update(opportunities).set({ deletedAt: new Date() }).where(eq(opportunities.id, opportunityId));
}

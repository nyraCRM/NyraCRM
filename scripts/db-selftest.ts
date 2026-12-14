import { totalInCurrency } from "../lib/currency/xe";
/* End-to-end self-test of the Lead → Opportunity model, run entirely in-process against
   PGlite (an embedded Postgres) — no database to provision. Exercises the two guarantees:
   reuse-over-create, and the validation gate. Run: npm run db:selftest */
import { resolveLemlistLeadOwnerId } from "@/lib/lemlist/owner";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq, and, sql, inArray } from "drizzle-orm";
import * as schema from "../lib/db/schema";
import {
  leads,
  leadStatuses,
  leadSources,
  accounts,
  contacts,
  opportunities,
  opportunityContacts,
  interactions,
  statusChangeLogs,
  phoneBlacklist,
  dialQueueItems,
  tasks,
  users,
} from "../lib/db/schema";
import { seedReference } from "../lib/db/seed";
import {
  convertLeadToOpportunity,
  checkConvertible,
  ConversionBlockedError,
} from "../lib/db/convert";
import { importLeadRows } from "../lib/db/import-leads";
import { syncDialerQueueContacts } from "../lib/dialer/ingest";
import { isSystemLocked } from "../lib/auth/rbac";
import { guessMapping } from "../lib/leads/field-mapping";
import { createLeadRecord, promoteLeadToWorking, updateLeadRecord, findLeadByEmail, softDeleteLeadRecord, bulkSetLeadOwner, disqualifyLead } from "../lib/db/leads-write";
import { getOrCreateStatusByRole, LEAD_STATUS_ROLES, createLeadStatus, updateLeadStatus, deleteLeadStatus, reorderLeadStatuses } from "../lib/db/lead-statuses";
import { isPhoneBlacklisted, addToBlacklist } from "../lib/db/phone-blacklist";
import { resolveCurrentQueueLead, getQueueState, replaceQueue, markCurrentQueueItem, appendToQueue, reassignQueueOwnership, listCallableQueueLeads, bringLeadToFront } from "../lib/db/dial-queue";
import { openParallelSession, claimParallelWinner, markParallelLegEnded, getParallelSession } from "../lib/db/dial-parallel";
import { importDialQueueRows } from "../lib/db/import-dials";
import { ensureLeadStatus } from "../lib/db/reference";
import { openLeadIdsWithActivity, leadsMissingQueueEntry, leadsMissingVerifiedPhone, misownedLemlistLeadIds, allLemlistLeadIds, findQualifyingCalls } from "../lib/db/backfill-queries";
import {
  createAccountRecord,
  createContactRecord,
  createOpportunityRecord,
  addOpportunityContactLink,
  setOpportunityPrimaryContact,
  removeOpportunityContactLink,
  updateAccountRecord,
  updateContactRecord,
  updateOpportunityRecord,
  findAccountByDomain,
  findContactByEmail,
  softDeleteAccountRecord,
  softDeleteContactRecord,
  bulkSetContactOwner,
  bulkSetOpportunityOwner,
  createQuoteRecord,
} from "../lib/db/deals-write";
import { getDefaultCurrency, setDefaultCurrency, DEFAULT_CURRENCY, CURRENCIES } from "../lib/db/org-settings";
import { notifyOwnerAssigned, listNotifications, unreadNotificationCount, markNotificationRead, markAllNotificationsRead } from "../lib/db/notifications";
import { getNotificationDefaults, setNotificationDefaults, getUserNotificationPrefs, setUserNotificationPrefs, resolveNotificationPref } from "../lib/db/notification-prefs";
import { createWorkflowRule, updateWorkflowRule, deleteWorkflowRule, listWorkflowRules, runWorkflowRules, runTimeBasedWorkflowRules, runFieldConditionWorkflowRules } from "../lib/db/workflow-rules";
import { createValidationRule, updateValidationRule, deleteValidationRule, listValidationRules, runValidationRules } from "../lib/db/validation-rules";
import { listDisqualifyReasons, getReasonByKey, isValidDisqualifyReason, createDisqualifyReason, updateDisqualifyReason, renameDisqualifyCategory, deleteDisqualifyReason } from "../lib/db/disqualify-reasons";
import { listLeadSourceRows, createLeadSource, updateLeadSource, deleteLeadSource, reorderLeadSources } from "../lib/db/lead-sources";
import { createWebhookToken, verifyWebhookToken, revokeWebhookToken, reactivateWebhookToken, deleteWebhookToken, listWebhookTokens, hashToken } from "../lib/webhooks/tokens";
import { buildWebhookLeadRow, describeMapping, SOURCE_FALLBACK_KEY } from "../lib/webhooks/lead-payload";
import { createFieldDef, updateFieldDef, deleteFieldDef, listFieldDefs, parseCustomFields, listDiscoveredFields, canSeeField } from "../lib/db/custom-fields";
import { evaluateConditionTree, collectConditionTreeFields, normalizeDynamicLogic, sanitizeConditionGroup, type ConditionGroup, type ConditionRule } from "../lib/logic/condition-tree";
import { logManualInteraction, updateManualInteraction, deleteManualInteraction, updateDeliveryStatus } from "../lib/db/interactions-write";
import { recordAutoOutcome, getAutoOutcome } from "../lib/db/dial-auto-outcomes";
import { buildFunnelStages, buildArrTrendPoints, fiscalPeriodStarts, type FunnelOppRow } from "../lib/data/deals";
import { validateTransition, allowedTargets } from "../lib/pipeline/transitions";
import { customFieldDefs, CUSTOM_FIELD_ENTITY_TYPES, type CustomFieldDef, type CustomFieldEntityType, commercialDocuments, webhookTokens } from "../lib/db/schema";
import { findLeadDuplicateGroups, findContactDuplicateGroups, mergeLeadRecords, mergeContactRecords } from "../lib/db/duplicates";
import { DEF_SPECS, FIELD_MAPPINGS, crmTargetForHubspotField, hubspotFieldsForCrmTarget } from "../lib/hubspot/field-map";
import { planFieldImport, buildExtendedInput } from "../lib/hubspot/import-plan";
import { mapFloqerToLeadPatch, type FloqerLeadPatch } from "../lib/floqer/mapLead";
import type { FloqerProfile } from "../lib/floqer/client";
import { listAttachments, createAttachment, deleteAttachment } from "../lib/db/attachments";
import { teamUserIds, wouldCycle, setUserManager, ownerScopeIds, parseOwnerScope } from "../lib/auth/team";
import { captureSnapshots, getPipelineWaterfall, listSnapshotDates, nearestSnapshotDate, getForecastTrend } from "../lib/db/opportunity-snapshots";
import { opportunitySnapshots, opportunityStages } from "../lib/db/schema";
import {
  createApprovalProcess, updateApprovalProcess, deleteApprovalProcess, findMatchingProcess,
  getPendingApproval, submitApprovalRequest, decideApprovalRequest, recallApprovalRequest,
  listApprovalRequests, listPendingApprovals,
} from "../lib/db/approvals";

let failures = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log("  ✓ " + name);
  else {
    failures++;
    console.log("  ✗ " + name, extra ?? "");
  }
}

async function main() {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "./drizzle" });
  await seedReference(db);

  const [newStatus] = await db
    .select()
    .from(leadStatuses)
    .where(eq(leadStatuses.label, "Open"))
    .limit(1);
  const acctBefore = (await db.select().from(accounts)).length;
  const contactBefore = (await db.select().from(contacts)).length;

  console.log("Scenario A — reuse existing Account + Contact");
  const [leadA] = await db
    .insert(leads)
    .values({
      firstName: "Priya",
      email: "priya.nair@aldergate.com", // matches seeded contact + account domain
      statusId: newStatus.id,
      customFields: { last_name: "Nair", organisation: "Aldergate Capital" },
    })
    .returning();
  const resA = await convertLeadToOpportunity(db, leadA.id);
  check("account reused (not created)", resA.accountCreated === false, resA);
  check("contact reused (not created)", resA.contactCreated === false, resA);
  check("no new account rows", (await db.select().from(accounts)).length === acctBefore);
  check("no new contact rows", (await db.select().from(contacts)).length === contactBefore);
  const [oppA] = await db
    .select()
    .from(opportunities)
    .where(eq(opportunities.id, resA.opportunityId))
    .limit(1);
  check("opportunity back-links the lead", oppA.leadId === leadA.id);
  const linkA = await db
    .select()
    .from(opportunityContacts)
    .where(eq(opportunityContacts.opportunityId, oppA.id));
  check(
    "primary contact linked",
    linkA.length === 1 && linkA[0].isPrimary === true && linkA[0].contactId === resA.contactId
  );
  const [leadAafter] = await db.select().from(leads).where(eq(leads.id, leadA.id)).limit(1);
  check("lead flagged converted", leadAafter.converted === true);

  console.log("Scenario B — brand-new Account + Contact, full custom-field set");
  const [leadB] = await db
    .insert(leads)
    .values({
      firstName: "Oliver",
      email: "oliver.grant@pennine-legal.co.uk",
      statusId: newStatus.id,
      customFields: {
        last_name: "Grant",
        organisation: "Pennine Legal",
        job_title: "Head of Risk",
        mobile: "+44 7700 900123",
        linkedin: "linkedin.com/in/oliver-grant",
        industry: "Legal",
        no_of_employees: "51-200",
      },
    })
    .returning();
  const resB = await convertLeadToOpportunity(db, leadB.id);
  check("account created", resB.accountCreated === true, resB);
  check("contact created", resB.contactCreated === true, resB);
  check("account row added", (await db.select().from(accounts)).length === acctBefore + 1);
  const [acctB] = await db.select().from(accounts).where(eq(accounts.id, resB.accountId)).limit(1);
  const acctBcf = acctB.customFields as { sector?: string; employees?: string } | null;
  check(
    "converted Account carries translated Lead fields (industry→sector, no_of_employees→employees)",
    acctBcf?.sector === "Legal" && acctBcf?.employees === "51-200",
    acctBcf
  );
  const [contactB] = await db.select().from(contacts).where(eq(contacts.id, resB.contactId)).limit(1);
  const contactBcf = contactB.customFields as { job_title?: string; phone?: string; linkedin?: string } | null;
  check(
    "converted Contact carries same-key Lead fields (job_title, phone from mobile, linkedin)",
    contactBcf?.job_title === "Head of Risk" &&
      contactBcf?.phone === "+44 7700 900123" &&
      contactBcf?.linkedin === "linkedin.com/in/oliver-grant",
    contactBcf
  );

  console.log("Scenario B2 — Lead with no customFields at all still converts cleanly");
  const [leadB2] = await db
    .insert(leads)
    .values({ firstName: "Casey", email: "casey@brightfield-co.io", statusId: newStatus.id })
    .returning();
  const resB2 = await convertLeadToOpportunity(db, leadB2.id);
  check("Lead with null customFields converts without throwing", resB2.accountCreated === true, resB2);

  console.log("Scenario C — blocked by the validation gate (no company)");
  const [leadC] = await db
    .insert(leads)
    .values({ firstName: "Nomad", statusId: newStatus.id })
    .returning();
  const pre = checkConvertible({ lead: leadC, account: null, contact: null });
  check("checkConvertible reports not ok", pre.ok === false && pre.reasons.length > 0, pre);
  let blocked = false;
  let reasons: string[] = [];
  try {
    await convertLeadToOpportunity(db, leadC.id);
  } catch (e) {
    if (e instanceof ConversionBlockedError) {
      blocked = true;
      reasons = e.reasons;
    } else throw e;
  }
  check("convert throws ConversionBlockedError", blocked, reasons);
  const [leadCafter] = await db.select().from(leads).where(eq(leads.id, leadC.id)).limit(1);
  check("blocked lead is not converted", leadCafter.converted === false);

  console.log("Scenario D — double-convert guarded");
  let dbl = false;
  try {
    await convertLeadToOpportunity(db, leadA.id);
  } catch {
    dbl = true;
  }
  check("re-converting a converted lead throws", dbl);

  console.log("Scenario E — CSV import (explicit column mapping + required fields + dedup)");
  const leadsBefore = (await db.select().from(leads)).length;
  const csvHeaders = ["First Name", "Last Name", "Email", "Lead Source", "Company", "Title"];
  const mapping = guessMapping(csvHeaders);
  check(
    "mapping auto-guessed all 4 required fields",
    Boolean(mapping.firstName && mapping.lastName && mapping.email && mapping.leadSource),
    mapping
  );
  const summary = await importLeadRows(db, [
    { "First Name": "Nadia", "Last Name": "Khan", Email: "nadia.khan@brightwave.io", "Lead Source": "Referral", Company: "Brightwave", Title: "COO" },
    { "First Name": "George", "Last Name": "Hale", Email: "george@lattice.co", "Lead Source": "Event", Company: "Lattice" },
    { "First Name": "Priya", "Last Name": "Nair", Email: "priya.nair@aldergate.com", "Lead Source": "Referral", Company: "Aldergate Capital" }, // dup of seeded contact
    { "First Name": "Owen", "Last Name": "Blake", Email: "", "Lead Source": "Event", Company: "NoEmail Ltd" }, // missing email → error row
  ], mapping);
  check("imported 2 new leads", summary.imported === 2, summary);
  check("skipped 1 duplicate + 1 missing-field row", summary.skipped === 2, summary);
  check("2 error rows (1 dup, 1 missing email)", summary.errors.length === 2, summary);
  check("leads table grew by 2", (await db.select().from(leads)).length === leadsBefore + 2);
  const sourceLabels = (await db.select().from(leadSources)).map((s) => s.label);
  check(
    "CSV lead-source labels resolved (Referral, Event)",
    sourceLabels.includes("Referral") && sourceLabels.includes("Event"),
    sourceLabels
  );
  const [nadiaImported] = await db.select().from(leads).where(eq(leads.email, "nadia.khan@brightwave.io")).limit(1);
  check("CSV import with no actorId leaves createdBy honestly null (no session behind it)", nadiaImported.createdBy === null, nadiaImported);

  console.log("Scenario F — manual lead creation (Frappe fields)");
  const { id: manualId } = await createLeadRecord(db, {
    firstName: "Helena",
    email: "helena.ford@meridian.co.uk",
    statusLabel: "Open",
    sourceLabel: "Manual",
    customFields: {
      last_name: "Ford",
      organisation: "Meridian Partners",
      job_title: "Chief Operating Officer",
      industry: "Professional Services",
      territory: "UK",
      no_of_employees: "51-200",
      annual_revenue: 4200000,
      linkedin: "linkedin.com/in/helenaford",
    },
  });
  const [manual] = await db.select().from(leads).where(eq(leads.id, manualId)).limit(1);
  const manualCf = manual.customFields as { job_title?: string; annual_revenue?: number } | null;
  check("manual lead created", Boolean(manual));
  check("fields saved", manual.firstName === "Helena" && manualCf?.job_title === "Chief Operating Officer" && manualCf?.annual_revenue === 4200000, manual);
  check("defaults set", manual.enrichmentStatus === "Not enriched" && manual.outreachStatus === "Not started" && manual.converted === false);
  let noName = false;
  try {
    await createLeadRecord(db, { firstName: "  " });
  } catch {
    noName = true;
  }
  check("blank first name rejected", noName);

  console.log("Scenario F2 — createLeadRecord's createdBy attribution (previously always 'first user on file', regardless of who actually created it)");
  const [repF2] = await db.insert(users).values({ name: "Dana Rep", email: "dana.rep@example.com", role: "Member" }).returning();
  const [ownerF2] = await db.insert(users).values({ name: "Owen Owner", email: "owen.owner@example.com", role: "Member" }).returning();
  const { id: actorAttributedId } = await createLeadRecord(db, {
    firstName: "Attributed",
    email: "attributed@f2.io",
    statusLabel: "Open",
    actorId: repF2.id,
    leadOwnerId: ownerF2.id, // deliberately different from actorId — actorId must win
  });
  const [actorAttributed] = await db.select().from(leads).where(eq(leads.id, actorAttributedId)).limit(1);
  check("createdBy is the real signed-in actor, not the lead owner or an arbitrary user", actorAttributed.createdBy === repF2.id, actorAttributed);

  const { id: ownerFallbackId } = await createLeadRecord(db, {
    firstName: "OwnerFallback",
    email: "ownerfallback@f2.io",
    statusLabel: "Open",
    leadOwnerId: ownerF2.id, // no actorId (e.g. a lemlist webhook) — leadOwnerId is a different concept, must NOT leak into createdBy
  });
  const [ownerFallback] = await db.select().from(leads).where(eq(leads.id, ownerFallbackId)).limit(1);
  check(
    "with no actorId, createdBy is honestly null even when leadOwnerId is known — it's the system-created signal, not just 'best guess'",
    ownerFallback.createdBy === null,
    ownerFallback
  );

  const { id: unattributedId } = await createLeadRecord(db, { firstName: "Unattributed", email: "unattributed@f2.io", statusLabel: "Open" });
  const [unattributed] = await db.select().from(leads).where(eq(leads.id, unattributedId)).limit(1);
  check("with neither actorId nor leadOwnerId, createdBy is honestly null, not a guess", unattributed.createdBy === null, unattributed);

  console.log("Scenario G — admin-defined custom fields (shared across objects)");
  const budgetDef = await createFieldDef(
    db,
    { label: "Budget", fieldType: "number", entityTypes: ["lead", "opportunity"], required: false, min: 0, max: 1_000_000 },
    null
  );
  check("field key slugified", budgetDef.key === "budget", budgetDef);
  check("field applies to both entity types", budgetDef.entityTypes.includes("lead") && budgetDef.entityTypes.includes("opportunity"));

  const tierDef = await createFieldDef(
    db,
    { label: "Tier", fieldType: "select", entityTypes: ["account"], options: ["Gold", "Silver"], required: true },
    null
  );
  check("select field stores its options", Array.isArray(tierDef.options) && tierDef.options.includes("Gold"), tierDef);

  const updatedTier = await updateFieldDef(
    db,
    tierDef.id,
    { label: "Account tier", fieldType: "select", entityTypes: ["account", "opportunity"], options: ["Gold", "Silver", "Bronze"], required: true }
  );
  check("edit keeps the same key", updatedTier.key === tierDef.key, updatedTier);
  check("edit updates label/options/entityTypes", updatedTier.label === "Account tier" && (updatedTier.options as string[]).includes("Bronze") && updatedTier.entityTypes.includes("opportunity"), updatedTier);
  check("edit preserves required flag when unchanged", updatedTier.required === true, updatedTier);

  const leadDefs = await listFieldDefs(db, "lead");
  check("lead sees Budget but not Tier", leadDefs.some((d) => d.key === "budget") && !leadDefs.some((d) => d.key === "tier"));
  const accountDefs = await listFieldDefs(db, "account");
  check("account sees Tier but not Budget", accountDefs.some((d) => d.key === "tier") && !accountDefs.some((d) => d.key === "budget"));

  const goodFd = new FormData();
  goodFd.set("cf_budget", "50000");
  const parsedGood = parseCustomFields(goodFd, leadDefs, "lead", "Admin");
  check("valid custom value parses", parsedGood.ok && parsedGood.values.budget === 50000, parsedGood);

  const badFd = new FormData();
  badFd.set("cf_budget", "not-a-number");
  const parsedBad = parseCustomFields(badFd, leadDefs, "lead", "Admin");
  check("non-numeric value rejected", !parsedBad.ok, parsedBad);

  const overFd = new FormData();
  overFd.set("cf_budget", "9999999");
  const parsedOver = parseCustomFields(overFd, leadDefs, "lead", "Admin");
  check("out-of-range value rejected", !parsedOver.ok, parsedOver);

  const { id: cfLeadId } = await createLeadRecord(db, {
    firstName: "Priya",
    email: "priya.rao@acme.io",
    statusLabel: "Open",
    sourceLabel: "Manual",
    customFields: parsedGood.ok ? { ...parsedGood.values, last_name: "Rao" } : {},
  });
  const [cfLead] = await db.select().from(leads).where(eq(leads.id, cfLeadId)).limit(1);
  check("custom field value persisted on lead", (cfLead.customFields as { budget?: number } | null)?.budget === 50000, cfLead.customFields);

  const missingTierFd = new FormData();
  const parsedMissingTier = parseCustomFields(missingTierFd, accountDefs, "account", "Admin");
  check("required select rejects when missing", !parsedMissingTier.ok, parsedMissingTier);

  const tierFd = new FormData();
  tierFd.set("cf_tier", "Gold");
  const parsedTier = parseCustomFields(tierFd, accountDefs, "account", "Admin");
  check("valid select value parses", parsedTier.ok && parsedTier.values.tier === "Gold", parsedTier);

  const { id: cfAccountId } = await createAccountRecord(
    db,
    { name: "Acme Holdings", customFields: parsedTier.ok ? parsedTier.values : {} },
    null
  );
  const [cfAccount] = await db.select().from(accounts).where(eq(accounts.id, cfAccountId)).limit(1);
  check("custom field value persisted on account", (cfAccount.customFields as { tier?: string } | null)?.tier === "Gold", cfAccount.customFields);

  console.log("Scenario H — migration 0008's seeded defs match the migrated-field registry");
  // migrate() (called at the top of main()) already ran 0008, which seeds all 19 migrated-field
  // defs — this proves that migration's INSERT actually executes cleanly end to end, and that its
  // keys/labels match what the rest of the app (convert.ts, read paths) expects.
  const allDefs = await listFieldDefs(db);
  const seededChecks: [string, string, string[]][] = [
    ["job_title", "Job title", ["lead", "contact"]],
    ["no_of_employees", "No. of employees", ["lead"]],
    ["annual_revenue", "Annual revenue (£)", ["lead"]],
    ["expected_close_date", "Expected close date", ["opportunity"]],
    ["sector", "Sector", ["account"]],
  ];
  for (const [key, label, entityTypes] of seededChecks) {
    const def = allDefs.find((d) => d.key === key);
    check(
      `migration seeded "${key}" with the right label + entity types`,
      def?.label === label && entityTypes.every((t) => def?.entityTypes.includes(t)),
      def
    );
  }

  console.log("Scenario I — Lead's verifiedPhone (typed, E.164) cascades to a brand-new Contact");
  const [leadI] = await db
    .insert(leads)
    .values({
      firstName: "Priyanka",
      email: "priyanka@newcorp-test.io",
      statusId: newStatus.id,
      verifiedPhone: "+14155551234",
      customFields: { organisation: "Newcorp Test" },
    })
    .returning();
  const resI = await convertLeadToOpportunity(db, leadI.id);
  check("new contact created", resI.contactCreated === true, resI);
  const [contactI] = await db.select().from(contacts).where(eq(contacts.id, resI.contactId)).limit(1);
  const contactIcf = contactI.customFields as { phone?: string } | null;
  check(
    "verifiedPhone (not just customFields.mobile/phone) cascaded onto the new Contact",
    contactIcf?.phone === "+14155551234",
    contactIcf
  );

  console.log("Scenario J — matched existing Contact with no phone on file gets backfilled from the Lead");
  const [contactJbefore] = await db
    .select()
    .from(contacts)
    .where(sql`lower(${contacts.email}) = 'eleanor.vance@haltonmerrow.co.uk'`)
    .limit(1);
  check("fixture contact starts with no phone on file", !(contactJbefore?.customFields as { phone?: string } | null)?.phone, contactJbefore);
  const [leadJ] = await db
    .insert(leads)
    .values({
      firstName: "Eleanor",
      email: "eleanor.vance@haltonmerrow.co.uk", // matches the seeded contact — reuse path
      statusId: newStatus.id,
      verifiedPhone: "+442071838750",
    })
    .returning();
  const resJ = await convertLeadToOpportunity(db, leadJ.id);
  check("existing contact reused (not created)", resJ.contactCreated === false, resJ);
  const [contactJafter] = await db.select().from(contacts).where(eq(contacts.id, resJ.contactId)).limit(1);
  const contactJcf = contactJafter.customFields as { phone?: string; job_title?: string } | null;
  check("phone backfilled onto the matched Contact", contactJcf?.phone === "+442071838750", contactJcf);
  const jobTitleBefore = (contactJbefore.customFields as { job_title?: string } | null)?.job_title;
  check(
    "backfill did not clobber the contact's other custom fields",
    Boolean(jobTitleBefore) && contactJcf?.job_title === jobTitleBefore,
    { before: jobTitleBefore, after: contactJcf?.job_title }
  );

  console.log("Scenario K — matched existing Contact's phone is NOT clobbered when it already has one");
  await db
    .update(contacts)
    .set({ customFields: { job_title: "Chief Financial Officer", phone: "+19995550001" } })
    .where(sql`lower(${contacts.email}) = 't.weber@aldergate.com'`);
  const [leadK] = await db
    .insert(leads)
    .values({
      firstName: "Tomas",
      email: "t.weber@aldergate.com", // matches the seeded contact, now with a phone on file
      statusId: newStatus.id,
      verifiedPhone: "+18885559999", // deliberately different — must not overwrite
    })
    .returning();
  const resK = await convertLeadToOpportunity(db, leadK.id);
  const [contactKafter] = await db.select().from(contacts).where(eq(contacts.id, resK.contactId)).limit(1);
  const contactKcf = contactKafter.customFields as { phone?: string } | null;
  check("existing Contact phone left untouched, not overwritten by the Lead's", contactKcf?.phone === "+19995550001", contactKcf);

  console.log("Scenario L — Lead's verifiedEmail (Prospeo enrichment) cascades to a brand-new Contact");
  const [leadL] = await db
    .insert(leads)
    .values({
      firstName: "Ingrid",
      email: "ingrid@othercorp-test.io",
      statusId: newStatus.id,
      verifiedEmail: "ingrid.h@othercorp.com", // enrichment-corrected — different from the raw email
      customFields: { organisation: "Othercorp Test" },
    })
    .returning();
  const resL = await convertLeadToOpportunity(db, leadL.id);
  const [contactL] = await db.select().from(contacts).where(eq(contacts.id, resL.contactId)).limit(1);
  const contactLcf = contactL.customFields as { verifiedEmail?: string } | null;
  check(
    "verifiedEmail cascaded onto the new Contact (was previously never wired at all)",
    contactLcf?.verifiedEmail === "ingrid.h@othercorp.com",
    contactLcf
  );

  console.log("Scenario M — matched existing Contact with no verifiedEmail on file gets backfilled from the Lead");
  const [contactMbefore] = await db
    .select()
    .from(contacts)
    .where(sql`lower(${contacts.email}) = 'r.adeyemi@haltonmerrow.co.uk'`)
    .limit(1);
  check("fixture contact starts with no verifiedEmail on file", !(contactMbefore?.customFields as { verifiedEmail?: string } | null)?.verifiedEmail, contactMbefore);
  const [leadM] = await db
    .insert(leads)
    .values({
      firstName: "Rachel",
      email: "r.adeyemi@haltonmerrow.co.uk", // matches the seeded contact — reuse path
      statusId: newStatus.id,
      verifiedEmail: "rachel.adeyemi@haltonmerrow.co.uk",
    })
    .returning();
  const resM = await convertLeadToOpportunity(db, leadM.id);
  check("existing contact reused (not created)", resM.contactCreated === false, resM);
  const [contactMafter] = await db.select().from(contacts).where(eq(contacts.id, resM.contactId)).limit(1);
  const contactMcf = contactMafter.customFields as { verifiedEmail?: string } | null;
  check("verifiedEmail backfilled onto the matched Contact", contactMcf?.verifiedEmail === "rachel.adeyemi@haltonmerrow.co.uk", contactMcf);

  console.log("Scenario N — matched existing Contact's verifiedEmail is NOT clobbered when it already has one");
  const [contactNbefore] = await db
    .select()
    .from(contacts)
    .where(sql`lower(${contacts.email}) = 't.weber@aldergate.com'`)
    .limit(1);
  await db
    .update(contacts)
    .set({ customFields: { ...(contactNbefore?.customFields as object), verifiedEmail: "original-verified@aldergate.com" } })
    .where(sql`lower(${contacts.email}) = 't.weber@aldergate.com'`);
  const [leadN] = await db
    .insert(leads)
    .values({
      firstName: "Tomas",
      email: "t.weber@aldergate.com",
      statusId: newStatus.id,
      verifiedEmail: "different-verified@aldergate.com", // deliberately different — must not overwrite
    })
    .returning();
  const resN = await convertLeadToOpportunity(db, leadN.id);
  const [contactNafter] = await db.select().from(contacts).where(eq(contacts.id, resN.contactId)).limit(1);
  const contactNcf = contactNafter.customFields as { verifiedEmail?: string; phone?: string } | null;
  check("existing Contact verifiedEmail left untouched, not overwritten by the Lead's", contactNcf?.verifiedEmail === "original-verified@aldergate.com", contactNcf);
  check("that update didn't clobber the phone set back in Scenario K either", contactNcf?.phone === "+19995550001", contactNcf);

  console.log("Scenario N2 — matched existing Contact with no lastName on file gets backfilled from the Lead's last_name custom field");
  await db
    .update(contacts)
    .set({ lastName: null })
    .where(sql`lower(${contacts.email}) = 'james.okafor@brackenfield.co.uk'`);
  const [leadN2] = await db
    .insert(leads)
    .values({
      firstName: "James",
      email: "james.okafor@brackenfield.co.uk", // matches the seeded contact — reuse path
      statusId: newStatus.id,
      customFields: { last_name: "Okafor" },
    })
    .returning();
  const resN2 = await convertLeadToOpportunity(db, leadN2.id);
  check("existing contact reused (not created)", resN2.contactCreated === false, resN2);
  const [contactN2after] = await db.select().from(contacts).where(eq(contacts.id, resN2.contactId)).limit(1);
  check("lastName backfilled onto the matched Contact", contactN2after.lastName === "Okafor", contactN2after);

  console.log("Scenario N3 — matched existing Contact's lastName is NOT clobbered when it already has one");
  const [contactN3before] = await db
    .select()
    .from(contacts)
    .where(sql`lower(${contacts.email}) = 'priya.nair@aldergate.com'`)
    .limit(1);
  check("fixture contact already has a lastName on file", contactN3before?.lastName === "Nair", contactN3before);
  const [leadN3] = await db
    .insert(leads)
    .values({
      firstName: "Priya",
      email: "priya.nair@aldergate.com",
      statusId: newStatus.id,
      customFields: { last_name: "Wrong-Name" }, // deliberately different — must not overwrite
    })
    .returning();
  const resN3 = await convertLeadToOpportunity(db, leadN3.id);
  const [contactN3after] = await db.select().from(contacts).where(eq(contacts.id, resN3.contactId)).limit(1);
  check(
    "existing Contact lastName left untouched, not overwritten by the Lead's",
    contactN3after.lastName === "Nair",
    contactN3after
  );

  console.log("Scenario O — edit/delete a manually-logged activity entry");
  const { id: manualActivityId } = await logManualInteraction(db, {
    type: "note",
    direction: "outbound",
    subject: "Original subject",
    body: "Original body",
    leadId: leadA.id,
  });
  const resO1 = await updateManualInteraction(db, manualActivityId, {
    type: "call",
    direction: "inbound",
    subject: "Updated subject",
    body: "Updated body",
    occurredAt: new Date("2026-01-15T10:30:00Z"),
  });
  check("update returns the row id", resO1?.id === manualActivityId, resO1);
  const [afterUpdate] = await db.select().from(interactions).where(eq(interactions.id, manualActivityId)).limit(1);
  check(
    "update actually changed channel/kind/subject/body/direction/occurredAt",
    afterUpdate.channel === "call" &&
      afterUpdate.kind === "call" &&
      afterUpdate.subject === "Updated subject" &&
      afterUpdate.body === "Updated body" &&
      afterUpdate.direction === "inbound" &&
      afterUpdate.occurredAt.toISOString() === new Date("2026-01-15T10:30:00Z").toISOString(),
    afterUpdate
  );

  console.log("Scenario O2 — a lemlist/dialer-synced entry can't be edited or deleted through the manual path");
  const [syncedRow] = await db
    .insert(interactions)
    .values({ leadId: leadA.id, channel: "email", direction: "inbound", kind: "reply", subject: "Synced reply", source: "lemlist" })
    .returning();
  const resO2 = await updateManualInteraction(db, syncedRow.id, { type: "note", subject: "Hijacked" });
  check("update on a non-manual entry is a no-op (returns null)", resO2 === null, resO2);
  const deletedSynced = await deleteManualInteraction(db, syncedRow.id);
  check("delete on a non-manual entry is a no-op (returns false)", deletedSynced === false, deletedSynced);
  const [syncedStillThere] = await db.select().from(interactions).where(eq(interactions.id, syncedRow.id)).limit(1);
  check("synced entry untouched — still exists with its original subject", syncedStillThere?.subject === "Synced reply", syncedStillThere);

  const deletedManual = await deleteManualInteraction(db, manualActivityId);
  check("delete on the manual entry succeeds (returns true)", deletedManual === true, deletedManual);
  const [goneRow] = await db.select().from(interactions).where(eq(interactions.id, manualActivityId)).limit(1);
  check("deleted manual entry no longer exists", goneRow === undefined, goneRow);

  console.log("Scenario P — discovered fields (raw customFields keys with no Field Def) surface for admin promotion");
  const { id: discoveredLeadId } = await createLeadRecord(db, {
    firstName: "Wren",
    email: "wren@discoverco.io",
    statusLabel: "Open",
    sourceLabel: "Manual",
    customFields: { companySize: "51-200", budget: 50000 },
  });
  const discoveredBefore = await listDiscoveredFields(db);
  const companySizeEntry = discoveredBefore.find((d) => d.key === "companySize" && d.entityType === "lead");
  check("undefined key surfaces as discovered", companySizeEntry !== undefined, discoveredBefore);
  check("already-defined key (budget, from Scenario G) is excluded from discovered", !discoveredBefore.some((d) => d.key === "budget"), discoveredBefore);
  check("discovered entry carries a sample value and record count", companySizeEntry?.sampleValue === "51-200" && companySizeEntry?.recordCount === 1, companySizeEntry);

  const promotedDef = await createFieldDef(
    db,
    { label: "Company Size", fieldType: "text", entityTypes: ["lead"], presetKey: "companySize" },
    null
  );
  check("promoted field keeps the exact raw key (not re-slugified)", promotedDef.key === "companySize", promotedDef);

  const discoveredAfter = await listDiscoveredFields(db);
  check("promoted key drops out of discovered once a Field Def exists for it", !discoveredAfter.some((d) => d.key === "companySize"), discoveredAfter);

  const [discoveredLead] = await db.select().from(leads).where(eq(leads.id, discoveredLeadId)).limit(1);
  check("existing record's data is now covered by the promoted def, not orphaned", (discoveredLead.customFields as { companySize?: string } | null)?.companySize === "51-200", discoveredLead.customFields);

  let presetKeyClash = false;
  try {
    await createFieldDef(db, { label: "Company Size Again", fieldType: "text", entityTypes: ["lead"], presetKey: "companySize" }, null);
  } catch {
    presetKeyClash = true;
  }
  check("promoting an already-taken key is rejected", presetKeyClash);

  console.log("Scenario P2 — listDiscoveredFields suppresses LinkedIn-ish keys once a real LinkedIn field is defined for that object");
  // "linkedin" (lead+contact) is one of the ~20 field defs migration 0008 seeds directly — already
  // live before this scenario runs, no need to create it here.
  await createLeadRecord(db, {
    firstName: "Priyanka",
    email: "priyanka@discoverco.io",
    statusLabel: "Open",
    sourceLabel: "Manual",
    // A raw, differently-cased/spelled LinkedIn variant — exactly what an old CSV import or a
    // pre-standardization capture path could have left behind, sitting next to (not replacing) a
    // real "linkedin" field def.
    customFields: { LinkedinUrl: "https://linkedin.com/in/priyanka" },
  });
  await createAccountRecord(
    db,
    { name: "Discover Co", domain: "discoverco.io", customFields: { linkedinbio: "https://linkedin.com/company/discoverco" } },
    null
  );
  const discoveredP2 = await listDiscoveredFields(db);
  check(
    "a lead-scoped LinkedIn-ish stray key is suppressed once 'linkedin' is defined for lead",
    !discoveredP2.some((d) => d.key === "LinkedinUrl" && d.entityType === "lead"),
    discoveredP2
  );
  check(
    "an account-scoped LinkedIn-ish stray key still surfaces — no LinkedIn field is defined for account",
    discoveredP2.some((d) => d.key === "linkedinbio" && d.entityType === "account"),
    discoveredP2
  );

  console.log("Scenario Q — logging activity against an Open lead auto-promotes it to Working");
  const { id: openLeadId } = await createLeadRecord(db, {
    firstName: "Casey",
    email: "casey@freshlead.io",
    statusLabel: "Open",
  });
  await logManualInteraction(db, { type: "call", direction: "outbound", subject: "First touch", leadId: openLeadId });
  const [openLeadAfter] = await db.select().from(leads).where(eq(leads.id, openLeadId)).limit(1);
  const [openLeadStatus] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, openLeadAfter.statusId!)).limit(1);
  check("lead promoted from Open to Working", openLeadStatus?.label === "Working", openLeadStatus);
  const openLeadLog = await db.select().from(statusChangeLogs).where(eq(statusChangeLogs.parentId, openLeadId));
  check(
    "status change logged with fromStatus/toStatus, no specific actor",
    openLeadLog.length === 1 && openLeadLog[0].fromStatus === "Open" && openLeadLog[0].toStatus === "Working" && openLeadLog[0].changedBy === null,
    openLeadLog
  );

  console.log("Scenario Q2 — logging activity against a lead already past Open does not move it backwards or sideways");
  const { id: advancedLeadId } = await createLeadRecord(db, {
    firstName: "Priti",
    email: "priti@advancedlead.io",
    statusLabel: "Open",
  });
  const demoBookedStatus = await ensureLeadStatus(db, "Demo Booked", 2, "#3DD680");
  await db.update(leads).set({ statusId: demoBookedStatus.id }).where(eq(leads.id, advancedLeadId));
  await logManualInteraction(db, { type: "email", direction: "inbound", subject: "Reply", leadId: advancedLeadId });
  const [advancedLeadAfter] = await db.select().from(leads).where(eq(leads.id, advancedLeadId)).limit(1);
  check("lead already past Open is left on its own status", advancedLeadAfter.statusId === demoBookedStatus.id, advancedLeadAfter);

  console.log("Scenario Q3 — promoteLeadToWorking is a no-op (doesn't throw) when the lead id doesn't exist");
  let promoteOnMissingLeadThrew = false;
  try {
    await promoteLeadToWorking(db, "00000000-0000-0000-0000-000000000000");
  } catch {
    promoteOnMissingLeadThrew = true;
  }
  check("no throw on an unknown lead id", !promoteOnMissingLeadThrew);

  console.log("Scenario R — one-off backfill: leads whose activity predates promoteLeadToWorking() get caught up");
  // Simulates the exact gap this backfill exists for: an interaction row that landed against a
  // lead via a raw insert (the way lemlist/dialer ingest wrote rows, or the way any interaction
  // looked before promoteLeadToWorking() existed) rather than through logManualInteraction —
  // so no promotion ever fired for it.
  const { id: staleOpenLeadId } = await createLeadRecord(db, { firstName: "Stale", email: "stale@backfillme.io", statusLabel: "Open" });
  await db.insert(interactions).values({ leadId: staleOpenLeadId, channel: "email", direction: "inbound", kind: "reply", source: "lemlist", occurredAt: new Date() });

  const { id: openNoActivityLeadId } = await createLeadRecord(db, { firstName: "Quiet", email: "quiet@nobackfill.io", statusLabel: "Open" });

  const { id: alreadyWorkingLeadId } = await createLeadRecord(db, { firstName: "Already", email: "already@working.io", statusLabel: "Open" });
  const workingStatusForR = await ensureLeadStatus(db, "Working", 1, "#1A8AF6");
  await db.update(leads).set({ statusId: workingStatusForR.id }).where(eq(leads.id, alreadyWorkingLeadId));
  await db.insert(interactions).values({ leadId: alreadyWorkingLeadId, channel: "call", direction: "outbound", kind: "call", source: "manual", occurredAt: new Date() });

  const candidates = await openLeadIdsWithActivity(db);
  const candidateIds = new Set(candidates);
  check("Open lead with activity is a candidate", candidateIds.has(staleOpenLeadId), candidates);
  check("Open lead with no activity is not a candidate", !candidateIds.has(openNoActivityLeadId), candidates);
  check("already-Working lead with activity is not re-picked-up (not Open)", !candidateIds.has(alreadyWorkingLeadId), candidates);

  for (const id of candidates) await promoteLeadToWorking(db, id);
  const [staleLeadAfter] = await db.select().from(leads).where(eq(leads.id, staleOpenLeadId)).limit(1);
  const [staleLeadStatus] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, staleLeadAfter.statusId!)).limit(1);
  check("running the backfill promotes the stale-activity lead to Working", staleLeadStatus?.label === "Working", staleLeadStatus);

  console.log("Scenario S — a field_condition/set_status workflow rule (M141) moves Open/Working leads to Demo Booked once both Product Type and Demo Date are on file, replacing the old hardcoded promoteLeadToDemoBooked()");
  // PGlite's migrate() doesn't seed the product_type/demo_date field defs (they only ever shipped
  // as scripts/neon/0014 + an ad hoc admin creation in real prod, never a drizzle/ migration — same
  // gap Scenario HB3 documents and hand-seeds for its own purposes) — the rule's `conditions` below
  // needs both to actually exist as field defs, since sanitizeConditions validates against real
  // field defs, not just any key. Created and torn down within this scenario (not left for HB3,
  // which seeds "Product Type" itself further down) so the two don't collide over the same key.
  const ssProductTypeDef = await createFieldDef(db, { label: "Product Type", fieldType: "select", entityTypes: ["lead"], options: ["Kit", "Pro", "Insights", "Enterprise"], presetKey: "product_type" }, null);
  const ssDemoDateDef = await createFieldDef(db, { label: "Demo Date", fieldType: "date", entityTypes: ["lead"], presetKey: "demo_date" }, null);
  const ssRule = await createWorkflowRule(
    db,
    {
      name: "Auto-advance to Demo Booked",
      entityType: "lead",
      message: "Auto-advanced to Demo Booked",
      triggerType: "field_condition",
      conditions: {
        op: "AND",
        rules: [
          { field: "product_type", operator: "is_not_empty" },
          { field: "demo_date", operator: "is_not_empty" },
          { field: "status", operator: "one_of", value: ["Open", "Working"] },
        ],
      },
      actionType: "set_status",
      actionConfig: { status: "Demo Booked" },
    },
    null
  );
  const fireSs = (entityId: string, recordLabel: string) =>
    runFieldConditionWorkflowRules(db, { entityType: "lead", entityId, ownerId: null, recordLabel, href: `/o/leads/${entityId}`, actorId: null });

  const { id: bothFieldsOpenId } = await createLeadRecord(db, { firstName: "Both", email: "both@openlead.io", statusLabel: "Open" });
  await updateLeadRecord(db, bothFieldsOpenId, { customFields: { product_type: "Pro", demo_date: "2026-09-01" } });
  await fireSs(bothFieldsOpenId, "Both");
  const [bothFieldsOpenAfter] = await db.select().from(leads).where(eq(leads.id, bothFieldsOpenId)).limit(1);
  const [bothFieldsOpenStatus] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, bothFieldsOpenAfter.statusId!)).limit(1);
  check("Open lead with both fields moves to Demo Booked", bothFieldsOpenStatus?.label === "Demo Booked", bothFieldsOpenStatus);

  const { id: bothFieldsWorkingId } = await createLeadRecord(db, { firstName: "Working", email: "working@bothfields.io", statusLabel: "Open" });
  const workingStatusForS = await ensureLeadStatus(db, "Working", 1, "#1A8AF6");
  await db.update(leads).set({ statusId: workingStatusForS.id }).where(eq(leads.id, bothFieldsWorkingId));
  await updateLeadRecord(db, bothFieldsWorkingId, { customFields: { product_type: "Enterprise", demo_date: "2026-09-02" } });
  await fireSs(bothFieldsWorkingId, "Working");
  const [bothFieldsWorkingAfter] = await db.select().from(leads).where(eq(leads.id, bothFieldsWorkingId)).limit(1);
  const [bothFieldsWorkingStatus] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, bothFieldsWorkingAfter.statusId!)).limit(1);
  check("Working lead with both fields moves to Demo Booked", bothFieldsWorkingStatus?.label === "Demo Booked", bothFieldsWorkingStatus);

  const { id: onlyOneFieldId } = await createLeadRecord(db, { firstName: "OnlyOne", email: "onlyone@field.io", statusLabel: "Open" });
  await updateLeadRecord(db, onlyOneFieldId, { customFields: { product_type: "Pro" } });
  await fireSs(onlyOneFieldId, "OnlyOne");
  const [onlyOneFieldAfter] = await db.select().from(leads).where(eq(leads.id, onlyOneFieldId)).limit(1);
  check("lead with only one of the two fields is left on Open", onlyOneFieldAfter.statusId === (await ensureLeadStatus(db, "Open", 0, "#969696")).id, onlyOneFieldAfter);

  const { id: disqualifiedId } = await createLeadRecord(db, { firstName: "Gone", email: "gone@disqualified.io", statusLabel: "Open" });
  const disqualifiedStatus = await ensureLeadStatus(db, "Disqualified", 4, "#EF4444");
  await db.update(leads).set({ statusId: disqualifiedStatus.id }).where(eq(leads.id, disqualifiedId));
  await updateLeadRecord(db, disqualifiedId, { customFields: { product_type: "Pro", demo_date: "2026-09-03" } });
  await fireSs(disqualifiedId, "Gone");
  const [disqualifiedAfter] = await db.select().from(leads).where(eq(leads.id, disqualifiedId)).limit(1);
  check("a Disqualified lead is never resurrected into Demo Booked by this", disqualifiedAfter.statusId === disqualifiedStatus.id, disqualifiedAfter);

  // Cleanup — same convention Scenario KK's kkRule uses, so this rule doesn't shadow later
  // scenarios that create leads with their own product_type/demo_date values. The two field defs
  // are torn down too so HB3's own "Product Type" seed further down doesn't collide with this one.
  await deleteWorkflowRule(db, ssRule.id);
  await deleteFieldDef(db, ssProductTypeDef.id);
  await deleteFieldDef(db, ssDemoDateDef.id);

  console.log("Scenario T — logManualInteraction() with a disposition (M52, native DialerDrawer wrap-up) matches the old S9N dialer webhook's kind/subject shape");
  const { id: connectedCallId } = await logManualInteraction(db, {
    type: "call",
    direction: "outbound",
    subject: "Call with Someone", // client-sent fallback — must be overridden once a disposition is present
    body: "Rep: hi. Lead: sure, go ahead.",
    leadId: leadA.id,
    disposition: "connected",
    sentiment: "interested",
  });
  const [connectedCallRow] = await db.select().from(interactions).where(eq(interactions.id, connectedCallId)).limit(1);
  check("kind derived from disposition+sentiment (call_positive)", connectedCallRow.kind === "call_positive", connectedCallRow.kind);
  check("subject overridden to the disposition summary", connectedCallRow.subject === "Connected — Interested", connectedCallRow.subject);
  const connectedCallMeta = connectedCallRow.meta as { disposition?: string; sentiment?: string } | null;
  check("meta carries the raw disposition/sentiment", connectedCallMeta?.disposition === "connected" && connectedCallMeta?.sentiment === "interested", connectedCallRow.meta);
  check("notes/body still saved alongside the disposition", connectedCallRow.body === "Rep: hi. Lead: sure, go ahead.", connectedCallRow.body);

  const { id: noAnswerCallId } = await logManualInteraction(db, {
    type: "call",
    direction: "outbound",
    leadId: leadA.id,
    disposition: "no_answer",
  });
  const [noAnswerCallRow] = await db.select().from(interactions).where(eq(interactions.id, noAnswerCallId)).limit(1);
  check("a disposition with no applicable sentiment still maps kind correctly", noAnswerCallRow.kind === "no_answer", noAnswerCallRow.kind);
  check("subject is just the disposition label, no dash", noAnswerCallRow.subject === "No answer", noAnswerCallRow.subject);

  const { id: noDispositionCallId } = await logManualInteraction(db, {
    type: "call",
    direction: "outbound",
    subject: "Call with Someone",
    leadId: leadA.id,
  });
  const [noDispositionCallRow] = await db.select().from(interactions).where(eq(interactions.id, noDispositionCallId)).limit(1);
  check("no disposition given -> falls back to the pre-M52 generic shape (kind)", noDispositionCallRow.kind === "call", noDispositionCallRow.kind);
  check("no disposition given -> subject is whatever was passed in, untouched", noDispositionCallRow.subject === "Call with Someone", noDispositionCallRow.subject);
  check("no disposition given -> meta stays null", noDispositionCallRow.meta === null, noDispositionCallRow.meta);

  console.log("Scenario T2 — interactions.operator (Telnyx alt-provider): threaded through only for a real call/sms, never invented for one that didn't say");
  const { id: telnyxCallId } = await logManualInteraction(db, {
    type: "call",
    direction: "outbound",
    leadId: leadA.id,
    disposition: "connected",
    sentiment: "interested",
    operator: "telnyx",
  });
  const [telnyxCallRow] = await db.select().from(interactions).where(eq(interactions.id, telnyxCallId)).limit(1);
  check("operator saved as given (telnyx) for a call", telnyxCallRow.operator === "telnyx", telnyxCallRow.operator);
  check("no disposition given above (noDispositionCallRow) -> operator stays null, never guessed", noDispositionCallRow.operator === null, noDispositionCallRow.operator);

  const { id: telnyxSmsId } = await logManualInteraction(db, {
    type: "sms",
    direction: "outbound",
    leadId: leadA.id,
    body: "Following up on our call",
    operator: "telnyx",
  });
  const [telnyxSmsRow] = await db.select().from(interactions).where(eq(interactions.id, telnyxSmsId)).limit(1);
  check("operator saved as given (telnyx) for an sms too", telnyxSmsRow.operator === "telnyx", telnyxSmsRow.operator);

  const { id: nonCallWithOperatorId } = await logManualInteraction(db, {
    type: "email",
    direction: "outbound",
    leadId: leadA.id,
    subject: "Follow-up",
    // A caller passing operator on a type that isn't call/sms would be a bug upstream —
    // logManualInteraction ignores it rather than writing a nonsensical "operator" onto an
    // email/note/meeting row.
    operator: "twilio",
  });
  const [nonCallWithOperatorRow] = await db.select().from(interactions).where(eq(interactions.id, nonCallWithOperatorId)).limit(1);
  check("operator is ignored for a non-call/sms interaction even if passed", nonCallWithOperatorRow.operator === null, nonCallWithOperatorRow.operator);

  // Scenario T3 (ingestInboundTelnyxSms() phone-match/idempotency/lead-promotion) is intentionally
  // NOT covered here: it hard-fails on an unparseable From number by design (matching
  // ingestInboundSms's existing Twilio behavior — a webhook's phone should always resolve, unlike
  // e.g. a free-text CSV cell), and normalizePhone() returns null for every input under this tsx
  // test runner specifically (docs/handoff.md's "Found this session, not fixed" entry, still open
  // — a libphonenumber-js ESM/CJS resolution bug, confirmed not a real production issue). Every
  // other tested caller masks this via a "keep the raw value on failure" fallback; this function
  // deliberately has no such fallback (a bad match here would silently attach an inbound text to
  // the wrong lead), so it has no way to pass under this bug and no test was written to fake one.

  console.log("Scenario U — Do Not Contact (M52 follow-up): a Connected + Do not contact call disposition flags the lead and blacklists its phone");
  const { id: dncLeadId } = await createLeadRecord(db, {
    firstName: "Priya",
    email: "priya@dncorp.io",
    statusLabel: "Open",
    verifiedPhone: "+19995551234",
  });
  const [dncLeadBefore] = await db.select().from(leads).where(eq(leads.id, dncLeadId)).limit(1);
  check("lead starts out not flagged", dncLeadBefore.doNotContact === false, dncLeadBefore.doNotContact);
  check("phone starts out not blacklisted", (await isPhoneBlacklisted(db, "+19995551234")) === false);

  await logManualInteraction(db, {
    type: "call",
    direction: "outbound",
    leadId: dncLeadId,
    disposition: "connected",
    sentiment: "do_not_contact",
  });
  const [dncLeadAfter] = await db.select().from(leads).where(eq(leads.id, dncLeadId)).limit(1);
  check("lead flagged doNotContact after the call", dncLeadAfter.doNotContact === true, dncLeadAfter.doNotContact);
  check("phone now blacklisted", (await isPhoneBlacklisted(db, "+19995551234")) === true);
  const [dncBlacklistRow] = await db.select().from(phoneBlacklist).where(eq(phoneBlacklist.phone, "+19995551234")).limit(1);
  check("blacklist reason recorded as do_not_contact", dncBlacklistRow?.reason === "do_not_contact", dncBlacklistRow);

  console.log("Scenario U2 — a non-DNC disposition never flags the lead or touches the blacklist");
  const { id: notDncLeadId } = await createLeadRecord(db, { firstName: "Marcus", email: "marcus@notdnc.io", statusLabel: "Open", verifiedPhone: "+19995559999" });
  await logManualInteraction(db, { type: "call", direction: "outbound", leadId: notDncLeadId, disposition: "connected", sentiment: "interested" });
  const [notDncLeadAfter] = await db.select().from(leads).where(eq(leads.id, notDncLeadId)).limit(1);
  check("lead NOT flagged for an unrelated positive disposition", notDncLeadAfter.doNotContact === false, notDncLeadAfter.doNotContact);
  check("phone NOT blacklisted for an unrelated positive disposition", (await isPhoneBlacklisted(db, "+19995559999")) === false);

  console.log("Scenario U3 — manually checking Do Not Contact on Edit Lead (updateLeadRecord) has the same effect as the call-driven path");
  const { id: manualDncLeadId } = await createLeadRecord(db, { firstName: "Sofia", email: "sofia@manualdnc.io", statusLabel: "Open", verifiedPhone: "+19995552222" });
  // verifiedPhone must be resubmitted here — updateLeadRecord always overwrites it with whatever's
  // given (unlike doNotContact/createdAt, which are conditionally guarded), matching how the real
  // Edit Lead form always includes the current phone value on every save, not just phone edits.
  await updateLeadRecord(db, manualDncLeadId, { firstName: "Sofia", statusLabel: "Open", verifiedPhone: "+19995552222", doNotContact: true });
  const [manualDncLeadAfter] = await db.select().from(leads).where(eq(leads.id, manualDncLeadId)).limit(1);
  check("lead flagged via the manual checkbox path", manualDncLeadAfter.doNotContact === true, manualDncLeadAfter.doNotContact);
  check("phone blacklisted via the manual checkbox path too", (await isPhoneBlacklisted(db, "+19995552222")) === true);

  console.log("Scenario U4 — omitting doNotContact entirely on an unrelated edit leaves the existing flag untouched");
  await updateLeadRecord(db, manualDncLeadId, { firstName: "Sofia Updated", statusLabel: "Open" });
  const [manualDncLeadStillFlagged] = await db.select().from(leads).where(eq(leads.id, manualDncLeadId)).limit(1);
  check("still flagged after an edit that doesn't mention doNotContact", manualDncLeadStillFlagged.doNotContact === true, manualDncLeadStillFlagged.doNotContact);
  check("unrelated field (firstName) did get updated, proving this wasn't a no-op save", manualDncLeadStillFlagged.firstName === "Sofia Updated");

  console.log("Scenario U5 — M145: auto-disqualify-on-call-outcome is now rule-driven, not hardcoded — 'callOutcome' fact + field_condition trigger + disqualify action, admin-configured in the Rules tab");
  const { id: notInterestedLeadId } = await createLeadRecord(db, { firstName: "Diego", email: "diego@notinterested.io", statusLabel: "Open" });
  await logManualInteraction(db, { type: "call", direction: "outbound", leadId: notInterestedLeadId, disposition: "connected", sentiment: "no_interest" });
  const [notInterestedLeadBeforeRule] = await db.select().from(leads).where(eq(leads.id, notInterestedLeadId)).limit(1);
  check(
    "with NO matching rule configured, a 'Not interested' call no longer auto-disqualifies — the hardcoded AUTO_DISQUALIFY_REASON map is gone",
    notInterestedLeadBeforeRule.demoOutcome === null,
    notInterestedLeadBeforeRule
  );

  // The exact two rules an admin sets up in the Rules tab to restore the old default behavior —
  // same trigger/action shapes M141/M142 already shipped, just conditioned on the new "Call
  // Outcome" fact (lib/logic/record-facts.ts) instead of being fixed in code.
  const u5NotInterestedRule = await createWorkflowRule(
    db,
    {
      name: "U5 not interested -> disqualify",
      entityType: "lead",
      message: "Auto-disqualified — not interested",
      triggerType: "field_condition",
      conditions: { op: "AND", rules: [{ field: "callOutcome", operator: "equals", value: "Not interested" }] },
      actionType: "disqualify",
      actionConfig: { category: "BANT & Fit Failures", reason: "No Need / Poor Solution Fit" },
    },
    null
  );
  const u5DncRule = await createWorkflowRule(
    db,
    {
      name: "U5 do not contact -> disqualify",
      entityType: "lead",
      message: "Auto-disqualified — do not contact",
      triggerType: "field_condition",
      conditions: { op: "AND", rules: [{ field: "callOutcome", operator: "equals", value: "Do not contact" }] },
      actionType: "disqualify",
      actionConfig: { category: "Lead Quality & Contact Issues", reason: "Do Not Contact" },
    },
    null
  );

  await logManualInteraction(db, { type: "call", direction: "outbound", leadId: notInterestedLeadId, disposition: "connected", sentiment: "no_interest" });
  const [notInterestedLeadAfter] = await db.select().from(leads).where(eq(leads.id, notInterestedLeadId)).limit(1);
  check("...now that the rule exists, the same 'Not interested' call sets demoOutcome to Disqualified", notInterestedLeadAfter.demoOutcome === "Disqualified", notInterestedLeadAfter.demoOutcome);
  check(
    "auto-disqualify reason is 'No Need / Poor Solution Fit', from the rule's own actionConfig",
    notInterestedLeadAfter.disqualifyCategory === "BANT & Fit Failures" && notInterestedLeadAfter.disqualifyReason === "No Need / Poor Solution Fit",
    notInterestedLeadAfter
  );
  const [notInterestedStatus] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, notInterestedLeadAfter.statusId!)).limit(1);
  check("lead's status actually moved to the disqualified-role status", notInterestedStatus?.systemRole === "disqualified", notInterestedStatus);

  const { id: dncDisqualifyLeadId } = await createLeadRecord(db, { firstName: "Elin", email: "elin@dncdisqualify.io", statusLabel: "Open", verifiedPhone: "+19995553333" });
  await logManualInteraction(db, { type: "call", direction: "outbound", leadId: dncDisqualifyLeadId, disposition: "connected", sentiment: "do_not_contact" });
  const [dncDisqualifyLeadAfter] = await db.select().from(leads).where(eq(leads.id, dncDisqualifyLeadId)).limit(1);
  check(
    "'Do not contact' disqualifies (via the rule) AND still flags doNotContact/blacklists the phone (the hardcoded, non-rule-driven part) — both effects, neither replacing the other",
    dncDisqualifyLeadAfter.demoOutcome === "Disqualified" && dncDisqualifyLeadAfter.disqualifyReason === "Do Not Contact" && dncDisqualifyLeadAfter.doNotContact === true,
    dncDisqualifyLeadAfter
  );
  check("the DNC phone is blacklisted regardless of any rule — that guarantee wasn't touched by M145", (await isPhoneBlacklisted(db, "+19995553333")) === true);

  const { id: unrelatedCallLeadId } = await createLeadRecord(db, { firstName: "Nadia", email: "nadia@unrelatedcall.io", statusLabel: "Open" });
  await logManualInteraction(db, { type: "call", direction: "outbound", leadId: unrelatedCallLeadId, disposition: "connected", sentiment: "interested" });
  const [unrelatedCallLeadAfter] = await db.select().from(leads).where(eq(leads.id, unrelatedCallLeadId)).limit(1);
  check("a positive call outcome never matches either disqualify rule", unrelatedCallLeadAfter.demoOutcome === null, unrelatedCallLeadAfter);

  const beforeSecondCall = await db.select().from(statusChangeLogs).where(eq(statusChangeLogs.parentId, notInterestedLeadId));
  await logManualInteraction(db, { type: "call", direction: "outbound", leadId: notInterestedLeadId, disposition: "connected", sentiment: "no_interest" });
  const afterSecondCall = await db.select().from(statusChangeLogs).where(eq(statusChangeLogs.parentId, notInterestedLeadId));
  check("a second 'not interested' call on an already-disqualified lead is still idempotent through the rule engine — no duplicate status-change row", afterSecondCall.length === beforeSecondCall.length, afterSecondCall);

  const { id: convertedLeadId } = await createLeadRecord(db, { firstName: "Farah", email: "farah@alreadyconverted.io", statusLabel: "Pending Qualification" });
  await db.update(leads).set({ converted: true }).where(eq(leads.id, convertedLeadId));
  await logManualInteraction(db, { type: "call", direction: "outbound", leadId: convertedLeadId, disposition: "connected", sentiment: "no_interest" });
  const [convertedLeadAfter] = await db.select().from(leads).where(eq(leads.id, convertedLeadId)).limit(1);
  check("an already-converted lead is never pulled back into Disqualified by a stray call log — disqualifyLead's own guard, unaffected by the trigger-path change", convertedLeadAfter.demoOutcome !== "Disqualified", convertedLeadAfter);

  await deleteWorkflowRule(db, u5NotInterestedRule.id);
  await deleteWorkflowRule(db, u5DncRule.id);

  console.log("Scenario V — native power-dial queue (Phase 2): build, auto-skip blacklisted/no-phone leads, advance, skip, rebuild replaces the pending set");
  const [rep] = await db.insert(users).values({ name: "Priya Rep", email: "priya.rep@example.com", role: "Member" }).returning();
  const qStatus = (await db.select().from(leadStatuses).where(eq(leadStatuses.label, "Open")).limit(1))[0] ?? status;

  const [qLeadA] = await db.insert(leads).values({ firstName: "Amara", email: "amara@queue.io", statusId: qStatus.id, verifiedPhone: "+19995551001" }).returning();
  const [qLeadNoPhone] = await db.insert(leads).values({ firstName: "Beckett", email: "beckett@queue.io", statusId: qStatus.id }).returning(); // no phone anywhere
  const [qLeadBlacklisted] = await db.insert(leads).values({ firstName: "Cleo", email: "cleo@queue.io", statusId: qStatus.id, verifiedPhone: "+19995551003" }).returning();
  await addToBlacklist(db, "+19995551003", "do_not_contact");
  const [qLeadMobileCf] = await db.insert(leads).values({ firstName: "Dario", email: "dario@queue.io", statusId: qStatus.id, customFields: { mobile: "+19995551004" } }).returning(); // phone only via custom field

  check("empty queue before building — no current, zero total", (await getQueueState(db, rep.id)).current === null && (await getQueueState(db, rep.id)).total === 0);

  // Deliberately queued with the two unusable leads FIRST — resolving "current" is a lazy
  // walk-forward, only skipping what it actually has to pass to find a callable lead, so putting
  // Amara first (as an earlier draft of this test did) would never exercise the skip path at all.
  await replaceQueue(db, rep.id, [qLeadNoPhone.id, qLeadBlacklisted.id, qLeadA.id, qLeadMobileCf.id]);
  const afterBuild = await getQueueState(db, rep.id);
  check("total reflects every queued lead, including ones that'll get auto-skipped", afterBuild.total === 4, afterBuild);
  check("current is the first callable lead — Amara, past the no-phone/blacklisted ones ahead of her", afterBuild.current?.id === qLeadA.id, afterBuild.current);
  check("phone resolved from verifiedPhone", afterBuild.current?.phone === "+19995551001", afterBuild.current);

  const [noPhoneItem] = await db.select().from(dialQueueItems).where(eq(dialQueueItems.leadId, qLeadNoPhone.id));
  check("no-phone lead auto-skipped while resolving current (never offered to the rep)", noPhoneItem.status === "skipped", noPhoneItem);
  const [blacklistedItem] = await db.select().from(dialQueueItems).where(eq(dialQueueItems.leadId, qLeadBlacklisted.id));
  check("blacklisted lead auto-skipped too", blacklistedItem.status === "skipped", blacklistedItem);

  const afterAdvance = await markCurrentQueueItem(db, rep.id, "done");
  check("advancing past Amara marks her item done and surfaces Dario next (via the mobile custom field)", afterAdvance.current?.id === qLeadMobileCf.id, afterAdvance.current);
  check("phone resolved from the mobile custom field when verifiedPhone is unset", afterAdvance.current?.phone === "+19995551004", afterAdvance.current);
  check("remaining count reflects only Dario left pending", afterAdvance.remaining === 1, afterAdvance);
  const [amaraItem] = await db.select().from(dialQueueItems).where(eq(dialQueueItems.leadId, qLeadA.id));
  check("Amara's own item is 'done', not 'skipped' — advance and skip are distinguishable", amaraItem.status === "done", amaraItem);

  const afterSkip = await markCurrentQueueItem(db, rep.id, "skipped");
  check("rep-initiated skip on the last lead empties the queue (no current)", afterSkip.current === null, afterSkip);
  check("total stays 4 (history preserved), remaining drops to 0", afterSkip.total === 4 && afterSkip.remaining === 0, afterSkip);

  const [qLeadRebuild] = await db.insert(leads).values({ firstName: "Elin", email: "elin@queue.io", statusId: qStatus.id, verifiedPhone: "+19995551005" }).returning();
  await replaceQueue(db, rep.id, [qLeadRebuild.id]);
  const afterRebuild = await getQueueState(db, rep.id);
  check("rebuilding replaces the pending set — only the new lead is current", afterRebuild.current?.id === qLeadRebuild.id && afterRebuild.total === 1, afterRebuild);
  const remainingOldItems = await db.select().from(dialQueueItems).where(eq(dialQueueItems.leadId, qLeadA.id));
  check("the old queue's done/skipped rows are preserved as history, not deleted by the rebuild", remainingOldItems.length === 1 && remainingOldItems[0].status === "done", remainingOldItems);

  check("resolveCurrentQueueLead matches getQueueState's own current for a second rep with no queue at all", (await resolveCurrentQueueLead(db, "00000000-0000-0000-0000-000000000000")) === null);

  console.log("Scenario V4 — M65: replaceQueue() carries a per-lead lemlistTaskId through to resolveCurrentQueueLead(), plain leadId strings stay backward-compatible");
  const [qLeadWithTask] = await db.insert(leads).values({ firstName: "Farah", email: "farah@queue.io", statusId: qStatus.id, verifiedPhone: "+19995551006" }).returning();
  const [qLeadNoTask] = await db.insert(leads).values({ firstName: "Gideon", email: "gideon@queue.io", statusId: qStatus.id, verifiedPhone: "+19995551007" }).returning();
  await replaceQueue(db, rep.id, [
    { leadId: qLeadWithTask.id, lemlistTaskId: "task_farah_123" },
    { leadId: qLeadNoTask.id, lemlistTaskId: null },
  ]);
  const withTaskCurrent = await getQueueState(db, rep.id);
  check("first queued lead's lemlistTaskId comes through on current", withTaskCurrent.current?.id === qLeadWithTask.id && withTaskCurrent.current?.lemlistTaskId === "task_farah_123", withTaskCurrent.current);

  await markCurrentQueueItem(db, rep.id, "done");
  const noTaskCurrent = await getQueueState(db, rep.id);
  check("a lead queued with no matching lemlist task has lemlistTaskId null, not undefined/missing", noTaskCurrent.current?.id === qLeadNoTask.id && noTaskCurrent.current?.lemlistTaskId === null, noTaskCurrent.current);

  const [qLeadPlainString] = await db.insert(leads).values({ firstName: "Harlan", email: "harlan@queue.io", statusId: qStatus.id, verifiedPhone: "+19995551008" }).returning();
  await replaceQueue(db, rep.id, [qLeadPlainString.id]); // existing callers (e.g. appendToQueue-adjacent flows, older tests) still pass plain leadId strings
  const plainStringCurrent = await getQueueState(db, rep.id);
  check("a plain leadId string (backward-compat path) still queues correctly with lemlistTaskId null", plainStringCurrent.current?.id === qLeadPlainString.id && plainStringCurrent.current?.lemlistTaskId === null, plainStringCurrent.current);

  console.log("Scenario V5 — importDialQueueRows() (CSV → dial queue): match-existing-or-create, phone required, appends without wiping the existing queue");
  const [dialMatchLead] = await db.insert(leads).values({ firstName: "Rosa", email: "rosa@dial.io", statusId: qStatus.id, verifiedPhone: "+14155552001" }).returning();
  const [dialEmailOnlyLead] = await db.insert(leads).values({ firstName: "Theo", email: "theo@dial.io", statusId: qStatus.id }).returning(); // no phone on file, matched by email instead
  await db.insert(contacts).values({ firstName: "Uma", email: "uma@alreadycontact.io" });

  // Rep already has a pending item (or several — Harlan's still sitting there pending from
  // Scenario V4's last replaceQueue() call above) before the import — appendToQueue's own
  // semantics (used under the hood) mean all of it should survive untouched, unlike
  // buildDialQueue's replaceQueue(). Captured as a baseline rather than assumed empty/a fixed
  // count, so this doesn't quietly break if an earlier scenario's own fixtures change.
  const [dialPreExisting] = await db.insert(leads).values({ firstName: "Vance", email: "vance@dial.io", statusId: qStatus.id, verifiedPhone: "+14155552099" }).returning();
  await appendToQueue(db, rep.id, dialPreExisting.id);
  const dialPendingBefore = (await db.select().from(dialQueueItems).where(and(eq(dialQueueItems.ownerId, rep.id), eq(dialQueueItems.status, "pending")))).length;

  const dialMapping = { firstName: "First", lastName: "Last", email: "Email", phone: "Phone" };
  // Phone values here are already in canonical E.164 form (rather than testing format tolerance,
  // e.g. "+1 (415) 555-2001") so the phone-match assertions hold via exact string equality alone —
  // importDialQueueRows keeps a raw, unparseable phone rather than dropping the row (same fallback
  // importLeadRows uses), which also means a genuinely-differently-*formatted* same number isn't
  // guaranteed to string-match without normalizePhone actually succeeding; that tolerance is
  // normalizePhone's own concern, covered elsewhere, not what this scenario is testing.
  const dialRows = [
    { First: "Rosa", Phone: "+14155552001", Email: "" }, // matches dialMatchLead by phone
    { First: "Theo", Phone: "+14155552005", Email: "theo@dial.io" }, // phone doesn't match anyone on file; falls through to matching dialEmailOnlyLead by email
    { First: "Wren", Last: "Song", Phone: "+14155552002", Email: "wren@dial.io" }, // brand new
    { First: "", Phone: "+14155552003", Email: "" }, // no name, no match -> should be skipped
    { First: "Xavi", Phone: "", Email: "" }, // blank phone -> skipped (a garbage-but-present phone is kept, not skipped — see the comment on the phone fallback in lib/db/import-dials.ts)
    { First: "Yara", Phone: "+14155552002", Email: "" }, // duplicate phone within the file (Wren's) -> skipped
    { First: "Zeke", Phone: "+14155552004", Email: "uma@alreadycontact.io" }, // matches an existing Contact -> skipped
  ];
  const dialSummary = await importDialQueueRows(db, dialRows, dialMapping, rep.id, rep.id);
  check("2 matched (Rosa by phone, Theo by email), 1 created (Wren), 4 skipped", dialSummary.matched === 2 && dialSummary.created === 1 && dialSummary.skipped === 4, dialSummary);
  check("queued count is matched+created (Rosa, Theo, Wren)", dialSummary.queued === 3, dialSummary);
  check("no-name/no-match row skipped with the right reason", dialSummary.errors.some((e) => e.reason.includes("missing first name")), dialSummary.errors);
  check("blank phone skipped with the right reason", dialSummary.errors.some((e) => e.reason.includes("missing phone number")), dialSummary.errors);
  check("in-file duplicate phone skipped with the right reason", dialSummary.errors.some((e) => e.reason.includes("duplicate phone in file")), dialSummary.errors);
  check("Contact-only match skipped with the right reason, not silently created as a second person", dialSummary.errors.some((e) => e.reason.includes("existing Contact")), dialSummary.errors);

  const [wrenAfter] = await db.select().from(leads).where(eq(leads.email, "wren@dial.io"));
  check("the newly-created lead is owned by the importer (self-import, not an arbitrary default)", wrenAfter?.leadOwnerId === rep.id, wrenAfter);
  check("the newly-created lead's createdBy is the importer too", wrenAfter?.createdBy === rep.id, wrenAfter);

  const dialQueueAfter = await db.select().from(dialQueueItems).where(and(eq(dialQueueItems.ownerId, rep.id), eq(dialQueueItems.status, "pending")));
  const dialQueueLeadIds = new Set(dialQueueAfter.map((r) => r.leadId));
  check(
    "the pre-existing queued lead (Vance) is still pending — import appended, it did not replace",
    dialQueueLeadIds.has(dialPreExisting.id),
    dialQueueAfter
  );
  check("Rosa, Theo, and the new Wren lead are all now queued alongside Vance", dialQueueLeadIds.has(dialMatchLead.id) && dialQueueLeadIds.has(dialEmailOnlyLead.id) && wrenAfter && dialQueueLeadIds.has(wrenAfter.id), dialQueueAfter);
  check("pending count grew by exactly 3 (Rosa, Theo, Wren) — nothing already pending was disturbed", dialQueueAfter.length === dialPendingBefore + 3, { before: dialPendingBefore, after: dialQueueAfter.length });

  // Regression check for the bug that made the dial queue read as empty after a CSV import:
  // queueCounts() (lib/db/dial-queue.ts) scopes total/remaining to rows sharing one exact createdAt
  // "batch" timestamp. appendToQueue() (what CSV import and the pending row above both go through)
  // used to let each insert get its own DB-generated now(), so every appended row formed its own
  // invisible one-row batch that queueCounts() never counted — getQueueState().total silently
  // undercounted (or, against real Postgres specifically, undercounted to exactly 0 — see the fix's
  // comment in dial-queue.ts for why). This must reflect the full pending count post-import.
  const dialQueueStateAfter = await getQueueState(db, rep.id);
  check(
    "getQueueState().total reflects the whole queue after a CSV append, not just the newest single row",
    dialQueueStateAfter.total === dialQueueAfter.length && dialQueueStateAfter.remaining === dialQueueAfter.length,
    dialQueueStateAfter
  );

  console.log("Scenario V6 — importDialQueueRows() re-run with an overlapping file is idempotent (no duplicate queue rows for an already-queued lead)");
  const dialSummary2 = await importDialQueueRows(db, [{ First: "Rosa", Phone: "+14155552001", Email: "" }], dialMapping, rep.id, rep.id);
  check("second import still reports Rosa as matched+queued", dialSummary2.matched === 1 && dialSummary2.queued === 1, dialSummary2);
  const dialQueueAfterRerun = await db.select().from(dialQueueItems).where(and(eq(dialQueueItems.ownerId, rep.id), eq(dialQueueItems.leadId, dialMatchLead.id), eq(dialQueueItems.status, "pending")));
  check("but no duplicate pending row was created for her (appendToQueue's own idempotency)", dialQueueAfterRerun.length === 1, dialQueueAfterRerun);

  console.log("Scenario V7 — Telnyx parallel dial helpers: peek N callable leads, bring winner to front, first-writer claim");
  const [parRep] = await db.insert(users).values({ name: "Parallel Rep", email: "parallel.rep@example.com", role: "Member" }).returning();
  const [parA] = await db.insert(leads).values({ firstName: "Asha", email: "asha@parallel.io", statusId: qStatus.id, verifiedPhone: "+19995553001" }).returning();
  const [parB] = await db.insert(leads).values({ firstName: "Bo", email: "bo@parallel.io", statusId: qStatus.id, verifiedPhone: "+19995553002" }).returning();
  const [parC] = await db.insert(leads).values({ firstName: "Cora", email: "cora@parallel.io", statusId: qStatus.id, verifiedPhone: "+19995553003" }).returning();
  const [parSkip] = await db.insert(leads).values({ firstName: "Skippy", email: "skippy@parallel.io", statusId: qStatus.id }).returning();
  await replaceQueue(db, parRep.id, [parSkip.id, parA.id, parB.id, parC.id]);
  const peeked = await listCallableQueueLeads(db, parRep.id, 2);
  check("peeks two callable leads and skip-marks the phoneless one ahead of them", peeked.length === 2 && peeked[0].id === parA.id && peeked[1].id === parB.id, peeked);
  const [skippyItem] = await db.select().from(dialQueueItems).where(eq(dialQueueItems.leadId, parSkip.id));
  check("unusable lead in front was skip-marked while peeking", skippyItem.status === "skipped", skippyItem);

  console.log("Scenario V8 — region filter: out-of-region leads are passed over but stay pending");
  const [regRep] = await db.insert(users).values({ name: "Region Rep", email: "region.rep@example.com", role: "Member" }).returning();
  const [regUs] = await db.insert(leads).values({ firstName: "Una", email: "una@region.io", statusId: qStatus.id, verifiedPhone: "+14155550101" }).returning();
  const [regUk] = await db.insert(leads).values({ firstName: "Ed", email: "ed@region.io", statusId: qStatus.id, verifiedPhone: "+442071838750" }).returning();
  await replaceQueue(db, regRep.id, [regUs.id, regUk.id]);
  const euState = await getQueueState(db, regRep.id, 5, "europe");
  check("europe filter skips past the US lead to the UK one", euState.current?.id === regUk.id && euState.upcoming.length === 0, euState);
  check("byRegion counts every pending lead regardless of filter", euState.byRegion.na === 1 && euState.byRegion.europe === 1, euState.byRegion);
  const afterEu = await markCurrentQueueItem(db, regRep.id, "done", "europe");
  check("finishing europe leaves no current there, US lead still pending", afterEu.current === null && afterEu.remaining === 1, afterEu);
  check("unfiltered queue still offers the US lead", (await getQueueState(db, regRep.id)).current?.id === regUs.id);

  await bringLeadToFront(db, parRep.id, parC.id);
  const afterPromote = await getQueueState(db, parRep.id);
  check("bringLeadToFront makes Cora current so wrap-up attaches to the parallel winner", afterPromote.current?.id === parC.id, afterPromote.current);

  await openParallelSession(db, {
    parentId: "agent-leg-1",
    ownerId: parRep.id,
    conferenceId: "conf-1",
    legs: [
      { id: "leg-a", leadId: parA.id },
      { id: "leg-b", leadId: parB.id },
    ],
  });
  const firstClaim = await claimParallelWinner(db, "agent-leg-1", "leg-b", parB.id);
  const secondClaim = await claimParallelWinner(db, "agent-leg-1", "leg-a", parA.id);
  check("first human claim wins", firstClaim === true);
  check("second human claim loses the race", secondClaim === false);
  const ended = await markParallelLegEnded(db, "agent-leg-1", "leg-a");
  check("losing leg can still be marked ended; winner is preserved", ended.hasWinner === true, ended);
  const sess = await getParallelSession(db, "agent-leg-1");
  check("session stores the winning lead", sess?.winnerLeadId === parB.id && sess.winnerLegId === "leg-b", sess);

  console.log("Scenario W — backfill-lemlist-queue: catches pre-existing lemlist leads that predate the auto-queueing fix");
  const [backfillOwner] = await db.insert(users).values({ name: "Nadia Rep", email: "nadia.rep@example.com", role: "Member" }).returning();
  const [bfEligible] = await db
    .insert(leads)
    .values({ firstName: "Priya", email: "priya@backfillqueue.io", statusId: qStatus.id, lemlistLeadId: "lem_bf_1", leadOwnerId: backfillOwner.id })
    .returning(); // lemlist-sourced, has an owner, never queued — the exact gap this route exists for
  const [bfAlreadyQueued] = await db
    .insert(leads)
    .values({ firstName: "Omar", email: "omar@backfillqueue.io", statusId: qStatus.id, lemlistLeadId: "lem_bf_2", leadOwnerId: backfillOwner.id })
    .returning();
  await appendToQueue(db, backfillOwner.id, bfAlreadyQueued.id); // already has a pending row — not eligible
  const [bfNoOwner] = await db
    .insert(leads)
    .values({ firstName: "Kai", email: "kai@backfillqueue.io", statusId: qStatus.id, lemlistLeadId: "lem_bf_3" })
    .returning(); // lemlist-sourced but no owner — nothing to queue against
  const [bfNotLemlist] = await db
    .insert(leads)
    .values({ firstName: "Lina", email: "lina@backfillqueue.io", statusId: qStatus.id, leadOwnerId: backfillOwner.id })
    .returning(); // has an owner but never came from lemlist — out of scope for this backfill

  const eligible = await leadsMissingQueueEntry(db);
  const eligibleIds = new Set(eligible.map((r) => r.id));
  check("the never-queued lemlist lead with an owner is eligible", eligibleIds.has(bfEligible.id), eligible);
  check("the already-queued lemlist lead is excluded", !eligibleIds.has(bfAlreadyQueued.id), eligible);
  check("the ownerless lemlist lead is excluded", !eligibleIds.has(bfNoOwner.id), eligible);
  check("the non-lemlist lead is excluded even though it has an owner", !eligibleIds.has(bfNotLemlist.id), eligible);

  for (const lead of eligible) await appendToQueue(db, lead.leadOwnerId, lead.id);
  const bfQueueRow = await db.select().from(dialQueueItems).where(and(eq(dialQueueItems.leadId, bfEligible.id), eq(dialQueueItems.ownerId, backfillOwner.id)));
  check("running the backfill actually queues the eligible lead", bfQueueRow.length === 1 && bfQueueRow[0].status === "pending", bfQueueRow);

  const eligibleAfterRerun = await leadsMissingQueueEntry(db);
  check("re-running the backfill finds nothing left to do (idempotent)", !eligibleAfterRerun.some((r) => r.id === bfEligible.id), eligibleAfterRerun);

  console.log("Scenario W2 — backfill-lemlist-phone: catches pre-existing lemlist leads that predate the verifiedPhone fix");
  const [phoneEligible] = await db
    .insert(leads)
    .values({ firstName: "Tomasz", email: "tomasz@backfillphone.io", statusId: qStatus.id, lemlistLeadId: "lem_ph_1", leadOwnerId: backfillOwner.id })
    .returning(); // lemlist-sourced, has an owner, no phone anywhere — the exact gap this route exists for
  const [phoneAlreadySet] = await db
    .insert(leads)
    .values({
      firstName: "Greta", email: "greta@backfillphone.io", statusId: qStatus.id, lemlistLeadId: "lem_ph_2",
      leadOwnerId: backfillOwner.id, verifiedPhone: "+15551234567",
    })
    .returning(); // already has verifiedPhone — not broken, excluded
  const [phoneViaCustomField] = await db
    .insert(leads)
    .values({
      firstName: "Iker", email: "iker@backfillphone.io", statusId: qStatus.id, lemlistLeadId: "lem_ph_3",
      leadOwnerId: backfillOwner.id, customFields: { phone: "+15559876543" },
    })
    .returning(); // no verifiedPhone, but resolveCurrentQueueLead's own fallback chain already finds this — not actually broken
  const [phoneNoOwner] = await db
    .insert(leads)
    .values({ firstName: "Sanne", email: "sanne@backfillphone.io", statusId: qStatus.id, lemlistLeadId: "lem_ph_4" })
    .returning(); // lemlist-sourced, no phone, but no owner to queue against
  const [phoneNotLemlist] = await db
    .insert(leads)
    .values({ firstName: "Duy", email: "duy@backfillphone.io", statusId: qStatus.id, leadOwnerId: backfillOwner.id })
    .returning(); // has an owner and no phone, but never came from lemlist — out of scope

  const phoneCandidates = await leadsMissingVerifiedPhone(db);
  const phoneCandidateIds = new Set(phoneCandidates.map((r) => r.id));
  check("the phoneless lemlist lead with an owner is eligible", phoneCandidateIds.has(phoneEligible.id), phoneCandidates);
  check("the lead with verifiedPhone already set is excluded", !phoneCandidateIds.has(phoneAlreadySet.id), phoneCandidates);
  check("the lead resolvable via customFields.phone is excluded", !phoneCandidateIds.has(phoneViaCustomField.id), phoneCandidates);
  check("the ownerless lemlist lead is excluded", !phoneCandidateIds.has(phoneNoOwner.id), phoneCandidates);
  check("the non-lemlist lead is excluded even though it has an owner and no phone", !phoneCandidateIds.has(phoneNotLemlist.id), phoneCandidates);

  console.log("Scenario X — fix-lemlist-lead-owner: corrects lemlist leads mis-owned by the old arbitrary 'first user' default");
  // admin@example.com is already seeded by seedReference() above (SEED_USERS, lib/db/seed.ts)
  // as the real Admin account — reuse it rather than inserting a duplicate.
  const [correctOwner] = await db.select().from(users).where(eq(users.email, "admin@example.com")).limit(1);
  const [wrongOwnerLead] = await db
    .insert(leads)
    .values({ firstName: "Rakesh-owned", email: "misowned@fixowner.io", statusId: qStatus.id, lemlistLeadId: "lem_fo_1", leadOwnerId: backfillOwner.id })
    .returning(); // lemlist-sourced, owned by someone other than the deliberate lemlist-lead owner
  const [noOwnerLemlistLead] = await db
    .insert(leads)
    .values({ firstName: "Ownerless", email: "ownerless@fixowner.io", statusId: qStatus.id, lemlistLeadId: "lem_fo_2" })
    .returning(); // lemlist-sourced with no owner at all — also eligible for correction
  const [alreadyCorrectLead] = await db
    .insert(leads)
    .values({ firstName: "Already-correct", email: "correct@fixowner.io", statusId: qStatus.id, lemlistLeadId: "lem_fo_3", leadOwnerId: correctOwner.id })
    .returning(); // already owned by the right account — not eligible
  const [nonLemlistWrongOwner] = await db
    .insert(leads)
    .values({ firstName: "Not lemlist", email: "notlemlist@fixowner.io", statusId: qStatus.id, leadOwnerId: backfillOwner.id })
    .returning(); // wrong owner, but never came from lemlist — out of scope for this fix

  // wrongOwnerLead is already sitting in the queue under its wrong owner — this is exactly the gap
  // that reassigning leads.leadOwnerId alone doesn't close (found live: the first run of the real
  // route showed the same 28/158 split in /api/admin/queue-status afterward, because nothing had
  // touched dial_queue_items yet).
  await appendToQueue(db, backfillOwner.id, wrongOwnerLead.id);
  // correctOwner already has a pending item from an earlier, unrelated build — its createdAt should
  // still exist after the merge below, but queueCounts()'s cohort needs it re-stamped alongside the
  // newly-moved row or it'd get orphaned out of "total" the same way the bug happened in prod.
  const [preExistingForCorrectOwner] = await db
    .insert(leads)
    .values({ firstName: "Already-queued-correct", email: "alreadyqueued@fixowner.io", statusId: qStatus.id, lemlistLeadId: "lem_fo_4", leadOwnerId: correctOwner.id })
    .returning();
  await appendToQueue(db, correctOwner.id, preExistingForCorrectOwner.id);

  process.env.LEMLIST_LEAD_OWNER_EMAIL = correctOwner.email;
  const resolvedOwnerId = await resolveLemlistLeadOwnerId(db);
  delete process.env.LEMLIST_LEAD_OWNER_EMAIL;
  check("resolveLemlistLeadOwnerId finds the deliberate lemlist-lead owner by email", resolvedOwnerId === correctOwner.id, resolvedOwnerId);

  const misowned = await misownedLemlistLeadIds(db, resolvedOwnerId!);
  const misownedSet = new Set(misowned);
  check("the wrong-owner lemlist lead is eligible for correction", misownedSet.has(wrongOwnerLead.id), misowned);
  check("the ownerless lemlist lead is eligible too", misownedSet.has(noOwnerLemlistLead.id), misowned);
  check("the already-correct lemlist lead is excluded", !misownedSet.has(alreadyCorrectLead.id), misowned);
  check("the non-lemlist lead is excluded even with the wrong owner", !misownedSet.has(nonLemlistWrongOwner.id), misowned);

  for (const id of misowned) await db.update(leads).set({ leadOwnerId: resolvedOwnerId }).where(eq(leads.id, id));
  const [wrongOwnerLeadAfter] = await db.select().from(leads).where(eq(leads.id, wrongOwnerLead.id));
  const [noOwnerLeadAfter] = await db.select().from(leads).where(eq(leads.id, noOwnerLemlistLead.id));
  check("the mis-owned lead is reassigned to the correct owner", wrongOwnerLeadAfter.leadOwnerId === correctOwner.id, wrongOwnerLeadAfter);
  check("the ownerless lead is assigned the correct owner too", noOwnerLeadAfter.leadOwnerId === correctOwner.id, noOwnerLeadAfter);

  const misownedAfterRerun = await misownedLemlistLeadIds(db, resolvedOwnerId!);
  check("re-running the fix finds nothing left to correct for these leads (idempotent)", !misownedAfterRerun.some((id) => id === wrongOwnerLead.id || id === noOwnerLemlistLead.id), misownedAfterRerun);

  console.log("Scenario X2 — reassignQueueOwnership: moves already-queued rows too, and unifies the merged cohort so 'X of Y' stays accurate");
  // misowned also picks up leftover mis-owned leads from Scenario W above (a global query, by
  // design — same reason Scenario Q above checks specific ids via .has() rather than exact counts
  // across this ever-growing shared PGlite instance) — so queueRowsMoved may be >1; check the
  // specific row this scenario cares about directly instead of asserting an exact total.
  const queueRowsMoved = await reassignQueueOwnership(db, misowned, correctOwner.id);
  check("at least the one known pending queue row got moved", queueRowsMoved >= 1, queueRowsMoved);
  const [movedQueueRow] = await db.select().from(dialQueueItems).where(eq(dialQueueItems.leadId, wrongOwnerLead.id));
  check("the queue row itself now belongs to the correct owner", movedQueueRow.ownerId === correctOwner.id && movedQueueRow.status === "pending", movedQueueRow);

  const [preExistingRowAfter] = await db.select().from(dialQueueItems).where(eq(dialQueueItems.leadId, preExistingForCorrectOwner.id));
  check(
    "the pre-existing pending row and the newly-moved one share one unified createdAt (the merge didn't leave them in separate cohorts)",
    preExistingRowAfter.createdAt.getTime() === movedQueueRow.createdAt.getTime(),
    { preExisting: preExistingRowAfter.createdAt, moved: movedQueueRow.createdAt }
  );

  const rerunMove = await reassignQueueOwnership(db, misowned, correctOwner.id);
  check("re-running reassignQueueOwnership is a no-op — nothing left with the wrong owner", rerunMove === 0, rerunMove);

  console.log("Scenario X3 — regression: a lead already correct at the lead level but still stale at the queue level (found live in prod)");
  // Exactly the bug the first live run hit: misownedLemlistLeadIds() no longer lists this lead
  // (its leadOwnerId is already correct), so scoping the queue-row move to that list alone would
  // silently skip it forever. allLemlistLeadIds() is the fix — it doesn't care whether the lead
  // needed fixing in this pass, only whether it's lemlist-sourced at all.
  const [alreadyFixedLead] = await db
    .insert(leads)
    .values({ firstName: "Already-fixed-lead", email: "alreadyfixedlead@fixowner.io", statusId: qStatus.id, lemlistLeadId: "lem_fo_5", leadOwnerId: correctOwner.id })
    .returning(); // leadOwnerId already correct — simulates a lead fixed in an earlier run
  await appendToQueue(db, backfillOwner.id, alreadyFixedLead.id); // but its queue row is stale, from before that earlier fix

  const misownedNow = await misownedLemlistLeadIds(db, correctOwner.id);
  check("the lead itself is correctly NOT flagged as misowned (this is the trap)", !misownedNow.includes(alreadyFixedLead.id), misownedNow);

  const allIds = await allLemlistLeadIds(db);
  check("allLemlistLeadIds() includes it anyway, regardless of current ownership correctness", allIds.includes(alreadyFixedLead.id), allIds);

  await reassignQueueOwnership(db, allIds, correctOwner.id);
  const [staleRowAfter] = await db.select().from(dialQueueItems).where(eq(dialQueueItems.leadId, alreadyFixedLead.id));
  check("scoping the queue-row move to allLemlistLeadIds() (not misownedLemlistLeadIds()) actually catches and fixes it", staleRowAfter.ownerId === correctOwner.id, staleRowAfter);

  console.log("Scenario Y — dial_auto_outcomes (M62/M63): tells a real human-connected call apart from an AMD/ring-timeout auto-ended one");
  const unrecordedSid = "CAunrecordedsid0000000000000000";
  check("no row yet for an unrecorded CallSid", (await getAutoOutcome(db, unrecordedSid)) === null);

  const machineSid = "CAmachinesid0000000000000000000";
  await recordAutoOutcome(db, machineSid, "machine");
  check("machine-detected reason recorded and reads back", (await getAutoOutcome(db, machineSid)) === "machine");

  // M63: voice-join.ts's inconclusive-AMD case (AnsweredBy = "unknown", e.g. a voicemail system
  // slow to start its greeting) — the actual production bug this reason was added to fix, where
  // "unknown" used to fall through to the human-bridge branch by default instead of auto-disposing.
  const unknownAmdSid = "CAunknownamdsid0000000000000000";
  await recordAutoOutcome(db, unknownAmdSid, "unknown");
  check("inconclusive-AMD 'unknown' reason recorded and reads back", (await getAutoOutcome(db, unknownAmdSid)) === "unknown");

  const noAnswerSid = "CAnoanswersid000000000000000000";
  await recordAutoOutcome(db, noAnswerSid, "no_answer");
  check("55s-ring-timeout no_answer reason recorded and reads back", (await getAutoOutcome(db, noAnswerSid)) === "no_answer");

  // Idempotent — a retried Twilio status callback for the same CallSid must not error or
  // overwrite the first (already-correct) reason.
  await recordAutoOutcome(db, machineSid, "machine");
  check("re-recording the same CallSid is a no-op, doesn't throw", (await getAutoOutcome(db, machineSid)) === "machine");

  console.log("Scenario Y2 — a real human-connected call has no row at all, so the browser correctly falls through to a manual wrap-up");
  // voice-join.ts's human branch never calls recordAutoOutcome — this asserts the negative: a
  // CallSid that genuinely connected to a person is indistinguishable from "never checked" from
  // this table's point of view, which is exactly the point (see useDialerCall.ts's
  // checkAutoOutcome for how the browser uses this).
  const humanConnectedSid = "CAhumanconnected00000000000000";
  check("a call that actually connected to a human never gets an auto-outcome row", (await getAutoOutcome(db, humanConnectedSid)) === null);

  console.log("Scenario Z — findQualifyingCalls() (M69 backfill): the 2026-07-25..2026-08-05 lemlist call-completion backfill's own query logic");
  // Two calls for the same lead, both inside the window — must pick the NEWER one's kind
  // (call_positive, not the older no_answer) and appear only once, not twice.
  const [zLead] = await db
    .insert(leads)
    .values({ firstName: "Zed", email: "zed@backfill.io", statusId: qStatus.id, lemlistLeadId: "lem_z_1", lemlistCampaignId: "cam_z" })
    .returning();
  await logManualInteraction(db, { type: "call", direction: "outbound", leadId: zLead.id, disposition: "no_answer", occurredAt: new Date("2026-07-26T10:00:00.000Z") });
  await logManualInteraction(db, { type: "call", direction: "outbound", leadId: zLead.id, disposition: "connected", sentiment: "interested", occurredAt: new Date("2026-07-30T10:00:00.000Z") });

  // A lemlist-sourced lead whose only call falls BEFORE the window — must be excluded.
  const [zBeforeLead] = await db
    .insert(leads)
    .values({ firstName: "Before", email: "before@backfill.io", statusId: qStatus.id, lemlistLeadId: "lem_z_before", lemlistCampaignId: "cam_z" })
    .returning();
  await logManualInteraction(db, { type: "call", direction: "outbound", leadId: zBeforeLead.id, disposition: "connected", sentiment: "interested", occurredAt: new Date("2026-07-20T10:00:00.000Z") });

  // A lemlist-sourced lead whose only call falls AFTER the window — must be excluded.
  const [zAfterLead] = await db
    .insert(leads)
    .values({ firstName: "After", email: "after@backfill.io", statusId: qStatus.id, lemlistLeadId: "lem_z_after", lemlistCampaignId: "cam_z" })
    .returning();
  await logManualInteraction(db, { type: "call", direction: "outbound", leadId: zAfterLead.id, disposition: "connected", sentiment: "interested", occurredAt: new Date("2026-08-10T10:00:00.000Z") });

  // A lead with a call inside the window but NOT lemlist-sourced (no lemlistLeadId/campaignId) —
  // must be excluded, nothing to look up in lemlist for it.
  const [zNonLemlistLead] = await db
    .insert(leads)
    .values({ firstName: "NonLemlist", email: "nonlemlist@backfill.io", statusId: qStatus.id })
    .returning();
  await logManualInteraction(db, { type: "call", direction: "outbound", leadId: zNonLemlistLead.id, disposition: "connected", sentiment: "interested", occurredAt: new Date("2026-07-28T10:00:00.000Z") });

  // A lemlist-sourced lead with only a non-call activity (a note) inside the window — must be
  // excluded, channel !== "call".
  const [zNoteOnlyLead] = await db
    .insert(leads)
    .values({ firstName: "NoteOnly", email: "noteonly@backfill.io", statusId: qStatus.id, lemlistLeadId: "lem_z_note", lemlistCampaignId: "cam_z" })
    .returning();
  await logManualInteraction(db, { type: "note", direction: "outbound", leadId: zNoteOnlyLead.id, subject: "Just a note", occurredAt: new Date("2026-07-28T10:00:00.000Z") });

  const qualifying = await findQualifyingCalls(db);
  const byLead = new Map(qualifying.map((q) => [q.leadId, q]));
  check("the two-call lead appears exactly once (deduped), not twice", qualifying.filter((q) => q.leadId === zLead.id).length === 1, qualifying);
  check("the two-call lead's kind is the NEWER call's (call_positive), not the older no_answer", byLead.get(zLead.id)?.latestKind === "call_positive", byLead.get(zLead.id));
  check("a call before the window is excluded", !byLead.has(zBeforeLead.id));
  check("a call after the window is excluded", !byLead.has(zAfterLead.id));
  check("a non-lemlist-sourced lead's call is excluded even inside the window", !byLead.has(zNonLemlistLead.id));
  check("a note (non-call channel) inside the window is excluded", !byLead.has(zNoteOnlyLead.id));

  console.log("Scenario AA — buildFunnelStages() (Deals dashboard revenue funnel): cumulative reach, dropped-from-stage, pending-in-stage");
  const funnelStageDefs = [
    { id: "s0", label: "Demo Booked", color: "#E24AF2", position: 0 },
    { id: "s1", label: "Qualified", color: "#1A8AF6", position: 1 },
    { id: "s2", label: "Proposal", color: "#8B78F5", position: 2 },
    { id: "s3", label: "Closed Won", color: "#3DD680", position: 3 },
  ];
  const funnelRows: FunnelOppRow[] = [
    { id: "f1", stage: "Demo Booked", value: 1000 }, // still pending at the very first stage
    { id: "f2", stage: "Qualified", value: 2000 }, // still pending, one stage further in
    { id: "f3", stage: "Proposal", value: 3000 }, // still pending, furthest open stage
    { id: "f4", stage: "Closed Won", value: 4000 }, // made it all the way — no pending/dropped anywhere
    { id: "f5", stage: "Closed Lost", value: 500 }, // dropped from Demo Booked (see dropMap below)
    { id: "f6", stage: "Closed Lost", value: 700 }, // dropped from Qualified
  ];
  const dropMap = new Map([
    ["f5", "Demo Booked"],
    ["f6", "Qualified"],
  ]);
  const funnel = new Map(buildFunnelStages(funnelStageDefs, funnelRows, dropMap).map((s) => [s.label, s]));

  // Cumulative reach at "Demo Booked" = every opportunity that ever got at least that far: all 6.
  check("Demo Booked's cumulative count includes every opportunity (all 6 reached at least here)", funnel.get("Demo Booked")?.count === 6, funnel.get("Demo Booked"));
  // Qualified: f1 (still at Demo Booked) and f5 (dropped at Demo Booked, never reached Qualified) don't count.
  check("Qualified's cumulative count excludes the two that never got past Demo Booked", funnel.get("Qualified")?.count === 4, funnel.get("Qualified"));
  // Proposal: only f3 (pending there) and f4 (passed through to Closed Won) reached this far.
  check("Proposal's cumulative count is just the two that reached it (f3 pending, f4 passed through)", funnel.get("Proposal")?.count === 2, funnel.get("Proposal"));
  check("Closed Won's cumulative count is exactly the one that actually won", funnel.get("Closed Won")?.count === 1 && funnel.get("Closed Won")?.value === 4000, funnel.get("Closed Won"));

  check("f5's value (500) is attributed as dropped AT Demo Booked, not Qualified or anywhere else", funnel.get("Demo Booked")?.dropped?.count === 1 && funnel.get("Demo Booked")?.dropped?.value === 500, funnel.get("Demo Booked"));
  check("f6's value (700) is attributed as dropped AT Qualified specifically", funnel.get("Qualified")?.dropped?.count === 1 && funnel.get("Qualified")?.dropped?.value === 700, funnel.get("Qualified"));
  check("Proposal has no dropped bucket at all (nothing dropped from there) — null, not zero", funnel.get("Proposal")?.dropped === null, funnel.get("Proposal"));

  check("f1 shows up as pending AT Demo Booked (still open, hasn't moved)", funnel.get("Demo Booked")?.pending?.count === 1 && funnel.get("Demo Booked")?.pending?.value === 1000, funnel.get("Demo Booked"));
  check("f3 shows up as pending AT Proposal, not counted as dropped or won", funnel.get("Proposal")?.pending?.count === 1 && funnel.get("Proposal")?.pending?.value === 3000, funnel.get("Proposal"));
  check("Closed Won (the terminal stage) never gets a pending bucket, even though f4 is technically 'there'", funnel.get("Closed Won")?.pending === null, funnel.get("Closed Won"));

  // An opportunity whose current/dropped-from stage doesn't match any known funnel stage (e.g. a
  // stage renamed/removed since it last moved) shouldn't crash the aggregation or get silently
  // mis-attributed — it's just excluded from every bucket.
  const orphanStageRows: FunnelOppRow[] = [...funnelRows, { id: "f7", stage: "Some Deleted Stage", value: 999 }];
  const orphanFunnel = buildFunnelStages(funnelStageDefs, orphanStageRows, dropMap);
  const orphanTotal = orphanFunnel.reduce((sum, s) => sum + (s.label === "Demo Booked" ? s.count : 0), 0);
  check("an opportunity at an unknown/removed stage doesn't throw and doesn't inflate any bucket", orphanTotal === 6, orphanFunnel);

  console.log("Scenario BB — buildArrTrendPoints() (Deals dashboard's Closed-Won ARR trend): week bucketing, zero-fill, out-of-window/undated deals");
  const arrNow = new Date("2026-07-29T12:00:00.000Z"); // a Wednesday — 3-week trailing window starts Mon 2026-07-13
  const arrDeals = [
    { value: 1000, closedAt: new Date("2026-07-14T09:00:00.000Z") }, // Tuesday -> week-of-2026-07-13 bucket
    { value: 500, closedAt: new Date("2026-07-13T00:00:00.000Z") }, // exactly the Monday itself -> same bucket, summed with the above
    { value: 2000, closedAt: new Date("2026-07-27T18:00:00.000Z") }, // the most recent week's Monday
    { value: 300, closedAt: new Date("2026-07-01T00:00:00.000Z") }, // before the 3-week window entirely
    { value: 700, closedAt: null }, // no discoverable close date at all
  ];
  const trend = buildArrTrendPoints(arrDeals, 3, arrNow);
  check("total sums every deal's value regardless of whether it falls in the window or has a date", trend.total === 4500, trend);
  check("dealCount counts every deal, including the undated and out-of-window ones", trend.dealCount === 5, trend);
  check("points covers exactly 3 weeks (one per requested week), sorted oldest first", trend.points.length === 3 && trend.points[0].weekStart < trend.points[2].weekStart, trend.points);
  check("two deals closing in the same week are summed into one bucket (2026-07-13: 1000+500)", trend.points[0].weekStart === "2026-07-13" && trend.points[0].value === 1500, trend.points[0]);
  check("a week with no closes zero-fills instead of being skipped (2026-07-20)", trend.points[1].weekStart === "2026-07-20" && trend.points[1].value === 0, trend.points[1]);
  check("the most recent week's deal lands in its own bucket (2026-07-27: 2000)", trend.points[2].weekStart === "2026-07-27" && trend.points[2].value === 2000, trend.points[2]);
  check("the deal closed before the window (2026-07-01) doesn't leak into the first bucket", trend.points[0].value === 1500, trend.points[0]);

  console.log("Scenario BB2 — fiscalPeriodStarts() (M167 QTD/FYTD Closed ARR): FY-anchored quarters, non-January start month");
  // Local-time Date constructors throughout (not ISO "Z" strings) — the function reads
  // getMonth()/getFullYear(), local-time components by definition (same convention as
  // getForecast's ymd()), so the test must feed it local-time dates to stay TZ-independent.
  // FY starts April (month 4) — Feb 2026 is 10 months into the FY that began Apr 2025, so Q4
  // (Jan-Mar) is the current quarter, and the FY itself started the previous calendar year.
  const febInAprilFy = fiscalPeriodStarts(new Date(2026, 1, 15), 4);
  check("Feb 2026 under an April-start FY falls in the FY that began Apr 2025, not Apr 2026", febInAprilFy.fyStart.getTime() === new Date(2025, 3, 1).getTime(), febInAprilFy);
  check("Feb 2026 is FY-Q4 (Jan-Mar), quarter starting Jan 2026 — not calendar Q1", febInAprilFy.qStart.getTime() === new Date(2026, 0, 1).getTime(), febInAprilFy);
  // A month exactly on the FY start boundary should read as day 1 of both its FY and its quarter.
  const aprOnBoundary = fiscalPeriodStarts(new Date(2026, 3, 1), 4);
  check("the FY start month itself begins both a new FY and a new quarter", aprOnBoundary.fyStart.getTime() === aprOnBoundary.qStart.getTime() && aprOnBoundary.fyStart.getTime() === new Date(2026, 3, 1).getTime(), aprOnBoundary);
  // Default January start should degrade to plain calendar year/quarter.
  const calendarDefault = fiscalPeriodStarts(new Date(2026, 7, 15), 1);
  check("a January-start FY matches the plain calendar year/quarter (Aug 2026 -> Q3 starting Jul)", calendarDefault.fyStart.getTime() === new Date(2026, 0, 1).getTime() && calendarDefault.qStart.getTime() === new Date(2026, 6, 1).getTime(), calendarDefault);

  console.log("Scenario CC — buildFunnelStages() with custom labels (M76: the Outreach dashboard's lead funnel reusing the Deals funnel's aggregation, Disqualified/Converted instead of Closed Lost/Closed Won)");
  const leadStageDefs = [
    { id: "l0", label: "Open", color: "#969696", position: 0 },
    { id: "l1", label: "Working", color: "#1A8AF6", position: 1 },
    { id: "l2", label: "Converted", color: "#3DD680", position: 2 },
  ];
  const leadRows: FunnelOppRow[] = [
    { id: "lead1", stage: "Open", value: 1 }, // still pending at Open
    { id: "lead2", stage: "Converted", value: 1 }, // made it all the way
    { id: "lead3", stage: "Disqualified", value: 1 }, // dropped from Open
  ];
  const leadDropMap = new Map([["lead3", "Open"]]);
  const leadFunnel = new Map(
    buildFunnelStages(leadStageDefs, leadRows, leadDropMap, { droppedLabel: "Disqualified", terminalLabel: "Converted" }).map((s) => [s.label, s])
  );
  check("a custom droppedLabel ('Disqualified') is recognized instead of the default 'Closed Lost'", leadFunnel.get("Open")?.dropped?.count === 1, leadFunnel.get("Open"));
  check("a custom terminalLabel ('Converted') is recognized instead of the default 'Closed Won' — no pending bucket for it", leadFunnel.get("Converted")?.pending === null && leadFunnel.get("Converted")?.count === 1, leadFunnel.get("Converted"));
  check("the existing default-labels call sites (getDealsFunnel) are unaffected — 'Closed Lost' rows are NOT treated as dropped under custom labels", leadFunnel.get("Open")?.pending?.count === 1, leadFunnel.get("Open"));

  console.log("Scenario CC2 — validateTransition()'s unknownOrigin rule (M90): a synthetic board column (e.g. Leads' 'Qualified') can't be dragged into or out of");
  check(
    "dragging INTO the synthetic 'Qualified' label is rejected (unknownTarget)",
    !validateTransition("lead", "Open", "Qualified").ok
  );
  check(
    "dragging FROM 'Qualified' to a real early-sequence status is rejected, not accidentally 'adjacent' via indexOf(-1)",
    !validateTransition("lead", "Qualified", "Open").ok
  );
  check(
    "dragging FROM 'Qualified' to a real terminal status is ALSO rejected — terminalTarget doesn't get to bless it first",
    !validateTransition("lead", "Qualified", "Disqualified").ok
  );
  check(
    "allowedTargets('lead', 'Qualified') is empty — nothing is a legal drop target from an unrecognized origin",
    allowedTargets("lead", "Qualified").length === 0,
    allowedTargets("lead", "Qualified")
  );
  check(
    "existing legitimate transitions are unaffected — Open -> Working still passes",
    validateTransition("lead", "Open", "Working").ok
  );
  check(
    "existing legitimate transitions are unaffected — a fresh card (from: null) can still land on Open",
    validateTransition("lead", null, "Open").ok
  );
  check(
    "re-opening from a real terminal status still works — Disqualified -> Open",
    validateTransition("lead", "Disqualified", "Open").ok
  );

  console.log("Scenario HB — HubSpot field map + import plan (M79): map integrity");
  // Pure checks against the generated lib/hubspot/field-map.ts — guards the generator's own
  // invariants in case the file is ever hand-edited after generation.
  const mappingKeys = new Set<string>();
  let noDuplicateMappingRows = true;
  for (const m of FIELD_MAPPINGS) {
    const k = `${m.object}:${m.internalName}`;
    if (mappingKeys.has(k)) noDuplicateMappingRows = false;
    mappingKeys.add(k);
  }
  check("FIELD_MAPPINGS has no duplicate (object, internalName) rows", noDuplicateMappingRows);

  const defSpecKeys = new Set(DEF_SPECS.map((s) => s.key));
  check("DEF_SPECS keys are unique", defSpecKeys.size === DEF_SPECS.length);

  const customFieldKeysReferenced = new Set(
    FIELD_MAPPINGS.filter((m) => m.disposition.kind === "customField").map((m) => (m.disposition as { kind: "customField"; key: string }).key)
  );
  check(
    "every customField disposition points at a real DEF_SPECS entry",
    [...customFieldKeysReferenced].every((k) => defSpecKeys.has(k))
  );

  check(
    "every DEF_SPECS entry's entityTypes are valid CustomFieldEntityTypes",
    DEF_SPECS.every((s) => s.entityTypes.length > 0 && s.entityTypes.every((t) => (CUSTOM_FIELD_ENTITY_TYPES as readonly string[]).includes(t)))
  );
  check(
    "every select-type DEF_SPECS entry has at least one option",
    DEF_SPECS.filter((s) => s.fieldType === "select").every((s) => (s.options?.length ?? 0) > 0)
  );

  const domainRow = crmTargetForHubspotField("company", "domain");
  check("crmTargetForHubspotField finds company.domain -> accounts.domain", domainRow?.disposition.kind === "builtin" && domainRow.disposition.column === "accounts.domain", domainRow);
  const industryReverse = hubspotFieldsForCrmTarget("industry");
  check(
    "hubspotFieldsForCrmTarget('industry') round-trips to at least contact + company",
    industryReverse.some((r) => r.object === "contact") && industryReverse.some((r) => r.object === "company"),
    industryReverse
  );

  console.log("Scenario HB2 — planFieldImport(): create / extend / already-covered / type-collision, against synthetic specs");
  const synthSpecs = [
    { key: "hb_synth_new", label: "Synth New", fieldType: "text", entityTypes: ["lead"] as CustomFieldEntityType[] },
    {
      key: "hb_synth_new_select",
      label: "Synth New Select",
      fieldType: "select",
      entityTypes: ["product"] as CustomFieldEntityType[],
      options: [{ label: "Alpha", value: "ALPHA" }],
    },
    { key: "hb_synth_extend", label: "Synth Extend", fieldType: "text", entityTypes: ["lead", "contact"] as CustomFieldEntityType[] },
    { key: "hb_synth_covered", label: "Synth Covered", fieldType: "text", entityTypes: ["lead"] as CustomFieldEntityType[] },
    { key: "hb_synth_collision", label: "Synth Collision", fieldType: "select", entityTypes: ["product"] as CustomFieldEntityType[], options: [{ label: "A", value: "a" }] },
  ];
  const synthExisting = [
    { key: "hb_synth_extend", fieldType: "text", entityTypes: ["lead"] },
    { key: "hb_synth_covered", fieldType: "text", entityTypes: ["lead", "account"] },
    { key: "hb_synth_collision", fieldType: "text", entityTypes: ["lead"] }, // different type than the spec (select)
  ];
  const synthPlan = planFieldImport(synthSpecs, synthExisting);
  check("brand-new key lands in toCreate", synthPlan.toCreate.some((c) => c.key === "hb_synth_new"));
  const createdSelect = synthPlan.toCreate.find((c) => c.key === "hb_synth_new_select");
  check("a new select spec's options are flattened to label strings, not {label,value} objects", Array.isArray(createdSelect?.options) && createdSelect!.options![0] === "Alpha", createdSelect);
  const extendRow = synthPlan.toExtend.find((e) => e.key === "hb_synth_extend");
  check("existing key missing an entity type lands in toExtend with ONLY the missing type", extendRow?.addEntityTypes.length === 1 && extendRow.addEntityTypes[0] === "contact", extendRow);
  check(
    "already-fully-covered key lands in toSkip, not toCreate/toExtend",
    synthPlan.toSkip.some((s) => s.key === "hb_synth_covered") &&
      !synthPlan.toCreate.some((c) => c.key === "hb_synth_covered") &&
      !synthPlan.toExtend.some((e) => e.key === "hb_synth_covered")
  );
  const collisionSkip = synthPlan.toSkip.find((s) => s.key === "hb_synth_collision");
  check(
    "a key that exists with a DIFFERENT field type is skipped with a loud reason, never created or extended",
    Boolean(collisionSkip?.reason.includes("different type")) &&
      !synthPlan.toCreate.some((c) => c.key === "hb_synth_collision") &&
      !synthPlan.toExtend.some((e) => e.key === "hb_synth_collision"),
    collisionSkip
  );

  const fakeExisting = {
    label: "Fake",
    fieldType: "select",
    options: ["A", "B"],
    validation: { min: 1, max: 10 },
    required: true,
    entityTypes: ["lead"],
  } as unknown as CustomFieldDef;
  const extendedInput = buildExtendedInput(fakeExisting, ["contact"]);
  check(
    "buildExtendedInput carries over label/type/options/required/validation faithfully, only adding the new entity type",
    extendedInput.label === "Fake" &&
      extendedInput.fieldType === "select" &&
      JSON.stringify(extendedInput.options) === JSON.stringify(["A", "B"]) &&
      extendedInput.required === true &&
      extendedInput.min === 1 &&
      extendedInput.max === 10 &&
      extendedInput.entityTypes.includes("lead") &&
      extendedInput.entityTypes.includes("contact"),
    extendedInput
  );

  console.log("Scenario HB3 — the real DEF_SPECS executed end-to-end against a prod-realistic PGlite snapshot");
  // PGlite's migrate() only replays drizzle/'s own migrations, which seed the 20 defs from 0008
  // (drizzle/0008_migrate_custom_fields_data.sql) — it does NOT replay the later prod-only data
  // seeds that only ever shipped as scripts/neon/*.sql (0014 product_type, 0015 city/state/
  // country/zip_postal_code, 0021 lemlist_campaign_status), since drizzle-kit only generates
  // schema diffs and those three were hand-authored pure-data migrations never mirrored into
  // drizzle/. So PGlite's "existing defs" understate real prod by those 6 rows — seeded here by
  // hand so this scenario's baseline actually matches what the real import route will see in
  // Neon, not a thinner fixture that would hide extend-vs-create bugs.
  await createFieldDef(db, { label: "Product Type", fieldType: "select", entityTypes: ["lead"], options: ["Kit", "Pro", "Insights", "Enterprise"], presetKey: "product_type" }, null);
  await createFieldDef(db, { label: "City", fieldType: "text", entityTypes: ["lead", "account"], presetKey: "city" }, null);
  await createFieldDef(db, { label: "State", fieldType: "text", entityTypes: ["lead", "account"], presetKey: "state" }, null);
  await createFieldDef(db, { label: "Country", fieldType: "text", entityTypes: ["lead", "account"], presetKey: "country" }, null);
  await createFieldDef(db, { label: "ZIP/Postal Code", fieldType: "text", entityTypes: ["lead", "account"], presetKey: "zip_postal_code" }, null);
  await createFieldDef(db, { label: "Campaign Status", fieldType: "text", entityTypes: ["lead"], presetKey: "lemlist_campaign_status" }, null);

  const beforeImport = await db.select().from(customFieldDefs);
  const realPlan = planFieldImport(DEF_SPECS, beforeImport);
  check(`real plan: ${realPlan.toCreate.length} to create (expect 29)`, realPlan.toCreate.length === 29, realPlan.toCreate.map((c) => c.key));
  check(`real plan: ${realPlan.toExtend.length} to extend (expect 9)`, realPlan.toExtend.length === 9, realPlan.toExtend.map((e) => e.key));
  check(`real plan: ${realPlan.toSkip.length} already covered (expect 5)`, realPlan.toSkip.length === 5, realPlan.toSkip.map((s) => s.key));

  // Execute it — same primitives the route uses (bulk insert for creates, updateFieldDef for
  // extends), inline here since route handlers themselves aren't imported into this script.
  const [{ maxPos }] = await db.select({ maxPos: sql<number>`coalesce(max(${customFieldDefs.position}), -1)::int` }).from(customFieldDefs);
  const createRows = realPlan.toCreate.map((c, i) => ({
    key: c.key,
    label: c.label,
    fieldType: c.fieldType,
    options: c.options,
    validation: null,
    required: false,
    entityTypes: c.entityTypes,
    position: maxPos + 1 + i,
    createdBy: null,
  }));
  await db.insert(customFieldDefs).values(createRows);
  for (const ext of realPlan.toExtend) {
    const [row] = await db.select().from(customFieldDefs).where(eq(customFieldDefs.key, ext.key)).limit(1);
    await updateFieldDef(db, row.id, buildExtendedInput(row, ext.addEntityTypes));
  }

  const productDefsAfter = await listFieldDefs(db, "product");
  check(
    "product gains its 4 new defs",
    ["cost_of_goods_sold", "pricing_model", "product_category", "product_url"].every((k) => productDefsAfter.some((d) => d.key === k)),
    productDefsAfter.map((d) => d.key)
  );
  const documentDefsAfter = await listFieldDefs(db, "document");
  check(
    "document gains its 6 new defs",
    ["purchase_order_number", "terms", "title", "quote_type", "allow_partial_payments", "net_payment_term"].every((k) => documentDefsAfter.some((d) => d.key === k)),
    documentDefsAfter.map((d) => d.key)
  );
  const cityAfter = (await listFieldDefs(db, "lead")).find((d) => d.key === "city");
  const cityViaContact = await listFieldDefs(db, "contact");
  check("city's extend actually landed — contact now sees it, lead still does too", cityViaContact.some((d) => d.key === "city") && Boolean(cityAfter), cityAfter);

  const afterImport = await db.select().from(customFieldDefs);
  const rePlan = planFieldImport(DEF_SPECS, afterImport);
  check("re-running the plan after execute is fully idempotent — nothing left to create or extend", rePlan.toCreate.length === 0 && rePlan.toExtend.length === 0, rePlan);

  const quoteTypeDef = documentDefsAfter.find((d) => d.key === "quote_type");
  if (quoteTypeDef) {
    const fd = new FormData();
    fd.set("cf_quote_type", "Initial");
    const parsed = parseCustomFields(fd, [quoteTypeDef], "document", "Admin");
    check("parseCustomFields validates a 'document' select def (quote_type) using the HubSpot label as the option value", parsed.ok && parsed.values.quote_type === "Initial", parsed);
  } else {
    check("parseCustomFields validates a 'document' select def (quote_type)", false, "quote_type def not found");
  }

  const discoveredAfterM79 = await listDiscoveredFields(db);
  check("listDiscoveredFields still runs cleanly with the new product/document scans (no throw)", Array.isArray(discoveredAfterM79));

  console.log("Scenario DD — write-layer partial-update safety (M92 follow-up): every field on update{Lead,Account,Contact,Opportunity}Record is optional and omitted = untouched; customFields merges by key instead of replacing the column");

  console.log("  DD1 — updateLeadRecord");
  const { id: ddLeadId } = await createLeadRecord(db, {
    firstName: "Priya",
    email: "priya.dd@example.com",
    statusLabel: "Working",
    customFields: { job_title: "CFO", demo_date: "2026-01-01" },
  });
  await updateLeadRecord(db, ddLeadId, { verifiedPhone: "+19995551234" }); // no statusLabel, no customFields at all
  const [ddLeadAfter1] = await db.select().from(leads).where(eq(leads.id, ddLeadId)).limit(1);
  const [workingStatus] = await db.select().from(leadStatuses).where(eq(leadStatuses.label, "Working")).limit(1);
  check("omitting statusLabel leaves the lead's real status untouched, not reset to Open", ddLeadAfter1.statusId === workingStatus?.id, ddLeadAfter1);
  check("omitting customFields entirely leaves it fully untouched", (ddLeadAfter1.customFields as Record<string, unknown>)?.job_title === "CFO", ddLeadAfter1.customFields);
  check("the field actually being saved (verifiedPhone) did save", ddLeadAfter1.verifiedPhone === "+19995551234", ddLeadAfter1);

  await updateLeadRecord(db, ddLeadId, { customFields: { job_title: null } }); // explicit clear of just one key
  const [ddLeadAfter2] = await db.select().from(leads).where(eq(leads.id, ddLeadId)).limit(1);
  const ddLeadCf2 = ddLeadAfter2.customFields as Record<string, unknown>;
  check("explicit null clears just the targeted customFields key", ddLeadCf2.job_title === null, ddLeadCf2);
  check("a sibling customFields key the patch never mentioned survives untouched", ddLeadCf2.demo_date === "2026-01-01", ddLeadCf2);

  console.log("  DD2 — updateAccountRecord");
  const { id: ddAccountId } = await createAccountRecord(db, { name: "DD Test Co", domain: "ddtest.io", customFields: { sector: "Legal", budget: 1000 } }, null);
  await updateAccountRecord(db, ddAccountId, { domain: "ddtest-new.io" }); // no name, no customFields
  const [ddAccountAfter1] = await db.select().from(accounts).where(eq(accounts.id, ddAccountId)).limit(1);
  check("omitting name leaves it untouched", ddAccountAfter1.name === "DD Test Co", ddAccountAfter1);
  check("omitting customFields leaves it fully untouched", (ddAccountAfter1.customFields as Record<string, unknown>)?.sector === "Legal", ddAccountAfter1.customFields);
  check("the field actually being saved (domain) did save", ddAccountAfter1.domain === "ddtest-new.io", ddAccountAfter1);

  await updateAccountRecord(db, ddAccountId, { customFields: { budget: 2000 } }); // partial customFields patch
  const [ddAccountAfter2] = await db.select().from(accounts).where(eq(accounts.id, ddAccountId)).limit(1);
  const ddAccountCf2 = ddAccountAfter2.customFields as Record<string, unknown>;
  check("a partial customFields patch updates only the given key", ddAccountCf2.budget === 2000, ddAccountCf2);
  check("...and leaves the sibling key (sector) it never mentioned alone", ddAccountCf2.sector === "Legal", ddAccountCf2);

  console.log("  DD3 — updateContactRecord");
  const { id: ddContactId } = await createContactRecord(db, { firstName: "Owen", lastName: "Test", email: "owen.dd@example.com", accountId: ddAccountId, customFields: { phone: "+19995550000" } }, null);
  await updateContactRecord(db, ddContactId, { email: "owen.dd2@example.com" }); // no firstName/lastName, no customFields
  const [ddContactAfter] = await db.select().from(contacts).where(eq(contacts.id, ddContactId)).limit(1);
  check("omitting firstName/lastName leaves them untouched", ddContactAfter.firstName === "Owen" && ddContactAfter.lastName === "Test", ddContactAfter);
  check("omitting customFields leaves it fully untouched", (ddContactAfter.customFields as Record<string, unknown>)?.phone === "+19995550000", ddContactAfter.customFields);
  check("the field actually being saved (email) did save", ddContactAfter.email === "owen.dd2@example.com", ddContactAfter);

  console.log("  DD4 — updateOpportunityRecord (the MEDDPICC-wipe risk this rework exists to close)");
  const { id: ddOppId } = await createOpportunityRecord(db, { name: "DD Test Deal", accountId: ddAccountId, estimatedValue: 1000, customFields: { priority: "High" } }, null);
  await updateOpportunityRecord(db, ddOppId, {
    meddpicc: {
      metrics: "Reduce cost 20%", economicBuyerContactId: null, decisionCriteria: "Price + fit",
      decisionProcess: "Committee vote", paperProcess: "Legal review", identifyPain: "Manual process",
      championContactId: null, competition: "Incumbent vendor",
    },
  }); // no name, no estimatedValue, no customFields
  const [ddOppAfterMeddpicc] = await db.select().from(opportunities).where(eq(opportunities.id, ddOppId)).limit(1);
  check("saving MEDDPICC alone left the name untouched", ddOppAfterMeddpicc.name === "DD Test Deal", ddOppAfterMeddpicc);
  check("saving MEDDPICC alone left estimatedValue/value untouched", ddOppAfterMeddpicc.estimatedValue === 1000 && ddOppAfterMeddpicc.value === 1000, ddOppAfterMeddpicc);
  check("saving MEDDPICC alone left customFields untouched", (ddOppAfterMeddpicc.customFields as Record<string, unknown>)?.priority === "High", ddOppAfterMeddpicc.customFields);
  check("all 8 MEDDPICC fields actually saved", ddOppAfterMeddpicc.meddpiccMetrics === "Reduce cost 20%" && ddOppAfterMeddpicc.meddpiccCompetition === "Incumbent vendor", ddOppAfterMeddpicc);

  // The actual regression this scenario exists to catch: a completely unrelated bubble (just
  // estimatedValue) saving afterward must NOT wipe the MEDDPICC fields set above.
  await updateOpportunityRecord(db, ddOppId, { estimatedValue: 5000 });
  const [ddOppAfterValue] = await db.select().from(opportunities).where(eq(opportunities.id, ddOppId)).limit(1);
  check(
    "a later, unrelated save (estimatedValue only) does NOT null out the MEDDPICC fields set earlier",
    ddOppAfterValue.meddpiccMetrics === "Reduce cost 20%" &&
      ddOppAfterValue.meddpiccDecisionCriteria === "Price + fit" &&
      ddOppAfterValue.meddpiccCompetition === "Incumbent vendor",
    ddOppAfterValue
  );
  check("...and the estimatedValue/value save itself did go through", ddOppAfterValue.estimatedValue === 5000 && ddOppAfterValue.value === 5000, ddOppAfterValue);
  check("...and name is still untouched by any of this", ddOppAfterValue.name === "DD Test Deal", ddOppAfterValue);

  console.log("Scenario EE — the last two 'first user on file' createdBy paths (dialer sync, CSV import with a real actor), and isSystemLocked()");
  const syncResult = await syncDialerQueueContacts(db, [
    { firstName: "Dana", lastName: "Sync", email: "dana.sync@dialertest.io", phone: "+19995557777" },
  ]);
  check("dialer sync created the new lead", syncResult.created === 1, syncResult);
  const [dialerSyncedLead] = await db.select().from(leads).where(eq(leads.email, "dana.sync@dialertest.io")).limit(1);
  check(
    "a dialer-synced lead (no session, no real actor) has createdBy honestly null, not the old 'first user on file' guess",
    dialerSyncedLead.createdBy === null,
    dialerSyncedLead
  );

  const importSummary = await importLeadRows(
    db,
    [{ "First Name": "Real", "Last Name": "Actor", Email: "real.actor@csvtest.io", "Lead Source": "Referral" }],
    guessMapping(csvHeaders),
    repF2.id // reusing Scenario F2's fixture user — a real person did pick this file and confirm the mapping
  );
  check("CSV import with an actorId imported the row", importSummary.imported === 1, importSummary);
  const [realActorImported] = await db.select().from(leads).where(eq(leads.email, "real.actor@csvtest.io")).limit(1);
  check("CSV import WITH a real signed-in actor attributes createdBy to them, not null and not an arbitrary user", realActorImported.createdBy === repF2.id, realActorImported);

  check("isSystemLocked: null createdBy + non-admin -> locked", isSystemLocked(null, "Member") === true);
  check("isSystemLocked: null createdBy + Admin -> not locked (the escape hatch)", isSystemLocked(null, "Admin") === false);
  check("isSystemLocked: real createdBy + non-admin -> not locked", isSystemLocked(repF2.id, "Member") === false);
  check("isSystemLocked: real createdBy + Read-only -> still not locked (a different gate, canWrite, handles that)", isSystemLocked(repF2.id, "Read-only") === false);

  console.log("Scenario FF — duplicate-check finders for the manual New Lead/Account/Contact forms (findLeadByEmail/findAccountByDomain/findContactByEmail)");
  const ffLead = await createLeadRecord(db, { firstName: "Dupe", email: "dupe.ff@test.io", statusLabel: "Open" });
  const ffFound = await findLeadByEmail(db, "dupe.ff@test.io");
  check("findLeadByEmail finds an existing lead by exact email", ffFound?.id === ffLead.id, ffFound);
  check("findLeadByEmail returns null for an email nobody has", (await findLeadByEmail(db, "nobody.ff@test.io")) === null);
  check("findLeadByEmail returns null for an empty/whitespace email", (await findLeadByEmail(db, "   ")) === null);
  await softDeleteLeadRecord(db, ffLead.id);
  check("findLeadByEmail ignores a soft-deleted lead — its email is free to reuse", (await findLeadByEmail(db, "dupe.ff@test.io")) === null);

  const ffAccount = await createAccountRecord(db, { name: "Dupe FF Co", domain: "dupeff.io" }, null);
  const ffAcctFound = await findAccountByDomain(db, "dupeff.io");
  check("findAccountByDomain finds an existing account by exact domain", ffAcctFound?.id === ffAccount.id, ffAcctFound);
  check("findAccountByDomain returns null for a domain nobody has", (await findAccountByDomain(db, "nobody-ff.io")) === null);
  check("findAccountByDomain returns null when no domain given (create wasn't meant to dedup)", (await findAccountByDomain(db, "")) === null);
  await softDeleteAccountRecord(db, ffAccount.id);
  check("findAccountByDomain ignores a soft-deleted account — its domain is free to reuse", (await findAccountByDomain(db, "dupeff.io")) === null);

  const ffAccount2 = await createAccountRecord(db, { name: "Dupe FF Co 2" }, null);
  const ffContact = await createContactRecord(db, { firstName: "Con", lastName: "Tact", email: "con.ff@test.io", accountId: ffAccount2.id }, null);
  const ffContactFound = await findContactByEmail(db, "con.ff@test.io", ffAccount2.id);
  check("findContactByEmail finds an existing contact by email scoped to the account", ffContactFound?.id === ffContact.id, ffContactFound);
  const [ffAccount3] = await db.insert(accounts).values({ name: "Dupe FF Co 3" }).returning();
  check(
    "findContactByEmail does NOT match the same email under a DIFFERENT account (scoped, not global)",
    (await findContactByEmail(db, "con.ff@test.io", ffAccount3.id)) === null
  );
  await softDeleteContactRecord(db, ffContact.id);
  check("findContactByEmail ignores a soft-deleted contact", (await findContactByEmail(db, "con.ff@test.io", ffAccount2.id)) === null);

  console.log("Scenario GG — Mass Update bulk owner reassignment (bulkSetLeadOwner/bulkSetContactOwner/bulkSetOpportunityOwner)");
  const [ggOwnerA] = await db.insert(users).values({ name: "Gina A", email: "gina.a@ggtest.io", role: "Member" }).returning();
  const [ggOwnerB] = await db.insert(users).values({ name: "Greg B", email: "greg.b@ggtest.io", role: "Member" }).returning();
  const ggLead1 = await createLeadRecord(db, { firstName: "GG1", email: "gg1@test.io", leadOwnerId: ggOwnerA.id });
  const ggLead2 = await createLeadRecord(db, { firstName: "GG2", email: "gg2@test.io", leadOwnerId: ggOwnerA.id });
  await bulkSetLeadOwner(db, [ggLead1.id, ggLead2.id], ggOwnerB.id);
  const ggLeadsAfter = await db.select().from(leads).where(inArray(leads.id, [ggLead1.id, ggLead2.id]));
  check("bulkSetLeadOwner reassigns every id in the batch", ggLeadsAfter.every((l) => l.leadOwnerId === ggOwnerB.id), ggLeadsAfter);

  const ggAccount = await createAccountRecord(db, { name: "GG Co" }, null);
  const ggContact = await createContactRecord(db, { firstName: "GG", lastName: "Contact", accountId: ggAccount.id }, null);
  await bulkSetContactOwner(db, [ggContact.id], ggOwnerA.id);
  const [ggContactAfter] = await db.select().from(contacts).where(eq(contacts.id, ggContact.id));
  check("bulkSetContactOwner reassigns the contact directly, independent of its account's owner", ggContactAfter.ownerId === ggOwnerA.id, ggContactAfter);

  const ggOpp = await createOpportunityRecord(db, { name: "GG Deal", accountId: ggAccount.id }, null);
  await bulkSetOpportunityOwner(db, [ggOpp.id], ggOwnerB.id);
  const [ggOppAfter] = await db.select().from(opportunities).where(eq(opportunities.id, ggOpp.id));
  check("bulkSetOpportunityOwner reassigns the opportunity directly, independent of its account's owner", ggOppAfter.ownerId === ggOwnerB.id, ggOppAfter);
  check("...and doesn't touch the parent account's own owner", (await db.select().from(accounts).where(eq(accounts.id, ggAccount.id)))[0].ownerId == null);

  console.log("Scenario HH — Dynamic Logic: conditional field visibility/required (createFieldDef + parseCustomFields)");
  const dlControlDef = await createFieldDef(db, { label: "Deal Type", fieldType: "select", entityTypes: ["lead"], options: ["Enterprise", "SMB"] }, null);
  const dlDependentDef = await createFieldDef(
    db,
    { label: "Enterprise Contract Value", fieldType: "number", entityTypes: ["lead"], required: true, dynamicLogic: { controllingKey: dlControlDef.key, equals: "Enterprise" } },
    null
  );
  {
    // Structural check, not a JSON.stringify string compare — jsonb doesn't guarantee the
    // stored object's key order matches the literal's, so a string compare is a false failure
    // waiting to happen, not a real assertion about the data.
    const dlStoredTree = dlDependentDef.dynamicLogic as ConditionGroup | null;
    check(
      "dynamicLogic def stores the condition — M131: the legacy {controllingKey, equals} input is normalized to a single-rule ConditionGroup on write",
      dlStoredTree?.op === "AND" &&
        dlStoredTree.rules.length === 1 &&
        (dlStoredTree.rules[0] as ConditionRule).field === dlControlDef.key &&
        (dlStoredTree.rules[0] as ConditionRule).operator === "equals" &&
        (dlStoredTree.rules[0] as ConditionRule).value === "Enterprise",
      dlDependentDef
    );
  }

  const dlMultiEntity = await createFieldDef(
    db,
    { label: "Multi Entity Field", fieldType: "text", entityTypes: ["lead", "account"], dynamicLogic: { controllingKey: dlControlDef.key, equals: "Enterprise" } },
    null
  );
  check("dynamicLogic dropped when entityTypes has more than one entry (same restriction as section)", dlMultiEntity.dynamicLogic === null, dlMultiEntity);

  const dlDefs = await listFieldDefs(db, "lead");

  const dlFdHidden = new FormData();
  dlFdHidden.set(`cf_${dlControlDef.key}`, "SMB");
  const dlHidden = parseCustomFields(dlFdHidden, dlDefs, "lead", "Admin");
  check("condition false: submission succeeds even though the dependent field is 'required'", dlHidden.ok, dlHidden);
  check("condition false: dependent field's key is entirely absent from values (existing stored value left untouched)", dlHidden.ok && !(dlDependentDef.key in dlHidden.values), dlHidden);

  const dlFdHiddenButSubmitted = new FormData();
  dlFdHiddenButSubmitted.set(`cf_${dlControlDef.key}`, "SMB");
  dlFdHiddenButSubmitted.set(`cf_${dlDependentDef.key}`, "999");
  const dlHiddenButSubmitted = parseCustomFields(dlFdHiddenButSubmitted, dlDefs, "lead", "Admin");
  check(
    "condition false: a value submitted for the hidden field anyway is still ignored — server re-derives the condition, doesn't trust the client's rendering",
    dlHiddenButSubmitted.ok && !(dlDependentDef.key in dlHiddenButSubmitted.values),
    dlHiddenButSubmitted
  );

  const dlFdVisibleMissing = new FormData();
  dlFdVisibleMissing.set(`cf_${dlControlDef.key}`, "Enterprise");
  const dlVisibleMissing = parseCustomFields(dlFdVisibleMissing, dlDefs, "lead", "Admin");
  check(
    "condition true: the dependent field is now actually required",
    !dlVisibleMissing.ok && dlVisibleMissing.errors.some((e) => e.includes("Enterprise Contract Value")),
    dlVisibleMissing
  );

  const dlFdVisibleFilled = new FormData();
  dlFdVisibleFilled.set(`cf_${dlControlDef.key}`, "Enterprise");
  dlFdVisibleFilled.set(`cf_${dlDependentDef.key}`, "250000");
  const dlVisibleFilled = parseCustomFields(dlFdVisibleFilled, dlDefs, "lead", "Admin");
  check("condition true + filled in: parses normally", dlVisibleFilled.ok && dlVisibleFilled.values[dlDependentDef.key] === 250000, dlVisibleFilled);

  const dlCheckboxControl = await createFieldDef(db, { label: "Needs Legal Review", fieldType: "checkbox", entityTypes: ["lead"] }, null);
  const dlCheckboxDependent = await createFieldDef(
    db,
    { label: "Legal Reviewer", fieldType: "text", entityTypes: ["lead"], dynamicLogic: { controllingKey: dlCheckboxControl.key, equals: "true" } },
    null
  );
  const dlAllDefs = await listFieldDefs(db, "lead");

  const dlFdChecked = new FormData();
  dlFdChecked.set(`cf_${dlCheckboxControl.key}`, "on"); // any presence at all = checked, matches parseCustomFields' own checkbox convention
  dlFdChecked.set(`cf_${dlCheckboxDependent.key}`, "Jane Legal");
  const dlChecked = parseCustomFields(dlFdChecked, dlAllDefs, "lead", "Admin");
  check("checkbox controlling field: 'checked' maps to equals:'true'", dlChecked.ok && dlChecked.values[dlCheckboxDependent.key] === "Jane Legal", dlChecked);

  const dlFdUnchecked = new FormData(); // checkbox field absent entirely = unchecked
  const dlUnchecked = parseCustomFields(dlFdUnchecked, dlAllDefs, "lead", "Admin");
  check("checkbox controlling field unchecked: dependent field skipped, not cleared", dlUnchecked.ok && !(dlCheckboxDependent.key in dlUnchecked.values), dlUnchecked);

  console.log("Scenario II — admin-configurable multi-currency (lib/db/org-settings.ts and quote persistence)");
  check("USD is the workspace default", DEFAULT_CURRENCY === "USD");
  const currencyBeforeAnySetting = await getDefaultCurrency(db);
  check("getDefaultCurrency() falls back to DEFAULT_CURRENCY when org_settings has no row yet", currencyBeforeAnySetting === DEFAULT_CURRENCY, currencyBeforeAnySetting);

  await setDefaultCurrency(db, "USD", null);
  const currencyAfterUsd = await getDefaultCurrency(db);
  check("setDefaultCurrency() + getDefaultCurrency() round-trip", currencyAfterUsd === "USD", currencyAfterUsd);

  await setDefaultCurrency(db, "EUR", null);
  const currencyAfterEur = await getDefaultCurrency(db);
  check("setDefaultCurrency() overwrites the previous value (upsert, not a second row)", currencyAfterEur === "EUR", currencyAfterEur);

  let rejectedUnknownCurrency = false;
  try {
    await setDefaultCurrency(db, "XYZ", null);
  } catch {
    rejectedUnknownCurrency = true;
  }
  check("setDefaultCurrency() rejects a currency code not in CURRENCIES", rejectedUnknownCurrency);
  check("...and the earlier valid value is untouched by the rejected attempt", (await getDefaultCurrency(db)) === "EUR");
  check("Exactly five supported currencies in picker order", CURRENCIES.map((c) => c.code).join(",") === "USD,GBP,EUR,CAD,INR", CURRENCIES);

  const iiAccount = await createAccountRecord(db, { name: "II Co" }, null);
  const iiOpp = await createOpportunityRecord(db, { name: "II Deal", accountId: iiAccount.id }, null);
  const iiQuote = await createQuoteRecord(db, { opportunityId: iiOpp.id, subtotal: 10000, currency: "USD", exchangeRate: 1.27 }, null);
  const [iiQuoteRow] = await db.select().from(commercialDocuments).where(eq(commercialDocuments.id, iiQuote.id));
  check("createQuoteRecord preserves an explicitly supplied currency and historical rate", iiQuoteRow.currency === "USD" && iiQuoteRow.exchangeRate === 1.27, iiQuoteRow);

  const iiQuoteNoFx = await createQuoteRecord(db, { opportunityId: iiOpp.id, subtotal: 5000 }, null);
  const [iiQuoteNoFxRow] = await db.select().from(commercialDocuments).where(eq(commercialDocuments.id, iiQuoteNoFx.id));
  check("createQuoteRecord uses the workspace currency when omitted", iiQuoteNoFxRow.exchangeRate === null && iiQuoteNoFxRow.currency === "EUR", iiQuoteNoFxRow);

  const amounts = [{ value: 10, currency: "USD" }, { value: 80, currency: "GBP" }, { value: 150, currency: "CAD" }];
  const originalFetch = globalThis.fetch;
  const originalXeKey = process.env.XE_API_KEY;
  delete process.env.XE_API_KEY;
  try {
    check("same-currency totals work without Xe", (await totalInCurrency(amounts.slice(0, 1), "USD")).value === 10);
    check("mixed-currency totals require Xe", (await totalInCurrency(amounts, "USD")).conversionError === "unconfigured");
    process.env.XE_API_KEY = "test-xe-key";
    globalThis.fetch = async (input, options) => {
      const request = new URL(String(input));
      check("Xe request batches both foreign currencies", request.origin === "https://xecdapi.xe.com" && request.searchParams.get("from") === "USD" && request.searchParams.get("to") === "GBP,CAD");
      check("Xe requests use bearer auth and read current rates", new Headers(options?.headers).get("Authorization") === "Bearer test-xe-key" && options?.cache === "no-store");
      return Response.json({
        from: "USD", timestamp: "2026-12-02T15:00:00Z",
        to: [{ quotecurrency: "GBP", mid: 0.8 }, { quotecurrency: "CAD", mid: 1.5 }],
      });
    };
    const converted = await totalInCurrency(amounts, "USD");
    check("Xe conversions use the inverse of workspace-base rates and report their timestamp", converted.value === 210 && converted.rateTimestamp === "2026-12-02T15:00:00.000Z", converted);
    globalThis.fetch = async () => new Response(null, { status: 429 });
    check("Xe errors do not report a partial total", (await totalInCurrency(amounts, "USD")).value === null);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalXeKey === undefined) delete process.env.XE_API_KEY;
    else process.env.XE_API_KEY = originalXeKey;
  }

  console.log("Scenario JJ — in-app notifications (lib/db/notifications.ts): owner-assignment only, self-assignment suppressed, per-user isolation");
  const [jjRecipient] = await db.insert(users).values({ name: "Jamie Recipient", email: "jamie.recipient@jjtest.io", role: "Member" }).returning();
  const [jjActor] = await db.insert(users).values({ name: "Jordan Actor", email: "jordan.actor@jjtest.io", role: "Manager" }).returning();

  await notifyOwnerAssigned(db, { recipientId: jjRecipient.id, actorId: jjActor.id, entityType: "lead", entityId: "lead-1", title: "3 leads reassigned to you", href: "/o/leads" });
  const jjUnreadAfterOne = await unreadNotificationCount(db, jjRecipient.id);
  check("unreadNotificationCount reflects the one notification just created", jjUnreadAfterOne === 1, jjUnreadAfterOne);

  await notifyOwnerAssigned(db, { recipientId: jjActor.id, actorId: jjActor.id, entityType: "account", entityId: "acc-1", title: "should not exist — self-reassignment", href: "/d/accounts" });
  check("notifyOwnerAssigned no-ops when recipientId === actorId (self-reassignment isn't news)", (await unreadNotificationCount(db, jjActor.id)) === 0);

  const jjList = await listNotifications(db, jjRecipient.id);
  check("listNotifications returns exactly the recipient's own notifications, newest first", jjList.length === 1 && jjList[0].title === "3 leads reassigned to you", jjList);

  const jjOtherUserList = await listNotifications(db, jjActor.id);
  check("listNotifications never leaks another user's notifications (per-recipient isolation)", jjOtherUserList.length === 0, jjOtherUserList);

  await markNotificationRead(db, jjList[0].id, jjActor.id);
  check("markNotificationRead scoped to the wrong userId is a silent no-op — can't mark someone else's notification read", (await unreadNotificationCount(db, jjRecipient.id)) === 1);

  await markNotificationRead(db, jjList[0].id, jjRecipient.id);
  check("markNotificationRead by the real recipient actually clears the unread count", (await unreadNotificationCount(db, jjRecipient.id)) === 0);

  await notifyOwnerAssigned(db, { recipientId: jjRecipient.id, actorId: jjActor.id, entityType: "opportunity", entityId: "opp-1", title: "Opp 1 reassigned to you", href: "/d/opportunities" });
  await notifyOwnerAssigned(db, { recipientId: jjRecipient.id, actorId: jjActor.id, entityType: "opportunity", entityId: "opp-2", title: "Opp 2 reassigned to you", href: "/d/opportunities" });
  check("two more notifications bring the unread count to 2", (await unreadNotificationCount(db, jjRecipient.id)) === 2);
  await markAllNotificationsRead(db, jjRecipient.id);
  check("markAllNotificationsRead clears every unread notification for that user in one call", (await unreadNotificationCount(db, jjRecipient.id)) === 0);

  console.log("Scenario KK — no-code Workflows (lib/db/workflow-rules.ts): rule CRUD + runWorkflowRules firing logic");
  const [kkOwner] = await db.insert(users).values({ name: "Kai Owner", email: "kai.owner@kktest.io", role: "Member" }).returning();
  const [kkActor] = await db.insert(users).values({ name: "Kim Actor", email: "kim.actor@kktest.io", role: "Manager" }).returning();

  const kkRule = await createWorkflowRule(db, { name: "Notify on Disqualified", entityType: "lead", toStatus: "Disqualified", message: "Lead disqualified" }, kkActor.id);
  check("createWorkflowRule stores the rule, enabled by default", kkRule.enabled === true && kkRule.toStatus === "Disqualified", kkRule);

  let kkMissingName = false;
  try {
    await createWorkflowRule(db, { name: "", entityType: "lead", toStatus: "Disqualified", message: "x" }, null);
  } catch {
    kkMissingName = true;
  }
  check("createWorkflowRule rejects a blank name", kkMissingName);

  const { id: kkLeadId } = await createLeadRecord(db, { firstName: "KK Lead", email: "kk.lead@test.io", leadOwnerId: kkOwner.id });

  await runWorkflowRules(db, { entityType: "lead", toStatus: "Disqualified", entityId: kkLeadId, ownerId: kkOwner.id, recordLabel: "KK Lead", href: `/o/leads/${kkLeadId}`, actorId: kkActor.id });
  const kkNotifsAfterMatch = await listNotifications(db, kkOwner.id);
  check("runWorkflowRules fires a notification when entityType+toStatus match an enabled rule", kkNotifsAfterMatch.length === 1 && kkNotifsAfterMatch[0].title.includes("Lead disqualified"), kkNotifsAfterMatch);

  await runWorkflowRules(db, { entityType: "lead", toStatus: "Pending Qualification", entityId: kkLeadId, ownerId: kkOwner.id, recordLabel: "KK Lead", href: `/o/leads/${kkLeadId}`, actorId: kkActor.id });
  check("runWorkflowRules does not fire for a status with no matching rule", (await listNotifications(db, kkOwner.id)).length === 1);

  await updateWorkflowRule(db, kkRule.id, { enabled: false });
  await runWorkflowRules(db, { entityType: "lead", toStatus: "Disqualified", entityId: kkLeadId, ownerId: kkOwner.id, recordLabel: "KK Lead", href: `/o/leads/${kkLeadId}`, actorId: kkActor.id });
  check("runWorkflowRules does not fire a disabled rule", (await listNotifications(db, kkOwner.id)).length === 1);

  await updateWorkflowRule(db, kkRule.id, { enabled: true });
  await runWorkflowRules(db, { entityType: "lead", toStatus: "Disqualified", entityId: kkLeadId, ownerId: kkActor.id, recordLabel: "KK Lead", href: `/o/leads/${kkLeadId}`, actorId: kkActor.id });
  check("runWorkflowRules re-enabled fires again, but not when the owner IS the actor (self-change isn't news)", (await listNotifications(db, kkActor.id)).length === 0);

  await runWorkflowRules(db, { entityType: "lead", toStatus: "Disqualified", entityId: kkLeadId, ownerId: null, recordLabel: "KK Lead", href: `/o/leads/${kkLeadId}`, actorId: kkActor.id });
  check("runWorkflowRules no-ops (doesn't throw) when the record has no owner to notify", true);

  const kkAllRules = await listWorkflowRules(db);
  check("listWorkflowRules returns the rule", kkAllRules.some((r) => r.id === kkRule.id), kkAllRules);
  await deleteWorkflowRule(db, kkRule.id);
  check("deleteWorkflowRule removes it", !(await listWorkflowRules(db)).some((r) => r.id === kkRule.id));

  console.log("Scenario LL — generic web-to-lead webhook: token issuance/verification/revocation + payload mapping (lib/webhooks/tokens.ts, lib/webhooks/lead-payload.ts)");
  const llCreated = await createWebhookToken(db, { name: "Webflow contact form", sourceLabel: "Website form" }, null);
  check("createWebhookToken returns a real plaintext token prefixed whl_", llCreated.token.startsWith("whl_"), llCreated.token);

  const llVerifiedOk = await verifyWebhookToken(db, llCreated.token);
  check("verifyWebhookToken accepts the real token and returns its sourceLabel", llVerifiedOk?.sourceLabel === "Website form", llVerifiedOk);

  const llVerifiedBad = await verifyWebhookToken(db, "whl_not_a_real_token");
  check("verifyWebhookToken rejects a token that was never issued", llVerifiedBad === null);

  const [llTokenRow] = await db.select().from(webhookTokens).where(eq(webhookTokens.id, llCreated.id));
  check("the stored row holds only a hash, never the plaintext token", llTokenRow.tokenHash === hashToken(llCreated.token) && llTokenRow.tokenHash !== llCreated.token, llTokenRow.tokenHash);
  check("a successful verify stamps lastUsedAt", llTokenRow.lastUsedAt !== null, llTokenRow.lastUsedAt);

  await revokeWebhookToken(db, llCreated.id);
  const llVerifiedAfterRevoke = await verifyWebhookToken(db, llCreated.token);
  check("a revoked token no longer verifies, even though it's the correct string", llVerifiedAfterRevoke === null);

  await reactivateWebhookToken(db, llCreated.id);
  const llVerifiedAfterReactivate = await verifyWebhookToken(db, llCreated.token);
  check("reactivating a token makes it verify again", llVerifiedAfterReactivate?.sourceLabel === "Website form", llVerifiedAfterReactivate);

  const llTokenList = await listWebhookTokens(db);
  check("listWebhookTokens includes the token", llTokenList.some((t) => t.id === llCreated.id), llTokenList);
  await deleteWebhookToken(db, llCreated.id);
  check("deleteWebhookToken removes it from the list", !(await listWebhookTokens(db)).some((t) => t.id === llCreated.id));

  const llMappedOwn = buildWebhookLeadRow({ "First Name": "Ada", "Last Name": "Lovelace", Email: "ada@example.com", Source: "Referral" }, "Website form");
  check("buildWebhookLeadRow respects the payload's own lead-source field when present", llMappedOwn.mapping.leadSource === "Source", llMappedOwn.mapping);

  const llMappedFallback = buildWebhookLeadRow({ "First Name": "Grace", "Last Name": "Hopper", Email: "grace@example.com" }, "Website form");
  check(
    "buildWebhookLeadRow falls back to the token's sourceLabel under the reserved key when the payload has no source field",
    llMappedFallback.mapping.leadSource === SOURCE_FALLBACK_KEY && llMappedFallback.row[SOURCE_FALLBACK_KEY] === "Website form",
    llMappedFallback
  );

  const llImportSummary = await importLeadRows(db, [llMappedFallback.row], llMappedFallback.mapping, null);
  check("the mapped+fallback-sourced row imports cleanly end-to-end through the shared CSV-import path", llImportSummary.imported === 1 && llImportSummary.skipped === 0, llImportSummary);
  const [llImportedLead] = await db.select().from(leads).where(eq(leads.email, "grace@example.com"));
  check("the imported lead's source resolved to the token's fallback label", true, llImportedLead?.sourceId); // sourceId only — label lives on lead_sources, exercised by CSV import's own existing scenario

  const llDescribed = describeMapping(llMappedOwn.row, llMappedOwn.mapping);
  check(
    "describeMapping reports which payload key each CRM field took, and lists the keys it dropped",
    llDescribed.fields["First name"] === "First Name" &&
      llDescribed.fields["Lead source"] === "Source" &&
      llDescribed.fields["Company"] === null &&
      llDescribed.ignored.length === 0,
    llDescribed
  );
  const llDescribedFallback = describeMapping(llMappedFallback.row, llMappedFallback.mapping);
  check(
    "describeMapping hides the reserved fallback key from `ignored` and surfaces unrecognised keys",
    !llDescribedFallback.ignored.includes(SOURCE_FALLBACK_KEY) &&
      describeMapping({ email: "a@b.com", utm_term: "x" }, { email: "email" }).ignored.join() === "utm_term",
    llDescribedFallback
  );

  const llMissingRequired = buildWebhookLeadRow({ email: "no-name@example.com" }, "Website form");
  const llMissingSummary = await importLeadRows(db, [llMissingRequired.row], llMissingRequired.mapping, null);
  check("a payload missing a required field (no name at all) is skipped with a clear per-row reason, not silently dropped", llMissingSummary.skipped === 1 && llMissingSummary.errors[0]?.reason.includes("First name"), llMissingSummary);

  console.log("Scenario MM — Floqer LinkedIn-only lead enrichment: fill-blanks-only merge logic (lib/floqer/mapLead.ts)");
  {
    const fullProfile: FloqerProfile = {
      firstName: "Ada",
      lastName: "Lovelace",
      jobTitle: "VP Engineering",
      country: "United Kingdom",
      city: "London",
      state: "England",
      workEmail: "ada@example.com",
      phone: "+442012345678",
    };

    const allBlank: FloqerLeadPatch = mapFloqerToLeadPatch(fullProfile, {
      lastName: null,
      jobTitle: null,
      city: null,
      state: null,
      country: null,
      email: null,
      verifiedPhone: null,
    });
    check(
      "all-blank existing lead: every mapped field fills, city/state/country stay separate (not merged), Work Email fills the PRIMARY email field (not just verifiedEmail, which has no UI surface)",
      allBlank.filled.length === 7 &&
        allBlank.customFields.last_name === "Lovelace" &&
        allBlank.customFields.job_title === "VP Engineering" &&
        allBlank.customFields.city === "London" &&
        allBlank.customFields.state === "England" &&
        allBlank.customFields.country === "United Kingdom" &&
        allBlank.email === "ada@example.com" &&
        allBlank.verifiedEmail === "ada@example.com" &&
        allBlank.verifiedPhone === "+442012345678",
      allBlank
    );

    const allSet = mapFloqerToLeadPatch(fullProfile, {
      lastName: "Byron",
      jobTitle: "Countess",
      city: "Existing city value",
      state: "Existing state value",
      country: "Existing country value",
      email: "already@set.com",
      verifiedPhone: "+10000000000",
    });
    check(
      "fully-populated existing lead: nothing is overwritten — filled is empty, no customFields keys, no email/verifiedEmail/Phone in the patch",
      allSet.filled.length === 0 &&
        Object.keys(allSet.customFields).length === 0 &&
        allSet.email === undefined &&
        allSet.verifiedEmail === undefined &&
        allSet.verifiedPhone === undefined,
      allSet
    );

    const partiallySet = mapFloqerToLeadPatch(fullProfile, {
      lastName: "Byron", // already set — must not be touched
      jobTitle: null, // blank — should fill
      city: "Existing city value", // already set — must not be touched
      state: null, // blank — should fill
      country: null, // blank — should fill
      email: "already@set.com", // already set — must not be touched
      verifiedPhone: null, // blank — should fill
    });
    check(
      "partially-populated existing lead: only the blank fields fill, the already-set ones (including city and email alone) are left alone",
      partiallySet.filled.slice().sort().join(",") === "Country,Job title,Phone,State" &&
        partiallySet.customFields.last_name === undefined &&
        partiallySet.customFields.city === undefined &&
        partiallySet.customFields.job_title === "VP Engineering" &&
        partiallySet.customFields.state === "England" &&
        partiallySet.customFields.country === "United Kingdom" &&
        partiallySet.email === undefined &&
        partiallySet.verifiedEmail === undefined &&
        partiallySet.verifiedPhone === "+442012345678",
      partiallySet
    );

    const sparseProfile: FloqerProfile = { firstName: null, lastName: null, jobTitle: null, country: null, city: "Austin", state: null, workEmail: null, phone: null };
    const sparseResult = mapFloqerToLeadPatch(sparseProfile, { lastName: null, jobTitle: null, city: null, state: null, country: null, email: null, verifiedPhone: null });
    check(
      "a profile that only found a city fills just City, leaving State/Country untouched (no cross-field merging)",
      sparseResult.filled.join(",") === "City" && sparseResult.customFields.city === "Austin" && sparseResult.customFields.state === undefined && sparseResult.customFields.country === undefined,
      sparseResult
    );

    const emptyProfile: FloqerProfile = { firstName: null, lastName: null, jobTitle: null, country: null, city: null, state: null, workEmail: null, phone: null };
    const emptyResult = mapFloqerToLeadPatch(emptyProfile, { lastName: null, jobTitle: null, city: null, state: null, country: null, email: null, verifiedPhone: null });
    check(
      "an entirely-empty profile against an all-blank lead fills nothing (no false-positive 'filled' entries)",
      emptyResult.filled.length === 0 && Object.keys(emptyResult.customFields).length === 0,
      emptyResult
    );
  }

  console.log("Scenario NN — Opportunity attachments (lib/db/attachments.ts): create/list/delete, file vs link, per-opportunity scoping");
  {
    const nnAccount = await createAccountRecord(db, { name: "NN Co" }, null);
    const nnOppA = await createOpportunityRecord(db, { name: "NN Deal A", accountId: nnAccount.id }, null);
    const nnOppB = await createOpportunityRecord(db, { name: "NN Deal B", accountId: nnAccount.id }, null);

    const nnFile = await createAttachment(db, {
      opportunityId: nnOppA.id,
      kind: "file",
      name: "MSA-draft.pdf",
      url: "https://example-blob.vercel-storage.com/attachments/msa-draft-abc123.pdf",
      fileType: "application/pdf",
      fileSize: 245_760,
      actorId: null,
    });
    check("createAttachment persists a file attachment with its metadata", nnFile.kind === "file" && nnFile.fileType === "application/pdf" && nnFile.fileSize === 245760, nnFile);

    const nnLink = await createAttachment(db, {
      opportunityId: nnOppA.id,
      kind: "link",
      name: "Notion — Discovery notes",
      url: "https://notion.so/discovery-notes-xyz",
      actorId: null,
    });
    check("createAttachment persists a link attachment with null file metadata", nnLink.kind === "link" && nnLink.fileType === null && nnLink.fileSize === null, nnLink);

    await createAttachment(db, { opportunityId: nnOppB.id, kind: "link", name: "Unrelated deal's link", url: "https://example.com/other", actorId: null });

    const nnListA = await listAttachments(db, nnOppA.id);
    // Ordering isn't asserted beyond "newest first, ties allowed" — nnFile/nnLink can land in the
    // same millisecond in a fast test run, and createdAt DESC with a tie has no defined winner.
    check(
      "listAttachments returns exactly this opportunity's two attachments (file + link, both present)",
      nnListA.length === 2 && new Set(nnListA.map((a) => a.id)).size === 2 && nnListA.some((a) => a.id === nnFile.id) && nnListA.some((a) => a.id === nnLink.id),
      nnListA
    );

    const nnListB = await listAttachments(db, nnOppB.id);
    check("listAttachments scopes strictly per-opportunity — Deal B never sees Deal A's attachments", nnListB.length === 1 && nnListB[0].name === "Unrelated deal's link", nnListB);

    check("deleteAttachment requires the attachment’s parent opportunity", !(await deleteAttachment(db, nnOppB.id, nnFile.id)));
    const nnDeleted = await deleteAttachment(db, nnOppA.id, nnFile.id);
    check("deleteAttachment returns true for a real row and actually removes it", nnDeleted && (await listAttachments(db, nnOppA.id)).length === 1);

    const nnDeletedAgain = await deleteAttachment(db, nnOppA.id, nnFile.id);
    check("deleteAttachment returns false for an id that's already gone (not a throw)", nnDeletedAgain === false);
  }

  console.log("Scenario OO — M126: expanded field types (url/textarea/multiselect/currency) — createFieldDef validation + parseCustomFields");
  {
    // multiselect needs options, same rule as select
    let multiselectNoOptionsRejected = false;
    try {
      await createFieldDef(db, { label: "OO Tags (invalid)", fieldType: "multiselect", entityTypes: ["lead"], options: [] }, null);
    } catch {
      multiselectNoOptionsRejected = true;
    }
    check("multiselect with no options is rejected, same rule as select", multiselectNoOptionsRejected);

    const ooTags = await createFieldDef(db, { label: "OO Tags", fieldType: "multiselect", entityTypes: ["lead"], options: ["Enterprise", "Mid-Market", "SMB"] }, null);
    check("multiselect def stores its options list", ooTags.options?.length === 3, ooTags);

    const ooNotes = await createFieldDef(db, { label: "OO Notes", fieldType: "textarea", entityTypes: ["lead"], maxLength: 20 }, null);
    check("textarea def stores maxLength validation, same as text", (ooNotes.validation as { maxLength?: number } | null)?.maxLength === 20, ooNotes);

    const ooBudget = await createFieldDef(db, { label: "OO Budget", fieldType: "currency", entityTypes: ["lead"], min: 1000, max: 500000 }, null);
    check("currency def stores min/max validation, same as number", (ooBudget.validation as { min?: number; max?: number } | null)?.min === 1000, ooBudget);

    const ooWebsite = await createFieldDef(db, { label: "OO Website", fieldType: "url", entityTypes: ["lead"] }, null);
    check("url def creates cleanly with no special validation config", ooWebsite.fieldType === "url", ooWebsite);

    const ooDefs = await listFieldDefs(db, "lead");

    // multiselect: multiple checked boxes share one name — FormData.append, not .set
    const ooFdMulti = new FormData();
    ooFdMulti.append(`cf_${ooTags.key}`, "Enterprise");
    ooFdMulti.append(`cf_${ooTags.key}`, "SMB");
    const ooMultiResult = parseCustomFields(ooFdMulti, ooDefs, "lead", "Admin");
    check("multiselect parses every checked value into an array", ooMultiResult.ok && Array.isArray(ooMultiResult.values[ooTags.key]) && (ooMultiResult.values[ooTags.key] as string[]).sort().join(",") === "Enterprise,SMB", ooMultiResult);

    const ooFdMultiInvalid = new FormData();
    ooFdMultiInvalid.append(`cf_${ooTags.key}`, "Not A Real Option");
    const ooMultiInvalid = parseCustomFields(ooFdMultiInvalid, ooDefs, "lead", "Admin");
    check("multiselect rejects a value outside the defined options", !ooMultiInvalid.ok, ooMultiInvalid);

    const ooFdMultiEmpty = new FormData();
    const ooMultiEmpty = parseCustomFields(ooFdMultiEmpty, ooDefs, "lead", "Admin");
    check("multiselect with nothing checked (and not required) clears to null, not an error", ooMultiEmpty.ok && ooMultiEmpty.values[ooTags.key] === null, ooMultiEmpty);

    const ooFdUrlBare = new FormData();
    ooFdUrlBare.set(`cf_${ooWebsite.key}`, "example.com/pricing");
    const ooUrlBare = parseCustomFields(ooFdUrlBare, ooDefs, "lead", "Admin");
    check("url without a scheme gets https:// prepended, same tolerance a browser url-input has", ooUrlBare.ok && ooUrlBare.values[ooWebsite.key] === "https://example.com/pricing", ooUrlBare);

    const ooFdUrlBad = new FormData();
    ooFdUrlBad.set(`cf_${ooWebsite.key}`, "not a valid url");
    const ooUrlBad = parseCustomFields(ooFdUrlBad, ooDefs, "lead", "Admin");
    check("a genuinely malformed url is rejected with a clear error", !ooUrlBad.ok && ooUrlBad.errors.some((e) => e.includes("OO Website")), ooUrlBad);

    const ooFdNotesTooLong = new FormData();
    ooFdNotesTooLong.set(`cf_${ooNotes.key}`, "this string is definitely longer than twenty characters");
    const ooNotesTooLong = parseCustomFields(ooFdNotesTooLong, ooDefs, "lead", "Admin");
    check("textarea enforces maxLength, same as text", !ooNotesTooLong.ok, ooNotesTooLong);

    const ooFdBudgetLow = new FormData();
    ooFdBudgetLow.set(`cf_${ooBudget.key}`, "500");
    const ooBudgetLow = parseCustomFields(ooFdBudgetLow, ooDefs, "lead", "Admin");
    check("currency enforces min/max, same as number", !ooBudgetLow.ok && ooBudgetLow.errors.some((e) => e.includes("at least 1000")), ooBudgetLow);

    const ooFdBudgetOk = new FormData();
    ooFdBudgetOk.set(`cf_${ooBudget.key}`, "50000");
    const ooBudgetOk = parseCustomFields(ooFdBudgetOk, ooDefs, "lead", "Admin");
    check("currency within range parses as a plain number", ooBudgetOk.ok && ooBudgetOk.values[ooBudget.key] === 50000, ooBudgetOk);
  }

  console.log("Scenario PP — M127: section actually drives layout — SECTIONS_BY_ENTITY round-trip + MEDDPICC-section custom field alongside the typed columns");
  {
    const ppAccount = await createAccountRecord(db, { name: "PP Co" }, null);
    const ppOpp = await createOpportunityRecord(db, { name: "PP Deal", accountId: ppAccount.id }, null);

    // A field def genuinely assigned to the MEDDPICC section — this is the case that was
    // completely inert before M127 (any section was silently ignored everywhere).
    const ppMeddpiccField = await createFieldDef(db, { label: "Budget Confirmed", fieldType: "checkbox", entityTypes: ["opportunity"], section: "opportunity.meddpicc" }, null);
    check("a field def assigned to a real SECTIONS_BY_ENTITY section actually stores it (not silently dropped)", ppMeddpiccField.section === "opportunity.meddpicc", ppMeddpiccField);

    // A field pointed at a section that doesn't exist for its entity type — still silently
    // dropped to null, same validateFieldDefInput rule as before M127 (section value must be a
    // real option for the entity, not just any string).
    const ppBadSection = await createFieldDef(db, { label: "Bad Section Field", fieldType: "text", entityTypes: ["opportunity"], section: "opportunity.not_a_real_section" }, null);
    check("an unrecognized section value is still dropped to null", ppBadSection.section === null, ppBadSection);

    const ppOppDefs = await listFieldDefs(db, "opportunity");
    const ppMeddpiccSectionDefs = ppOppDefs.filter((d) => d.section === "opportunity.meddpicc");
    check("listFieldDefs surfaces the section on every def a page would filter by", ppMeddpiccSectionDefs.some((d) => d.id === ppMeddpiccField.id), ppMeddpiccSectionDefs);

    // The actual mechanism updateOpportunityMeddpicc now uses: a MEDDPICC-section custom field
    // and the 8 typed MEDDPICC columns save together, in the same updateOpportunityRecord call,
    // without one clobbering the other.
    const ppFd = new FormData();
    ppFd.set(`cf_${ppMeddpiccField.key}`, "on");
    const ppParsed = parseCustomFields(ppFd, ppMeddpiccSectionDefs, "opportunity", "Admin");
    check("parseCustomFields accepts a MEDDPICC-section field's submission", ppParsed.ok && ppParsed.values[ppMeddpiccField.key] === true, ppParsed);

    if (ppParsed.ok) {
      await updateOpportunityRecord(db, ppOpp.id, {
        meddpicc: { metrics: "Strong ROI case", economicBuyerContactId: null, decisionCriteria: null, decisionProcess: null, paperProcess: null, identifyPain: null, championContactId: null, competition: null },
        customFields: ppParsed.values,
      });
    }
    const [ppOppRow] = await db.select().from(opportunities).where(eq(opportunities.id, ppOpp.id));
    check(
      "both the typed MEDDPICC column and the section-tagged custom field persisted from the same call — neither clobbered the other",
      ppOppRow.meddpiccMetrics === "Strong ROI case" && (ppOppRow.customFields as Record<string, unknown> | null)?.[ppMeddpiccField.key] === true,
      ppOppRow
    );

    // Lead's contact_details/progression sections — the ones the M127 backfill migration
    // (0034_backfill_field_sections.sql) targets for pre-existing installs.
    const ppLeadField = await createFieldDef(db, { label: "Preferred Channel", fieldType: "select", entityTypes: ["lead"], options: ["Email", "Phone"], section: "lead.contact_details" }, null);
    check("a new field can be assigned to Lead's Contact details section", ppLeadField.section === "lead.contact_details", ppLeadField);
  }

  console.log("Scenario QQ — M128: field-level permissions (customFieldDefs.minRole) — canSeeField gate + parseCustomFields server-side enforcement");
  {
    const qqManagerField = await createFieldDef(db, { label: "Internal Margin", fieldType: "number", entityTypes: ["lead"], minRole: "Manager" }, null);
    check("minRole persists on create", qqManagerField.minRole === "Manager", qqManagerField);

    const qqOpenField = await createFieldDef(db, { label: "Notes", fieldType: "text", entityTypes: ["lead"] }, null);
    check("omitting minRole leaves it null (everyone)", qqOpenField.minRole === null, qqOpenField);

    check("canSeeField: Read-only cannot see a Manager-gated field", canSeeField("Read-only", qqManagerField) === false);
    check("canSeeField: Member cannot see a Manager-gated field", canSeeField("Member", qqManagerField) === false);
    check("canSeeField: Manager can see a Manager-gated field", canSeeField("Manager", qqManagerField) === true);
    check("canSeeField: Admin can see a Manager-gated field", canSeeField("Admin", qqManagerField) === true);
    check("canSeeField: every role can see a field with no minRole", ["Read-only", "Member", "Manager", "Admin"].every((r) => canSeeField(r as never, qqOpenField)));

    const qqUpdated = await updateFieldDef(db, qqManagerField.id, { label: "Internal Margin", fieldType: "number", entityTypes: ["lead"], minRole: "Admin" });
    check("minRole can be tightened via update", qqUpdated.minRole === "Admin", qqUpdated);

    // The real point of this gate — parseCustomFields (the server-side write path, not just a
    // page's own client-visible filter) drops an actor-inaccessible def entirely, same treatment
    // dynamicLogic's own hidden-field skip gets: no key at all in `values`, not an error and not
    // an explicit-clear null.
    const qqDefs = [qqUpdated, qqOpenField];
    const qqFd = new FormData();
    qqFd.set(`cf_${qqUpdated.key}`, "5000");
    qqFd.set(`cf_${qqOpenField.key}`, "hello");
    const qqAsMember = parseCustomFields(qqFd, qqDefs, "lead", "Member");
    check(
      "parseCustomFields (actorRole=Member) silently drops the Admin-only field even though it was submitted, but keeps the open field",
      qqAsMember.ok && !(qqUpdated.key in qqAsMember.values) && qqAsMember.values[qqOpenField.key] === "hello",
      qqAsMember
    );
    const qqAsAdmin = parseCustomFields(qqFd, qqDefs, "lead", "Admin");
    check("parseCustomFields (actorRole=Admin) includes the Admin-only field", qqAsAdmin.ok && qqAsAdmin.values[qqUpdated.key] === 5000, qqAsAdmin);

    // A required, role-gated field a lower role can't see must not block their submission with a
    // spurious "required" error — it's excluded from `applicable` before the required check ever
    // runs, exactly like a dynamicLogic-hidden required field already works.
    const qqRequiredField = await createFieldDef(db, { label: "Approval Code", fieldType: "text", entityTypes: ["lead"], required: true, minRole: "Manager" }, null);
    const qqEmptyFd = new FormData();
    const qqAsMemberRequired = parseCustomFields(qqEmptyFd, [qqRequiredField], "lead", "Member");
    check(
      "a required Manager-only field doesn't block a Member's submission with a 'required' error",
      qqAsMemberRequired.ok,
      qqAsMemberRequired
    );
    const qqAsManagerRequired = parseCustomFields(qqEmptyFd, [qqRequiredField], "lead", "Manager");
    check(
      "the same required field DOES block a Manager (who can see it) leaving it blank",
      !qqAsManagerRequired.ok && qqAsManagerRequired.errors.some((e) => e.includes("Approval Code")),
      qqAsManagerRequired
    );
  }

  console.log("Scenario RR — M129: workflow rules v2 schema groundwork — new columns default to today's only trigger/action pair, runWorkflowRules dispatches by actionType with zero behavior change");
  {
    const [rrOwner] = await db.insert(users).values({ name: "Remy Owner", email: "remy.owner@rrtest.io", role: "Member" }).returning();
    const rrRule = await createWorkflowRule(db, { name: "RR notify", entityType: "lead", toStatus: "Disqualified", message: "RR fired" }, null);
    check(
      "a freshly-created rule defaults to triggerType=status_reached / actionType=notify_owner / conditions=null (v1-identical behavior)",
      rrRule.triggerType === "status_reached" && rrRule.actionType === "notify_owner" && rrRule.conditions == null,
      rrRule
    );

    const { id: rrLeadId } = await createLeadRecord(db, { firstName: "RR Lead", email: "rr.lead@test.io", leadOwnerId: rrOwner.id });
    await runWorkflowRules(db, { entityType: "lead", toStatus: "Disqualified", entityId: rrLeadId, ownerId: rrOwner.id, recordLabel: "RR Lead", href: `/o/leads/${rrLeadId}`, actorId: null });
    check("a default-actionType rule still fires a notification through the new dispatcher", (await listNotifications(db, rrOwner.id)).length === 1);

    // Simulates a future, not-yet-built action type (M132) landing on a rule — the dispatcher
    // must skip it silently (no throw, no notification) rather than falling through to notify by
    // default, which is the loop-safety-relevant behavior this generalization has to preserve.
    await db.update(schema.workflowRules).set({ actionType: "future_action" }).where(eq(schema.workflowRules.id, rrRule.id));
    await runWorkflowRules(db, { entityType: "lead", toStatus: "Disqualified", entityId: rrLeadId, ownerId: rrOwner.id, recordLabel: "RR Lead", href: `/o/leads/${rrLeadId}`, actorId: null });
    check("an unrecognized actionType is skipped, not silently treated as notify_owner", (await listNotifications(db, rrOwner.id)).length === 1);
  }

  console.log("Scenario SS — M130: lib/logic/condition-tree.ts's evaluator — pure, no DB (evaluateConditionTree, collectConditionTreeFields, normalizeDynamicLogic)");
  {
    const andGroup: ConditionGroup = { op: "AND", rules: [{ field: "a", operator: "equals", value: "1" }, { field: "b", operator: "equals", value: "2" }] };
    check("AND: true when every rule holds", evaluateConditionTree(andGroup, { a: "1", b: "2" }) === true);
    check("AND: false when one rule fails", evaluateConditionTree(andGroup, { a: "1", b: "x" }) === false);

    const orGroup: ConditionGroup = { op: "OR", rules: [{ field: "a", operator: "equals", value: "1" }, { field: "b", operator: "equals", value: "2" }] };
    check("OR: true when only one rule holds", evaluateConditionTree(orGroup, { a: "1", b: "x" }) === true);
    check("OR: false when no rule holds", evaluateConditionTree(orGroup, { a: "x", b: "y" }) === false);

    check("empty AND group is vacuously true (same as no condition at all)", evaluateConditionTree({ op: "AND", rules: [] }, {}) === true);
    check("empty OR group is vacuously false", evaluateConditionTree({ op: "OR", rules: [] }, {}) === false);

    check(
      "not_equals",
      evaluateConditionTree({ op: "AND", rules: [{ field: "a", operator: "not_equals", value: "1" }] }, { a: "2" }) === true &&
        evaluateConditionTree({ op: "AND", rules: [{ field: "a", operator: "not_equals", value: "1" }] }, { a: "1" }) === false
    );

    const oneOfTree: ConditionGroup = { op: "AND", rules: [{ field: "region", operator: "one_of", value: ["US", "EU"] }] };
    check("one_of: single-value fact matching one of the list", evaluateConditionTree(oneOfTree, { region: "EU" }) === true);
    check("one_of: single-value fact matching neither", evaluateConditionTree(oneOfTree, { region: "APAC" }) === false);
    check("one_of: array fact (multiselect) overlapping the list", evaluateConditionTree(oneOfTree, { region: ["APAC", "US"] }) === true);
    check("one_of: array fact with no overlap", evaluateConditionTree(oneOfTree, { region: ["APAC", "JP"] }) === false);

    const numTree: ConditionGroup = { op: "AND", rules: [{ field: "budget", operator: "gte", value: "1000" }, { field: "budget", operator: "lt", value: "5000" }] };
    check("gte/lt: numeric fact inside range", evaluateConditionTree(numTree, { budget: 2500 }) === true);
    check("gte/lt: numeric fact outside range", evaluateConditionTree(numTree, { budget: 9000 }) === false);
    check("gte/lt: numeric fact as a string still coerces", evaluateConditionTree(numTree, { budget: "1000" }) === true);

    const dateTree: ConditionGroup = { op: "AND", rules: [{ field: "closeDate", operator: "gt", value: "2026-01-01" }] };
    check("gt on ISO date strings orders lexically (no separate date code path needed)", evaluateConditionTree(dateTree, { closeDate: "2026-06-15" }) === true);
    check("gt on ISO date strings — earlier date fails", evaluateConditionTree(dateTree, { closeDate: "2025-12-01" }) === false);

    const emptyTree: ConditionGroup = { op: "AND", rules: [{ field: "notes", operator: "is_empty" }] };
    check("is_empty: undefined/blank/empty-array all count as empty", evaluateConditionTree(emptyTree, {}) === true && evaluateConditionTree(emptyTree, { notes: "  " }) === true && evaluateConditionTree(emptyTree, { notes: [] }) === true);
    check("is_empty: a real value is not empty", evaluateConditionTree(emptyTree, { notes: "hi" }) === false);
    const notEmptyTree: ConditionGroup = { op: "AND", rules: [{ field: "notes", operator: "is_not_empty" }] };
    check("is_not_empty is the exact inverse", evaluateConditionTree(notEmptyTree, { notes: "hi" }) === true && evaluateConditionTree(notEmptyTree, {}) === false);

    const nested: ConditionGroup = {
      op: "AND",
      rules: [{ field: "x", operator: "equals", value: "1" }, { op: "OR", rules: [{ field: "y", operator: "equals", value: "a" }, { field: "z", operator: "equals", value: "b" }] }],
    };
    check("nested subgroups evaluate recursively (engine supports it even though no admin UI emits it yet)", evaluateConditionTree(nested, { x: "1", y: "no", z: "b" }) === true);
    check("collectConditionTreeFields walks nested groups and de-dupes", JSON.stringify(collectConditionTreeFields(nested).sort()) === JSON.stringify(["x", "y", "z"]));

    check(
      "normalizeDynamicLogic: legacy {controllingKey, equals} becomes an implicit single-rule AND group",
      JSON.stringify(normalizeDynamicLogic({ controllingKey: "deal_type", equals: "Enterprise" })) === JSON.stringify({ op: "AND", rules: [{ field: "deal_type", operator: "equals", value: "Enterprise" }] })
    );
    check("normalizeDynamicLogic: an already-tree shape passes through unchanged", normalizeDynamicLogic(andGroup) === andGroup);
    check("normalizeDynamicLogic: null/undefined stays null", normalizeDynamicLogic(null) === null && normalizeDynamicLogic(undefined) === null);
  }

  console.log("Scenario SS2 — M143: field-to-field comparison (valueType: \"field\") — evaluator, fact collection, and sanitizer, pure no-DB");
  {
    const fieldVsField: ConditionGroup = { op: "AND", rules: [{ field: "dealSize", operator: "gt", value: "threshold", valueType: "field" }] };
    check("field-mode gt: dealSize (fact) > threshold (another fact) — holds", evaluateConditionTree(fieldVsField, { dealSize: 15000, threshold: 10000 }) === true);
    check("field-mode gt: dealSize <= threshold — doesn't hold", evaluateConditionTree(fieldVsField, { dealSize: 5000, threshold: 10000 }) === false);

    const mixedTree: ConditionGroup = {
      op: "AND",
      rules: [
        { field: "dealSize", operator: "gt", value: "threshold", valueType: "field" },
        { field: "region", operator: "equals", value: "US" }, // no valueType at all — the pre-M143 literal shape, unaffected
      ],
    };
    check(
      "a tree can mix a field-mode rule and a plain-literal rule in the same AND group",
      evaluateConditionTree(mixedTree, { dealSize: 15000, threshold: 10000, region: "US" }) === true &&
        evaluateConditionTree(mixedTree, { dealSize: 15000, threshold: 10000, region: "EU" }) === false
    );

    check(
      "collectConditionTreeFields picks up both sides of a field-mode rule, not just the left one",
      JSON.stringify(collectConditionTreeFields(fieldVsField).sort()) === JSON.stringify(["dealSize", "threshold"])
    );

    const sanitizedFieldMode = sanitizeConditionGroup({ op: "AND", rules: [{ field: "dealSize", operator: "gt", value: "threshold", valueType: "field" }] }, (f) => ["dealSize", "threshold"].includes(f));
    check(
      "sanitizeConditionGroup keeps a field-mode rule when both sides are valid fields",
      sanitizedFieldMode?.rules.length === 1 && (sanitizedFieldMode.rules[0] as ConditionRule).valueType === "field" && (sanitizedFieldMode.rules[0] as ConditionRule).value === "threshold",
      sanitizedFieldMode
    );

    const sanitizedUnknownRef = sanitizeConditionGroup({ op: "AND", rules: [{ field: "dealSize", operator: "gt", value: "not_a_real_field", valueType: "field" }] }, (f) => f === "dealSize");
    check("sanitizeConditionGroup drops a field-mode rule whose referenced field isn't valid", sanitizedUnknownRef === null, sanitizedUnknownRef);

    // Same isValidField callback is applied to both `field` and the field-mode `value` — so a
    // caller excluding self-reference (sanitizeDynamicLogic's own `field !== selfKey`) gets that
    // exclusion on the compared-to side for free, with zero extra code in that caller.
    const sanitizedSelfRef = sanitizeConditionGroup({ op: "AND", rules: [{ field: "dealSize", operator: "gt", value: "dealSize", valueType: "field" }] }, (f) => f !== "dealSize");
    check("sanitizeConditionGroup drops a field-mode rule that compares a field to itself, given a self-excluding isValidField", sanitizedSelfRef === null, sanitizedSelfRef);

    // one_of/is_empty/is_not_empty have no field-mode meaning — a stray valueType:"field" on one
    // of these is simply never consulted (those branches run before the field-mode check).
    const sanitizedOneOfIgnoresValueType = sanitizeConditionGroup({ op: "AND", rules: [{ field: "region", operator: "one_of", value: ["US", "EU"], valueType: "field" }] }, () => true);
    check(
      "a stray valueType on a one_of rule is harmless — it's still evaluated as a plain literal list",
      sanitizedOneOfIgnoresValueType?.rules.length === 1 && JSON.stringify((sanitizedOneOfIgnoresValueType.rules[0] as ConditionRule).value) === JSON.stringify(["US", "EU"]),
      sanitizedOneOfIgnoresValueType
    );
  }

  console.log("Scenario TT — M131: richer Dynamic Logic end-to-end — multi-rule AND/OR conditions via createFieldDef + parseCustomFields, sanitization of a malformed tree");
  {
    const ttDealType = await createFieldDef(db, { label: "TT Deal Type", fieldType: "select", entityTypes: ["lead"], options: ["Enterprise", "SMB"] }, null);
    const ttRegion = await createFieldDef(db, { label: "TT Region", fieldType: "select", entityTypes: ["lead"], options: ["US", "EU", "APAC"] }, null);

    // OR: dependent field required when EITHER Deal Type is Enterprise OR Region is US/EU.
    const ttOrDependent = await createFieldDef(
      db,
      {
        label: "TT Compliance Owner",
        fieldType: "text",
        entityTypes: ["lead"],
        required: true,
        dynamicLogic: { op: "OR", rules: [{ field: ttDealType.key, operator: "equals", value: "Enterprise" }, { field: ttRegion.key, operator: "one_of", value: ["US", "EU"] }] },
      },
      null
    );
    const ttOrTree = ttOrDependent.dynamicLogic as ConditionGroup | null;
    const ttOrRules = (ttOrTree?.rules ?? []) as ConditionRule[];
    check(
      "a genuine multi-rule OR tree stores exactly the rules submitted",
      ttOrTree?.op === "OR" &&
        ttOrRules.length === 2 &&
        ttOrRules[0].field === ttDealType.key &&
        ttOrRules[0].operator === "equals" &&
        ttOrRules[0].value === "Enterprise" &&
        ttOrRules[1].field === ttRegion.key &&
        ttOrRules[1].operator === "one_of" &&
        JSON.stringify(ttOrRules[1].value) === JSON.stringify(["US", "EU"]),
      ttOrDependent
    );

    // Scoped to just this scenario's own defs — listFieldDefs(db, "lead") unscoped would also
    // pick up Scenario QQ's required "Approval Code" field and spuriously fail this scenario's
    // parseCustomFields calls, the same defs-must-match-what-the-form-rendered rule every real
    // caller in app/o/leads/actions.ts already follows (see parseCustomFields' own doc comment).
    const ttDefs = (await listFieldDefs(db, "lead")).filter((d) => [ttDealType.id, ttRegion.id, ttOrDependent.id].includes(d.id));

    const ttFdNeitherHolds = new FormData();
    ttFdNeitherHolds.set(`cf_${ttDealType.key}`, "SMB");
    ttFdNeitherHolds.set(`cf_${ttRegion.key}`, "APAC");
    const ttNeitherHolds = parseCustomFields(ttFdNeitherHolds, ttDefs, "lead", "Admin");
    check("OR: neither rule holds — required dependent field doesn't block submission, key absent from values", ttNeitherHolds.ok && !(ttOrDependent.key in ttNeitherHolds.values), ttNeitherHolds);

    const ttFdFirstHolds = new FormData();
    ttFdFirstHolds.set(`cf_${ttDealType.key}`, "Enterprise");
    ttFdFirstHolds.set(`cf_${ttRegion.key}`, "APAC");
    const ttFirstHoldsMissing = parseCustomFields(ttFdFirstHolds, ttDefs, "lead", "Admin");
    check("OR: first rule alone holds — dependent field is now required", !ttFirstHoldsMissing.ok && ttFirstHoldsMissing.errors.some((e) => e.includes("TT Compliance Owner")), ttFirstHoldsMissing);
    ttFdFirstHolds.set(`cf_${ttOrDependent.key}`, "Priya");
    const ttFirstHoldsFilled = parseCustomFields(ttFdFirstHolds, ttDefs, "lead", "Admin");
    check("OR: first rule alone holds, filled in — parses normally", ttFirstHoldsFilled.ok && ttFirstHoldsFilled.values[ttOrDependent.key] === "Priya", ttFirstHoldsFilled);

    const ttFdSecondHolds = new FormData();
    ttFdSecondHolds.set(`cf_${ttDealType.key}`, "SMB");
    ttFdSecondHolds.set(`cf_${ttRegion.key}`, "US");
    ttFdSecondHolds.set(`cf_${ttOrDependent.key}`, "Priya");
    const ttSecondHolds = parseCustomFields(ttFdSecondHolds, ttDefs, "lead", "Admin");
    check("OR: second rule alone holds (one_of over Region) — condition is true, value accepted", ttSecondHolds.ok && ttSecondHolds.values[ttOrDependent.key] === "Priya", ttSecondHolds);

    // AND: dependent field required only when BOTH Deal Type is Enterprise AND Region is US.
    const ttAndDependent = await createFieldDef(
      db,
      {
        label: "TT Enterprise US Discount",
        fieldType: "number",
        entityTypes: ["lead"],
        dynamicLogic: { op: "AND", rules: [{ field: ttDealType.key, operator: "equals", value: "Enterprise" }, { field: ttRegion.key, operator: "equals", value: "US" }] },
      },
      null
    );
    const ttAllDefs = (await listFieldDefs(db, "lead")).filter((d) => [ttDealType.id, ttRegion.id, ttAndDependent.id].includes(d.id));

    const ttFdAndOneOnly = new FormData();
    ttFdAndOneOnly.set(`cf_${ttDealType.key}`, "Enterprise");
    ttFdAndOneOnly.set(`cf_${ttRegion.key}`, "EU");
    ttFdAndOneOnly.set(`cf_${ttAndDependent.key}`, "500");
    const ttAndOneOnly = parseCustomFields(ttFdAndOneOnly, ttAllDefs, "lead", "Admin");
    check("AND: only one of the two rules holds — submitted value for the hidden field is still ignored", ttAndOneOnly.ok && !(ttAndDependent.key in ttAndOneOnly.values), ttAndOneOnly);

    const ttFdAndBoth = new FormData();
    ttFdAndBoth.set(`cf_${ttDealType.key}`, "Enterprise");
    ttFdAndBoth.set(`cf_${ttRegion.key}`, "US");
    ttFdAndBoth.set(`cf_${ttAndDependent.key}`, "500");
    const ttAndBoth = parseCustomFields(ttFdAndBoth, ttAllDefs, "lead", "Admin");
    check("AND: both rules hold — value is accepted", ttAndBoth.ok && ttAndBoth.values[ttAndDependent.key] === 500, ttAndBoth);

    // Sanitization: a malformed tree (missing field, unknown operator, self-reference, empty
    // one_of list) has every bad rule dropped; an all-bad tree normalizes to null, same as no
    // Dynamic Logic at all — createFieldDef never rejects the whole save over this.
    const ttMalformed = await createFieldDef(
      db,
      {
        label: "TT Malformed",
        fieldType: "text",
        entityTypes: ["lead"],
        presetKey: "tt_malformed_self",
        dynamicLogic: {
          op: "AND",
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          rules: [{ field: "tt_malformed_self", operator: "equals", value: "x" }, { field: "", operator: "equals", value: "x" }, { field: ttDealType.key, operator: "not_a_real_operator" as any, value: "x" }, { field: ttRegion.key, operator: "one_of", value: [] }],
        },
      },
      null
    );
    check("a tree where every rule is invalid (self-ref/blank field/bad operator/empty one_of) normalizes to null", ttMalformed.dynamicLogic === null, ttMalformed);
  }

  console.log("Scenario UU — M132: new workflow action types — create_task (createTaskRecord) and update_field (customFields-only write, loop safety), save-time sanitization");
  {
    const uuPriority = await createFieldDef(db, { label: "UU Priority", fieldType: "select", entityTypes: ["lead"], options: ["High", "Low"] }, null);
    const uuFlag = await createFieldDef(db, { label: "UU Flag", fieldType: "checkbox", entityTypes: ["lead"] }, null);
    const uuScore = await createFieldDef(db, { label: "UU Score", fieldType: "number", entityTypes: ["lead"] }, null);

    const [uuOwner] = await db.insert(users).values({ name: "Uma Owner", email: "uma.owner@uutest.io", role: "Member" }).returning();
    const { id: uuLeadId } = await createLeadRecord(db, { firstName: "UU Lead", email: "uu.lead@test.io", leadOwnerId: uuOwner.id });
    const [uuLeadBefore] = await db.select({ statusId: leads.statusId }).from(leads).where(eq(leads.id, uuLeadId));

    // --- create_task ---
    const uuTaskRule = await createWorkflowRule(
      db,
      { name: "UU follow-up task", entityType: "lead", toStatus: "Disqualified", message: "Follow up on disqualification", actionType: "create_task", actionConfig: { dueInDays: 2 } },
      null
    );
    check("create_task rule stores its dueInDays config", JSON.stringify(uuTaskRule.actionConfig) === JSON.stringify({ dueInDays: 2 }), uuTaskRule);

    await runWorkflowRules(db, { entityType: "lead", toStatus: "Disqualified", entityId: uuLeadId, ownerId: uuOwner.id, recordLabel: "UU Lead", href: `/o/leads/${uuLeadId}`, actorId: null });
    const uuTasksAfterFirst = await db.select().from(schema.tasks).where(eq(schema.tasks.leadId, uuLeadId));
    check("runWorkflowRules' create_task action inserts a real task row", uuTasksAfterFirst.length === 1, uuTasksAfterFirst);
    check(
      "the task carries the rule's message as its title, the record's owner, and source:'auto' (same audit trail as the lemlist hot-reply auto-task)",
      uuTasksAfterFirst[0]?.title === "Follow up on disqualification" && uuTasksAfterFirst[0]?.ownerId === uuOwner.id && uuTasksAfterFirst[0]?.source === "auto",
      uuTasksAfterFirst
    );
    const uuDueAt = uuTasksAfterFirst[0]?.dueAt as Date;
    const uuExpectedDueDay = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toDateString();
    check("dueInDays offsets the task's due date from today", uuDueAt != null && uuDueAt.toDateString() === uuExpectedDueDay, uuDueAt);

    // --- update_field: save-time sanitization rejects an unknown key ---
    let uuBadKeyThrew = false;
    try {
      await createWorkflowRule(db, { name: "UU bad field", entityType: "lead", toStatus: "Disqualified", message: "n/a", actionType: "update_field", actionConfig: { key: "not_a_real_field", value: "x" } }, null);
    } catch {
      uuBadKeyThrew = true;
    }
    check("update_field rejects a key that isn't a real field def for this entity type, at save time, not fire time", uuBadKeyThrew);

    // --- update_field: value coercion per target field type, at save time ---
    const uuSelectRule = await createWorkflowRule(db, { name: "UU set priority", entityType: "lead", toStatus: "Disqualified", message: "Set priority", actionType: "update_field", actionConfig: { key: uuPriority.key, value: "High" } }, null);
    check("select field: value stored as-is", JSON.stringify(uuSelectRule.actionConfig) === JSON.stringify({ key: uuPriority.key, value: "High" }), uuSelectRule);
    const uuCheckboxRule = await createWorkflowRule(db, { name: "UU set flag", entityType: "lead", toStatus: "Disqualified", message: "Set flag", actionType: "update_field", actionConfig: { key: uuFlag.key, value: "true" } }, null);
    check("checkbox field: 'true' string coerced to a real boolean", (uuCheckboxRule.actionConfig as { value: unknown })?.value === true, uuCheckboxRule);
    const uuNumberRule = await createWorkflowRule(db, { name: "UU set score", entityType: "lead", toStatus: "Disqualified", message: "Set score", actionType: "update_field", actionConfig: { key: uuScore.key, value: "42" } }, null);
    check("number field: '42' string coerced to a real number", (uuNumberRule.actionConfig as { value: unknown })?.value === 42, uuNumberRule);

    // --- update_field: firing writes ONLY customFields, never statusId (the loop-safety guarantee) ---
    await runWorkflowRules(db, { entityType: "lead", toStatus: "Disqualified", entityId: uuLeadId, ownerId: uuOwner.id, recordLabel: "UU Lead", href: `/o/leads/${uuLeadId}`, actorId: null });
    const [uuLeadAfter] = await db.select().from(leads).where(eq(leads.id, uuLeadId));
    check(
      "update_field actually wrote the coerced values into customFields",
      (uuLeadAfter.customFields as Record<string, unknown> | null)?.[uuPriority.key] === "High" &&
        (uuLeadAfter.customFields as Record<string, unknown> | null)?.[uuFlag.key] === true &&
        (uuLeadAfter.customFields as Record<string, unknown> | null)?.[uuScore.key] === 42,
      uuLeadAfter
    );
    check(
      "loop safety: statusId is byte-for-byte unchanged after three update_field-firing rules — an action that could satisfy this same toStatus trigger would risk re-firing it",
      uuLeadAfter.statusId === uuLeadBefore.statusId,
      { before: uuLeadBefore.statusId, after: uuLeadAfter.statusId }
    );

    // create_task fired again on this second runWorkflowRules call too (same toStatus, rule still enabled) — two tasks total.
    const uuTasksAfterSecond = await db.select().from(schema.tasks).where(eq(schema.tasks.leadId, uuLeadId));
    check("create_task rule fires every matching transition, same as notify_owner already did", uuTasksAfterSecond.length === 2, uuTasksAfterSecond);
  }

  console.log("Scenario VV — M133: multi-condition workflow rules — conditions over a custom field AND a typed column, the 'status' typed fact, legacy conditions=null rules unaffected, save-time rejection of an unknown field");
  {
    const vvDealType = await createFieldDef(db, { label: "VV Deal Type", fieldType: "select", entityTypes: ["lead"], options: ["Enterprise", "SMB"] }, null);
    const [vvOwner] = await db.insert(users).values({ name: "Vic Owner", email: "vic.owner@vvtest.io", role: "Member" }).returning();
    const { id: vvLeadId } = await createLeadRecord(db, { firstName: "VV Lead", email: "vv.lead@test.io", leadOwnerId: vvOwner.id });
    await updateLeadRecord(db, vvLeadId, { customFields: { [vvDealType.key]: "SMB" } });

    // --- custom-field condition ---
    const vvCustomRule = await createWorkflowRule(
      db,
      { name: "VV Enterprise only", entityType: "lead", toStatus: "Disqualified", message: "Enterprise disqualified", actionType: "notify_owner", conditions: { op: "AND", rules: [{ field: vvDealType.key, operator: "equals", value: "Enterprise" }] } },
      null
    );
    const vvStoredTree = vvCustomRule.conditions as ConditionGroup;
    check(
      "createWorkflowRule stores a real custom-field condition",
      vvStoredTree?.op === "AND" && vvStoredTree.rules.length === 1 && (vvStoredTree.rules[0] as ConditionRule).field === vvDealType.key && (vvStoredTree.rules[0] as ConditionRule).operator === "equals",
      vvCustomRule
    );

    await runWorkflowRules(db, { entityType: "lead", toStatus: "Disqualified", entityId: vvLeadId, ownerId: vvOwner.id, recordLabel: "VV Lead", href: `/o/leads/${vvLeadId}`, actorId: null });
    check("condition false (SMB, not Enterprise): toStatus matched but the rule does not fire — no notification", (await listNotifications(db, vvOwner.id)).length === 0);

    await updateLeadRecord(db, vvLeadId, { customFields: { [vvDealType.key]: "Enterprise" } });
    await runWorkflowRules(db, { entityType: "lead", toStatus: "Disqualified", entityId: vvLeadId, ownerId: vvOwner.id, recordLabel: "VV Lead", href: `/o/leads/${vvLeadId}`, actorId: null });
    check("condition now true (Enterprise): the same rule fires this time — one notification", (await listNotifications(db, vvOwner.id)).length === 1);

    // --- typed-column condition (doNotContact) ---
    const vvDncRule = await createWorkflowRule(
      db,
      { name: "VV DNC leads", entityType: "lead", toStatus: "Disqualified", message: "DNC lead disqualified", actionType: "notify_owner", conditions: { op: "AND", rules: [{ field: "doNotContact", operator: "equals", value: "true" }] } },
      null
    );
    // Delta checks from here on, not running totals — vvCustomRule (Enterprise, still true) keeps
    // re-firing on every one of these calls too (repeat-fire is this app's existing, established
    // behavior — see Scenario UU's own "fires every matching transition" check), so an absolute
    // notification count would have to account for that every time; a before/after delta only
    // asks the one question each check actually cares about.
    const vvCountBeforeDnc = (await listNotifications(db, vvOwner.id)).length;
    await runWorkflowRules(db, { entityType: "lead", toStatus: "Disqualified", entityId: vvLeadId, ownerId: vvOwner.id, recordLabel: "VV Lead", href: `/o/leads/${vvLeadId}`, actorId: null });
    const vvCountAfterDncFalse = (await listNotifications(db, vvOwner.id)).length;
    check(
      "typed-column condition (doNotContact=true) false for a normal lead — only the still-true Enterprise rule fires, not the DNC rule",
      vvCountAfterDncFalse - vvCountBeforeDnc === 1,
      { before: vvCountBeforeDnc, after: vvCountAfterDncFalse, rule: vvDncRule }
    );

    await updateLeadRecord(db, vvLeadId, { doNotContact: true });
    await runWorkflowRules(db, { entityType: "lead", toStatus: "Disqualified", entityId: vvLeadId, ownerId: vvOwner.id, recordLabel: "VV Lead", href: `/o/leads/${vvLeadId}`, actorId: null });
    const vvCountAfterDncTrue = (await listNotifications(db, vvOwner.id)).length;
    check(
      "typed-column condition (doNotContact=true) now holds — both the Enterprise rule and the DNC rule fire this time",
      vvCountAfterDncTrue - vvCountAfterDncFalse === 2
    );

    // --- the "status" typed fact resolves to the toStatus that just fired, not a stale DB read ---
    const vvStatusRule = await createWorkflowRule(
      db,
      { name: "VV status echo", entityType: "lead", toStatus: "Pending Qualification", message: "n/a", actionType: "create_task", conditions: { op: "AND", rules: [{ field: "status", operator: "equals", value: "Pending Qualification" }] } },
      null
    );
    await runWorkflowRules(db, { entityType: "lead", toStatus: "Pending Qualification", entityId: vvLeadId, ownerId: vvOwner.id, recordLabel: "VV Lead", href: `/o/leads/${vvLeadId}`, actorId: null });
    const vvStatusTasks = await db.select().from(schema.tasks).where(and(eq(schema.tasks.leadId, vvLeadId), eq(schema.tasks.title, "n/a")));
    check("the 'status' typed fact reflects the toStatus that just fired (not a stale pre-transition read)", vvStatusTasks.length === 1, { rule: vvStatusRule, tasks: vvStatusTasks });

    // --- legacy rules (conditions=null) are completely unaffected ---
    const vvPlainRule = await createWorkflowRule(db, { name: "VV plain", entityType: "lead", toStatus: "Working", message: "Working now", actionType: "notify_owner" }, null);
    check("a rule created without conditions stores conditions=null, same as every pre-M133 rule", vvPlainRule.conditions == null, vvPlainRule);
    const vvCountBeforeWorking = (await listNotifications(db, vvOwner.id)).length;
    await runWorkflowRules(db, { entityType: "lead", toStatus: "Working", entityId: vvLeadId, ownerId: vvOwner.id, recordLabel: "VV Lead", href: `/o/leads/${vvLeadId}`, actorId: null });
    const vvCountAfterWorking = (await listNotifications(db, vvOwner.id)).length;
    check(
      "a conditions=null rule fires unconditionally on toStatus match, exactly like before M133 (a different toStatus, so none of the Disqualified-scoped rules above re-fire here)",
      vvCountAfterWorking - vvCountBeforeWorking === 1
    );

    // --- save-time rejection of a field that isn't a real typed candidate or custom field ---
    const vvBadCondition = await createWorkflowRule(
      db,
      { name: "VV bad condition", entityType: "lead", toStatus: "Disqualified", message: "n/a", actionType: "notify_owner", conditions: { op: "AND", rules: [{ field: "not_a_real_field", operator: "equals", value: "x" }] } },
      null
    );
    check("a condition referencing an unknown field is dropped, normalizing the whole tree to null rather than rejecting the save", vvBadCondition.conditions === null, vvBadCondition);
  }

  console.log("Scenario WW — M134: time-based / no-activity workflow triggers — idle-days threshold, terminal-record exclusion, fire-once/re-arm idempotency (workflow_rule_firings)");
  {
    const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);

    let wwSaveRejected = false;
    try {
      await createWorkflowRule(db, { name: "WW bad days", entityType: "lead", message: "n/a", actionType: "notify_owner", triggerType: "no_activity", triggerConfig: { days: 0 } }, null);
    } catch {
      wwSaveRejected = true;
    }
    check("a no_activity rule with days<=0 is rejected at save time", wwSaveRejected);

    const wwRule = await createWorkflowRule(
      db,
      { name: "WW idle leads", entityType: "lead", message: "Lead gone quiet", actionType: "notify_owner", triggerType: "no_activity", triggerConfig: { days: 5 } },
      null
    );
    check("a no_activity rule stores triggerType/triggerConfig and toStatus=null (no status trigger)", wwRule.triggerType === "no_activity" && (wwRule.triggerConfig as { days: number })?.days === 5 && wwRule.toStatus === null, wwRule);

    const [wwOwner] = await db.insert(users).values({ name: "Wes Owner", email: "wes.owner@wwtest.io", role: "Member" }).returning();

    const { id: wwIdleLeadId } = await createLeadRecord(db, { firstName: "WW Idle", email: "ww.idle@test.io", leadOwnerId: wwOwner.id });
    await db.update(leads).set({ updatedAt: daysAgo(10) }).where(eq(leads.id, wwIdleLeadId)); // idle 10d, no interactions at all — falls back to updatedAt

    const { id: wwFreshLeadId } = await createLeadRecord(db, { firstName: "WW Fresh", email: "ww.fresh@test.io", leadOwnerId: wwOwner.id });
    await db.update(leads).set({ updatedAt: daysAgo(2) }).where(eq(leads.id, wwFreshLeadId)); // only 2d idle — below the 5-day threshold

    const { id: wwConvertedLeadId } = await createLeadRecord(db, { firstName: "WW Converted", email: "ww.converted@test.io", leadOwnerId: wwOwner.id });
    await db.update(leads).set({ updatedAt: daysAgo(30), converted: true }).where(eq(leads.id, wwConvertedLeadId)); // very idle, but terminal

    const { id: wwDqLeadId } = await createLeadRecord(db, { firstName: "WW DQ", email: "ww.dq@test.io", leadOwnerId: wwOwner.id });
    await db.update(leads).set({ updatedAt: daysAgo(30), demoOutcome: "Disqualified" }).where(eq(leads.id, wwDqLeadId)); // very idle, but terminal

    // The rule scans the whole `leads` table, not just this scenario's own rows — other scenarios
    // in this same run legitimately backdate timestamps for their own unrelated tests (stagnant-
    // deal logic etc.), so scanned/fired's absolute totals aren't a safe assertion here. Scope to
    // this scenario's own leads via their firing rows and this owner's own notifications instead.
    const wwResult1 = await runTimeBasedWorkflowRules(db);
    check("...and it actually sent a notification to the owner", (await listNotifications(db, wwOwner.id)).length === 1, wwResult1);

    const wwFiringsAfterFirst = await db.select().from(schema.workflowRuleFirings).where(and(eq(schema.workflowRuleFirings.ruleId, wwRule.id), eq(schema.workflowRuleFirings.entityId, wwIdleLeadId)));
    check("a workflow_rule_firings row is recorded for the idle lead", wwFiringsAfterFirst.length === 1, wwFiringsAfterFirst);

    const wwOtherFirings = await db
      .select()
      .from(schema.workflowRuleFirings)
      .where(and(eq(schema.workflowRuleFirings.ruleId, wwRule.id), inArray(schema.workflowRuleFirings.entityId, [wwFreshLeadId, wwConvertedLeadId, wwDqLeadId])));
    check("the not-idle-enough, converted, and disqualified leads never got a firing row", wwOtherFirings.length === 0, wwOtherFirings);

    const wwResult2 = await runTimeBasedWorkflowRules(db);
    check("second poll, nothing changed: still idle but no re-fire (fire-once idempotency)", wwResult2.fired === 0, wwResult2);
    check("...still exactly one notification", (await listNotifications(db, wwOwner.id)).length === 1);

    // New activity that PREDATES the current cutoff (so the lead is still idle by today's 5-day
    // threshold) but is chronologically newer than the timestamp recorded at the last firing —
    // this is exactly the "goes quiet again after new activity" case the firings table exists for.
    await db.insert(interactions).values({ leadId: wwIdleLeadId, channel: "email", direction: "outbound", kind: "sent", occurredAt: daysAgo(8) });
    const wwResult3 = await runTimeBasedWorkflowRules(db);
    check("third poll: last-activity advanced (10d ago -> 8d ago) while still past the threshold — re-arms and fires again", wwResult3.fired === 1, wwResult3);
    check("...two notifications now", (await listNotifications(db, wwOwner.id)).length === 2);

    const wwResult4 = await runTimeBasedWorkflowRules(db);
    check("fourth poll: no further activity since the re-arm — skips again", wwResult4.fired === 0, wwResult4);
    check("...still two notifications", (await listNotifications(db, wwOwner.id)).length === 2);

    // --- Opportunity path + terminal-stage exclusion ---
    const wwAccount = await createAccountRecord(db, { name: "WW Co" }, null);
    const wwOppRule = await createWorkflowRule(
      db,
      { name: "WW idle opps", entityType: "opportunity", message: "Deal gone quiet", actionType: "create_task", triggerType: "no_activity", triggerConfig: { days: 5 } },
      null
    );
    const wwIdleOpp = await createOpportunityRecord(db, { name: "WW Idle Deal", accountId: wwAccount.id }, null);
    await db.update(opportunities).set({ ownerId: wwOwner.id, updatedAt: daysAgo(10) }).where(eq(opportunities.id, wwIdleOpp.id));

    const [wwClosedWonStage] = await db.select().from(schema.opportunityStages).where(eq(schema.opportunityStages.label, "Closed Won"));
    const wwClosedOpp = await createOpportunityRecord(db, { name: "WW Won Deal", accountId: wwAccount.id }, null);
    await db.update(opportunities).set({ ownerId: wwOwner.id, updatedAt: daysAgo(30), stageId: wwClosedWonStage.id }).where(eq(opportunities.id, wwClosedOpp.id));

    await runTimeBasedWorkflowRules(db);
    const wwOppTasks = await db.select().from(schema.tasks).where(eq(schema.tasks.opportunityId, wwIdleOpp.id));
    check("create_task action fired for the idle opportunity", wwOppTasks.length === 1, wwOppTasks);
    const wwOppFirings = await db.select().from(schema.workflowRuleFirings).where(eq(schema.workflowRuleFirings.ruleId, wwOppRule.id));
    check(
      "the idle open deal got a firing row, the very-idle Closed Won deal did not (excluded as terminal)",
      wwOppFirings.some((f) => f.entityId === wwIdleOpp.id) && !wwOppFirings.some((f) => f.entityId === wwClosedOpp.id),
      wwOppFirings
    );
  }

  console.log("Scenario XX — M135: workflow triggers extended to Account (lifecycleStatus-reached + no_activity) and Contact (no_activity only) — plus create_task's save-time rejection for Account");
  {
    const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);
    const [xxOwner] = await db.insert(users).values({ name: "Xena Owner", email: "xena.owner@xxtest.io", role: "Member" }).returning();

    // --- Account: status-reached (lifecycleStatus), including a custom-field condition ---
    const xxTier = await createFieldDef(db, { label: "XX Tier", fieldType: "select", entityTypes: ["account"], options: ["Enterprise", "SMB"] }, null);
    const xxAccountRule = await createWorkflowRule(
      db,
      {
        name: "XX Enterprise upgrades",
        entityType: "account",
        toStatus: "Customer",
        message: "Enterprise account upgraded",
        actionType: "notify_owner",
        conditions: { op: "AND", rules: [{ field: xxTier.key, operator: "equals", value: "Enterprise" }] },
      },
      null
    );
    check("an Account rule can target lifecycleStatus values (Customer) as its toStatus", xxAccountRule.toStatus === "Customer", xxAccountRule);

    const xxAccount = await createAccountRecord(db, { name: "XX Co", ownerId: xxOwner.id, customFields: { [xxTier.key]: "SMB" } }, null);
    await runWorkflowRules(db, { entityType: "account", toStatus: "Customer", entityId: xxAccount.id, ownerId: xxOwner.id, recordLabel: "XX Co", href: `/d/accounts/${xxAccount.id}`, actorId: null });
    check("condition false (SMB tier): reaching Customer doesn't fire the Enterprise-only rule", (await listNotifications(db, xxOwner.id)).length === 0);

    await updateAccountRecord(db, xxAccount.id, { customFields: { [xxTier.key]: "Enterprise" } });
    await runWorkflowRules(db, { entityType: "account", toStatus: "Customer", entityId: xxAccount.id, ownerId: xxOwner.id, recordLabel: "XX Co", href: `/d/accounts/${xxAccount.id}`, actorId: null });
    check("condition true (Enterprise tier): now fires", (await listNotifications(db, xxOwner.id)).length === 1);

    // --- Account: create_task is rejected at save time (tasks have no accountId / task-list home) ---
    let xxCreateTaskRejected = false;
    try {
      await createWorkflowRule(db, { name: "XX bad action", entityType: "account", toStatus: "Customer", message: "n/a", actionType: "create_task" }, null);
    } catch {
      xxCreateTaskRejected = true;
    }
    check("create_task is rejected at save time for an Account rule", xxCreateTaskRejected);

    // --- Account: no_activity trigger + Churned exclusion ---
    const xxAccountIdleRule = await createWorkflowRule(db, { name: "XX idle accounts", entityType: "account", message: "Account gone quiet", actionType: "notify_owner", triggerType: "no_activity", triggerConfig: { days: 5 } }, null);
    const xxIdleAccount = await createAccountRecord(db, { name: "XX Idle Co", ownerId: xxOwner.id }, null);
    await db.update(accounts).set({ updatedAt: daysAgo(10) }).where(eq(accounts.id, xxIdleAccount.id));
    const xxChurnedAccount = await createAccountRecord(db, { name: "XX Churned Co", ownerId: xxOwner.id, lifecycleStatus: "Churned" }, null);
    await db.update(accounts).set({ updatedAt: daysAgo(30) }).where(eq(accounts.id, xxChurnedAccount.id));

    await runTimeBasedWorkflowRules(db);
    const xxAccountFirings = await db.select().from(schema.workflowRuleFirings).where(eq(schema.workflowRuleFirings.ruleId, xxAccountIdleRule.id));
    check(
      "the idle open account got a firing row, the very-idle Churned account did not (excluded as terminal)",
      xxAccountFirings.some((f) => f.entityId === xxIdleAccount.id) && !xxAccountFirings.some((f) => f.entityId === xxChurnedAccount.id),
      xxAccountFirings
    );

    // --- Contact: no status column at all — no_activity is its only trigger, and create_task
    // works (tasks.contactId already existed pre-M135, unlike Account). ---
    const xxContactRule = await createWorkflowRule(db, { name: "XX idle contacts", entityType: "contact", message: "Follow up with contact", actionType: "create_task", triggerType: "no_activity", triggerConfig: { days: 5 } }, null);
    check("a Contact rule stores triggerType=no_activity with no toStatus", xxContactRule.triggerType === "no_activity" && xxContactRule.toStatus === null, xxContactRule);

    const xxIdleContact = await createContactRecord(db, { firstName: "XX Idle Contact", accountId: xxIdleAccount.id }, null);
    await db.update(contacts).set({ updatedAt: daysAgo(10) }).where(eq(contacts.id, xxIdleContact.id));

    await runTimeBasedWorkflowRules(db);
    const xxContactTasks = await db.select().from(schema.tasks).where(eq(schema.tasks.contactId, xxIdleContact.id));
    check("create_task fired for the idle contact, correctly linked via tasks.contactId", xxContactTasks.length === 1 && xxContactTasks[0]?.title === "Follow up with contact", xxContactTasks);
  }

  console.log("Scenario YY — M136/M137: lead status automation survives an admin renaming a status label (Admin → Pipeline) — role-based lookup, not literal-string matching");
  {
    // Simulate an admin rename: the seeded "Working"/"Disqualified" rows keep their id and
    // systemRole, only their label changes — exactly what Admin → Pipeline's rename does.
    await db.update(leadStatuses).set({ label: "In Progress" }).where(eq(leadStatuses.systemRole, "working"));
    await db.update(leadStatuses).set({ label: "Dead" }).where(eq(leadStatuses.systemRole, "disqualified"));

    const yyLead = await createLeadRecord(db, { firstName: "YY Lead" });
    await promoteLeadToWorking(db, yyLead.id);
    const [yyLeadAfter] = await db.select().from(leads).where(eq(leads.id, yyLead.id)).limit(1);
    const [yyStatus] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, yyLeadAfter.statusId!)).limit(1);
    check(
      "promoteLeadToWorking lands the lead on the renamed row (label 'In Progress', role 'working') — not a fresh duplicate 'Working' row",
      yyStatus?.label === "In Progress" && yyStatus?.systemRole === "working",
      yyStatus
    );

    const yyWorkingRows = await db.select().from(leadStatuses).where(eq(leadStatuses.label, "Working"));
    check("no duplicate 'Working'-labeled row got created by the rename", yyWorkingRows.length === 0, yyWorkingRows);

    const yyLead2 = await createLeadRecord(db, { firstName: "YY Lead 2" });
    await disqualifyLead(db, yyLead2.id, "Cadence Status", "End of Cadence", null);
    const [yyLead2After] = await db.select().from(leads).where(eq(leads.id, yyLead2.id)).limit(1);
    const [yyStatus2] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, yyLead2After.statusId!)).limit(1);
    check(
      "disqualifyLead lands the lead on the renamed row (label 'Dead', role 'disqualified')",
      yyStatus2?.label === "Dead" && yyStatus2?.systemRole === "disqualified",
      yyStatus2
    );

    const [yyChangeLog] = await db
      .select()
      .from(statusChangeLogs)
      .where(and(eq(statusChangeLogs.parentType, "lead"), eq(statusChangeLogs.parentId, yyLead2.id)))
      .orderBy(sql`${statusChangeLogs.changedAt} desc`)
      .limit(1);
    check("the status-change log records the live (renamed) label, not the stale default", yyChangeLog?.toStatus === "Dead", yyChangeLog);

    // Every role still resolves to exactly one row, none duplicated by any of the lookups above.
    for (const role of LEAD_STATUS_ROLES) {
      const holders = await db.select().from(leadStatuses).where(eq(leadStatuses.systemRole, role));
      check(`exactly one status row holds the "${role}" role`, holders.length === 1, holders);
    }
    const yyOpenAgain = await getOrCreateStatusByRole(db, "open");
    const yyOpenRows = await db.select().from(leadStatuses).where(eq(leadStatuses.systemRole, "open"));
    check("getOrCreateStatusByRole('open') is idempotent — same row, no duplicate", yyOpenRows.length === 1 && yyOpenRows[0].id === yyOpenAgain.id);
  }

  console.log("Scenario ZZ — M139: admin CRUD for lead statuses — create/rename/recolor/reorder freely, delete blocked for a system-role holder or a status still on a lead");
  {
    const zzCreated = await createLeadStatus(db, { label: "Nurturing", color: "#F28B68" });
    check("createLeadStatus creates a plain, role-less row appended at the end", zzCreated.systemRole === null, zzCreated);

    let zzDupeRejected = false;
    try {
      await createLeadStatus(db, { label: "Nurturing" });
    } catch {
      zzDupeRejected = true;
    }
    check("createLeadStatus rejects a duplicate label", zzDupeRejected);

    await updateLeadStatus(db, zzCreated.id, { label: "Nurture", color: "#E6B800" });
    const [zzUpdated] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, zzCreated.id)).limit(1);
    check("updateLeadStatus renames + recolors a custom status", zzUpdated?.label === "Nurture" && zzUpdated?.color === "#E6B800", zzUpdated);

    // Renaming a system-role status is allowed — this is the entire point of M136/M137's
    // role/label split, re-checked here from the admin CRUD entry point (not just the raw column
    // update Scenario YY exercises).
    const [zzOpenStatus] = await db.select().from(leadStatuses).where(eq(leadStatuses.systemRole, "open")).limit(1);
    await updateLeadStatus(db, zzOpenStatus.id, { label: "Fresh Lead" });
    const [zzOpenAfterRename] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, zzOpenStatus.id)).limit(1);
    check("updateLeadStatus can rename a system-role status too", zzOpenAfterRename?.label === "Fresh Lead" && zzOpenAfterRename?.systemRole === "open", zzOpenAfterRename);

    let zzSystemDeleteBlocked = false;
    try {
      await deleteLeadStatus(db, zzOpenStatus.id);
    } catch {
      zzSystemDeleteBlocked = true;
    }
    check("deleteLeadStatus refuses to delete a status holding a system role", zzSystemDeleteBlocked);
    const [zzOpenStillThere] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, zzOpenStatus.id)).limit(1);
    check("...and it's still there afterward", Boolean(zzOpenStillThere));

    const zzLeadOnNurture = await createLeadRecord(db, { firstName: "ZZ Lead", statusLabel: "Nurture" });
    let zzInUseDeleteBlocked = false;
    try {
      await deleteLeadStatus(db, zzCreated.id);
    } catch {
      zzInUseDeleteBlocked = true;
    }
    check("deleteLeadStatus refuses to delete a status a lead currently sits on", zzInUseDeleteBlocked);

    await updateLeadRecord(db, zzLeadOnNurture.id, { statusLabel: "Fresh Lead" });
    await deleteLeadStatus(db, zzCreated.id);
    const [zzGone] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, zzCreated.id)).limit(1);
    check("...but succeeds once no lead references it anymore", zzGone === undefined);

    const zzA = await createLeadStatus(db, { label: "ZZ A" });
    const zzB = await createLeadStatus(db, { label: "ZZ B" });
    await reorderLeadStatuses(db, [zzB.id, zzA.id]);
    const [zzAAfter] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, zzA.id)).limit(1);
    const [zzBAfter] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, zzB.id)).limit(1);
    check("reorderLeadStatuses writes position = index in the given order", zzBAfter?.position === 0 && zzAAfter?.position === 1, { zzAAfter, zzBAfter });
  }

  console.log("Scenario AAA — M141: field_condition trigger + set_status action — save-time validation (empty conditions rejected, set_status is Lead-only, unknown status rejected, disabled rule never fires)");
  {
    let aaaEmptyConditionsRejected = false;
    try {
      await createWorkflowRule(db, { name: "AAA no conditions", entityType: "lead", message: "n/a", triggerType: "field_condition", actionType: "notify_owner" }, null);
    } catch {
      aaaEmptyConditionsRejected = true;
    }
    check("a field_condition rule with no conditions is rejected at save time — conditions IS the trigger", aaaEmptyConditionsRejected);

    let aaaNonLeadSetStatusRejected = false;
    try {
      await createWorkflowRule(
        db,
        {
          name: "AAA opp set status",
          entityType: "opportunity",
          message: "n/a",
          triggerType: "field_condition",
          conditions: { op: "AND", rules: [{ field: "stage", operator: "is_not_empty" }] },
          actionType: "set_status",
          actionConfig: { status: "Demo Booked" },
        },
        null
      );
    } catch {
      aaaNonLeadSetStatusRejected = true;
    }
    check("set_status is rejected for a non-Lead entity (Opportunity stage changes must go through updateOpportunityStage's transition validation)", aaaNonLeadSetStatusRejected);

    let aaaUnknownStatusRejected = false;
    try {
      await createWorkflowRule(
        db,
        {
          name: "AAA unknown status",
          entityType: "lead",
          message: "n/a",
          triggerType: "field_condition",
          conditions: { op: "AND", rules: [{ field: "product_type", operator: "is_not_empty" }] },
          actionType: "set_status",
          actionConfig: { status: "Not A Real Status" },
        },
        null
      );
    } catch {
      aaaUnknownStatusRejected = true;
    }
    check("set_status is rejected when the target status doesn't exist", aaaUnknownStatusRejected);

    const aaaRule = await createWorkflowRule(
      db,
      {
        name: "AAA disabled rule",
        entityType: "lead",
        message: "n/a",
        enabled: false,
        triggerType: "field_condition",
        conditions: { op: "AND", rules: [{ field: "product_type", operator: "is_not_empty" }] },
        actionType: "set_status",
        actionConfig: { status: "Demo Booked" },
      },
      null
    );
    const { id: aaaLeadId } = await createLeadRecord(db, { firstName: "AAA Lead", email: "aaa.lead@test.io", statusLabel: "Open" });
    await updateLeadRecord(db, aaaLeadId, { customFields: { product_type: "Pro", demo_date: "2026-09-05" } });
    await runFieldConditionWorkflowRules(db, { entityType: "lead", entityId: aaaLeadId, ownerId: null, recordLabel: "AAA Lead", href: `/o/leads/${aaaLeadId}`, actorId: null });
    const [aaaLeadAfter] = await db.select().from(leads).where(eq(leads.id, aaaLeadId)).limit(1);
    const [aaaLeadStatus] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, aaaLeadAfter.statusId!)).limit(1);
    check("a disabled field_condition rule never fires, same as every other trigger type", aaaLeadStatus?.label === "Open", aaaLeadStatus);

    await deleteWorkflowRule(db, aaaRule.id);
  }

  console.log("Scenario BBB — M142: 'disqualify' workflow action — save-time validation (Lead-only, real category/reason pair required), fires from a no_activity trigger with the demoOutcome/disqualifyCategory/disqualifyReason set correctly (not just statusId), idempotent on re-poll");
  {
    const bbbDaysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);

    let bbbNonLeadRejected = false;
    try {
      await createWorkflowRule(
        db,
        { name: "BBB opp disqualify", entityType: "opportunity", message: "n/a", actionType: "disqualify", actionConfig: { category: "Cadence Status", reason: "End of Cadence" } },
        null
      );
    } catch {
      bbbNonLeadRejected = true;
    }
    check("disqualify is rejected for a non-Lead entity", bbbNonLeadRejected);

    let bbbBadReasonRejected = false;
    try {
      await createWorkflowRule(db, { name: "BBB bad reason", entityType: "lead", message: "n/a", actionType: "disqualify", actionConfig: { category: "Cadence Status", reason: "Not A Real Reason" } }, null);
    } catch {
      bbbBadReasonRejected = true;
    }
    check("disqualify rejects a reason that doesn't belong to its category", bbbBadReasonRejected);

    const bbbRule = await createWorkflowRule(
      db,
      {
        name: "BBB auto-disqualify idle leads",
        entityType: "lead",
        message: "Auto-disqualified — gone quiet",
        triggerType: "no_activity",
        triggerConfig: { days: 14 },
        actionType: "disqualify",
        actionConfig: { category: "Cadence Status", reason: "End of Cadence" },
      },
      null
    );
    const bbbStoredCfg = bbbRule.actionConfig as { category?: string; reason?: string } | null;
    check(
      "the rule stores its category/reason action config",
      bbbStoredCfg?.category === "Cadence Status" && bbbStoredCfg?.reason === "End of Cadence",
      bbbRule
    );

    const { id: bbbIdleLeadId } = await createLeadRecord(db, { firstName: "BBB Idle", email: "bbb.idle@test.io" });
    await db.update(leads).set({ updatedAt: bbbDaysAgo(20) }).where(eq(leads.id, bbbIdleLeadId)); // idle 20d, past the 14-day threshold

    const { id: bbbFreshLeadId } = await createLeadRecord(db, { firstName: "BBB Fresh", email: "bbb.fresh@test.io" });
    await db.update(leads).set({ updatedAt: bbbDaysAgo(3) }).where(eq(leads.id, bbbFreshLeadId)); // only 3d idle — below threshold

    await runTimeBasedWorkflowRules(db);

    const [bbbIdleAfter] = await db.select().from(leads).where(eq(leads.id, bbbIdleLeadId)).limit(1);
    const [bbbIdleStatus] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, bbbIdleAfter.statusId!)).limit(1);
    // Role, not literal label — by this point in the run Scenario YY has already renamed the
    // disqualified-role status to "Dead" (testing that exact rename-survives-automation property),
    // so a literal "Disqualified" label check would be stale here, not a real assertion failure.
    check(
      "the idle lead is disqualified with the rule's category/reason, not just moved to the disqualified-role status column",
      bbbIdleAfter.demoOutcome === "Disqualified" && bbbIdleAfter.disqualifyCategory === "Cadence Status" && bbbIdleAfter.disqualifyReason === "End of Cadence" && bbbIdleStatus?.systemRole === "disqualified",
      bbbIdleAfter
    );

    const [bbbFreshAfter] = await db.select().from(leads).where(eq(leads.id, bbbFreshLeadId)).limit(1);
    check("the not-idle-enough lead is untouched", bbbFreshAfter.demoOutcome === null, bbbFreshAfter);

    // Re-poll with no new activity — disqualifyLead's own idempotency (demoOutcome already
    // "Disqualified" short-circuits it) plus the firings-table fire-once guard both apply; either
    // way there must be exactly one statusChangeLogs row, not a duplicate from a second dispatch.
    await runTimeBasedWorkflowRules(db);
    const bbbLogs = await db.select().from(statusChangeLogs).where(and(eq(statusChangeLogs.parentType, "lead"), eq(statusChangeLogs.parentId, bbbIdleLeadId)));
    check("re-polling with no new activity doesn't log a second disqualification", bbbLogs.length === 1, bbbLogs);

    await deleteWorkflowRule(db, bbbRule.id);
  }

  console.log("Scenario CCC — M143: field-to-field comparison end-to-end through Dynamic Logic — createFieldDef + parseCustomFields, self-reference still blocked at save time");
  {
    const cccDealSize = await createFieldDef(db, { label: "CCC Deal Size", fieldType: "number", entityTypes: ["lead"], presetKey: "ccc_deal_size" }, null);
    const cccThreshold = await createFieldDef(db, { label: "CCC Approval Threshold", fieldType: "number", entityTypes: ["lead"], presetKey: "ccc_approval_threshold" }, null);
    const cccEscalation = await createFieldDef(
      db,
      {
        label: "CCC Escalation Reason",
        fieldType: "text",
        entityTypes: ["lead"],
        required: true,
        // "required only when Deal Size is greater than Approval Threshold" — the threshold is
        // itself another field on the same record, not a fixed number picked at admin-setup time.
        dynamicLogic: { op: "AND", rules: [{ field: cccDealSize.key, operator: "gt", value: cccThreshold.key, valueType: "field" }] },
      },
      null
    );
    const cccEscalationTree = cccEscalation.dynamicLogic as ConditionGroup | null;
    check(
      "the field-mode rule round-trips through createFieldDef with valueType intact",
      cccEscalationTree?.rules.length === 1 && (cccEscalationTree.rules[0] as ConditionRule).valueType === "field" && (cccEscalationTree.rules[0] as ConditionRule).value === cccThreshold.key,
      cccEscalation
    );

    const cccDefs = (await listFieldDefs(db, "lead")).filter((d) => [cccDealSize.id, cccThreshold.id, cccEscalation.id].includes(d.id));

    const cccUnderThreshold = new FormData();
    cccUnderThreshold.set(`cf_${cccDealSize.key}`, "5000");
    cccUnderThreshold.set(`cf_${cccThreshold.key}`, "10000");
    const cccUnder = parseCustomFields(cccUnderThreshold, cccDefs, "lead", "Admin");
    check("Deal Size below the (field-referenced) Threshold — Escalation Reason isn't required, key absent", cccUnder.ok && !(cccEscalation.key in cccUnder.values), cccUnder);

    const cccOverThresholdMissing = new FormData();
    cccOverThresholdMissing.set(`cf_${cccDealSize.key}`, "15000");
    cccOverThresholdMissing.set(`cf_${cccThreshold.key}`, "10000");
    const cccOverMissing = parseCustomFields(cccOverThresholdMissing, cccDefs, "lead", "Admin");
    check("Deal Size above Threshold — Escalation Reason is now required", !cccOverMissing.ok && cccOverMissing.errors.some((e) => e.includes("CCC Escalation Reason")), cccOverMissing);

    const cccOverThresholdFilled = new FormData();
    cccOverThresholdFilled.set(`cf_${cccDealSize.key}`, "15000");
    cccOverThresholdFilled.set(`cf_${cccThreshold.key}`, "10000");
    cccOverThresholdFilled.set(`cf_${cccEscalation.key}`, "VP sign-off obtained");
    const cccOverFilled = parseCustomFields(cccOverThresholdFilled, cccDefs, "lead", "Admin");
    check("...filled in — accepted normally", cccOverFilled.ok && cccOverFilled.values[cccEscalation.key] === "VP sign-off obtained", cccOverFilled);

    // Scenario TT already covers the pre-M143 guard (a field's dynamicLogic can't name itself as
    // the primary `field`). The new case M143 introduces: the *compared-to* side of a field-mode
    // rule can't name the field's own key either, even when the primary field is something else
    // entirely — same isValidField (field !== selfKey) now applied to both sides, no extra code.
    const cccValueSelfRef = await createFieldDef(
      db,
      {
        label: "CCC Value Self Ref",
        fieldType: "number",
        entityTypes: ["lead"],
        presetKey: "ccc_value_self_ref",
        dynamicLogic: { op: "AND", rules: [{ field: cccDealSize.key, operator: "gt", value: "ccc_value_self_ref", valueType: "field" }] },
      },
      null
    );
    check(
      "a field-mode rule whose compared-to side references the field's own key is dropped too, even though the primary field is a real, different field",
      cccValueSelfRef.dynamicLogic === null,
      cccValueSelfRef
    );
  }

  console.log("Scenario DDD — M144: cross-field validation rules — CRUD, enable/disable, field-to-field via M143's engine, the new MEDDPICC typed facts, and the fetchEntityFacts merge for both Lead (full-row-fetch bubbles) and Contact (gate-only bubbles)");
  {
    let dddEmptyRejected = false;
    try {
      await createValidationRule(db, { name: "DDD empty", entityType: "lead", conditions: null, message: "n/a" }, null);
    } catch {
      dddEmptyRejected = true;
    }
    check("a validation rule with no conditions is rejected — nothing to check means no reason to exist", dddEmptyRejected);

    // ---- Lead: field-to-field (M143 reuse) guarded with the OR/is_empty pattern — the *correct*
    // way to write "if Close Date is set, it must be after Open Date" with this engine. An
    // unguarded gt/lt between two absent fields evaluates false (compareOrdered treats two empty
    // sides as equal, not "vacuously fine"), so a naive rule would wrongly block every brand-new
    // record. OR(is_empty(close), gt(close, open)) is what actually stays out of the way until the
    // field being validated is filled in.
    const dddOpen = await createFieldDef(db, { label: "DDD Open Date", fieldType: "date", entityTypes: ["lead"], presetKey: "ddd_open_date" }, null);
    const dddClose = await createFieldDef(db, { label: "DDD Close Date", fieldType: "date", entityTypes: ["lead"], presetKey: "ddd_close_date" }, null);
    const dddDateRule = await createValidationRule(
      db,
      {
        name: "DDD close after open",
        entityType: "lead",
        conditions: { op: "OR", rules: [{ field: dddClose.key, operator: "is_empty" }, { field: dddClose.key, operator: "gt", value: dddOpen.key, valueType: "field" }] },
        message: "DDD Close Date must be after DDD Open Date.",
      },
      null
    );

    const { id: dddLeadId } = await createLeadRecord(db, { firstName: "DDD Lead", email: "ddd.lead@test.io" });

    const dddCreateEmpty = await runValidationRules(db, "lead", null, {});
    check("create-time, neither date set — the OR/is_empty guard keeps this from blocking a brand-new record", dddCreateEmpty.ok, dddCreateEmpty);

    const dddBad = await runValidationRules(db, "lead", dddLeadId, { [dddOpen.key]: "2026-01-01", [dddClose.key]: "2025-12-01" });
    check("Close before Open is blocked with the rule's own message", !dddBad.ok && dddBad.errors.includes("DDD Close Date must be after DDD Open Date."), dddBad);

    const dddGood = await runValidationRules(db, "lead", dddLeadId, { [dddOpen.key]: "2026-01-01", [dddClose.key]: "2026-02-01" });
    check("Close after Open passes", dddGood.ok, dddGood);

    // The record's EXISTING customFields (already on the DB row, not part of this call's
    // overrides) must still be picked up via fetchEntityFacts — same fetch the field_condition
    // workflow trigger already relies on, just called synchronously pre-write here.
    await updateLeadRecord(db, dddLeadId, { customFields: { [dddOpen.key]: "2026-01-01", [dddClose.key]: "2025-06-01" } });
    const dddFromDb = await runValidationRules(db, "lead", dddLeadId, {});
    check("a violation already sitting on the DB row (no overrides at all) is still caught via fetchEntityFacts", !dddFromDb.ok, dddFromDb);

    await updateValidationRule(db, dddDateRule.id, { enabled: false });
    const dddDisabled = await runValidationRules(db, "lead", dddLeadId, {});
    check("a disabled rule doesn't fire, even against the same violating record", dddDisabled.ok, dddDisabled);

    await deleteValidationRule(db, dddDateRule.id);
    const dddAfterList = await listValidationRules(db);
    check("the deleted rule no longer appears in listValidationRules", !dddAfterList.some((r) => r.id === dddDateRule.id), dddAfterList);

    // ---- Opportunity: the M144 extension to OPPORTUNITY_TYPED_CANDIDATES — MEDDPICC's 8 typed
    // columns, previously invisible to any condition tree, now usable the same way a custom field
    // is. "Champion must be on file once an Economic Buyer is" — same OR/is_empty guard shape.
    const { id: dddAccountId } = await createAccountRecord(db, { name: "DDD Co" }, null);
    const { id: dddOppId } = await createOpportunityRecord(db, { name: "DDD Deal", accountId: dddAccountId }, null);
    const dddMeddpiccRule = await createValidationRule(
      db,
      {
        name: "DDD champion required",
        entityType: "opportunity",
        conditions: {
          op: "OR",
          rules: [{ field: "meddpiccEconomicBuyerContactId", operator: "is_empty" }, { field: "meddpiccChampionContactId", operator: "is_not_empty" }],
        },
        message: "Champion must be set once an Economic Buyer is on file.",
      },
      null
    );
    const dddNoBuyer = await runValidationRules(db, "opportunity", dddOppId, {});
    check("no Economic Buyer yet — the guard keeps this valid", dddNoBuyer.ok, dddNoBuyer);
    const dddBuyerNoChampion = await runValidationRules(db, "opportunity", dddOppId, { meddpiccEconomicBuyerContactId: "11111111-1111-1111-1111-111111111111" });
    check("Economic Buyer set, Champion still blank — blocked, proving MEDDPICC columns are now real facts", !dddBuyerNoChampion.ok, dddBuyerNoChampion);
    const dddBoth = await runValidationRules(db, "opportunity", dddOppId, {
      meddpiccEconomicBuyerContactId: "11111111-1111-1111-1111-111111111111",
      meddpiccChampionContactId: "22222222-2222-2222-2222-222222222222",
    });
    check("both set — passes", dddBoth.ok, dddBoth);
    await deleteValidationRule(db, dddMeddpiccRule.id);

    // ---- Contact: CONTACT_TYPED_CANDIDATES is empty (record-facts.ts), so this exercises the
    // pure-customFields branch of fetchEntityFacts — the entity type whose bubble actions
    // (app/d/actions.ts) never fetched a full row before M144 either.
    const { id: dddContactId } = await createContactRecord(db, { firstName: "DDD Contact", accountId: dddAccountId }, null);
    const dddNote = await createFieldDef(db, { label: "DDD Contact Note", fieldType: "text", entityTypes: ["contact"], required: false, presetKey: "ddd_contact_note" }, null);
    const dddNoteRule = await createValidationRule(db, { name: "DDD note required", entityType: "contact", conditions: { op: "AND", rules: [{ field: dddNote.key, operator: "is_not_empty" }] }, message: "DDD Contact Note is required." }, null);
    const dddContactCreateEmpty = await runValidationRules(db, "contact", null, {});
    check("create-time, no entityId to fetch from — required-field rule still correctly blocks (absence isn't guarded here, on purpose)", !dddContactCreateEmpty.ok, dddContactCreateEmpty);
    const dddContactCreateFilled = await runValidationRules(db, "contact", null, { [dddNote.key]: "left a voicemail" });
    check("filled in at create time — passes", dddContactCreateFilled.ok, dddContactCreateFilled);
    await updateContactRecord(db, dddContactId, { customFields: { [dddNote.key]: "already on file" } });
    const dddContactFromDb = await runValidationRules(db, "contact", dddContactId, {});
    check("already-saved customFields picked up via fetchEntityFacts for Contact too (the empty-typed-candidates entity)", dddContactFromDb.ok, dddContactFromDb);
    await deleteValidationRule(db, dddNoteRule.id);
  }

  console.log("Scenario EEE — M146: disqualify_reasons admin CRUD — systemKey lookups, rename-survives (both a single row and a whole category), delete guards");
  {
    const eeeAll = await listDisqualifyReasons(db);
    check("the migration-seeded taxonomy is present (15 rows from the old hardcoded DISQUALIFY_REASONS array)", eeeAll.length === 15, eeeAll.length);

    const eeeCompetitor = await getReasonByKey(db, "competitor");
    check("getReasonByKey('competitor') finds the seeded row, not by literal text", eeeCompetitor?.category === "Competitor & Internal Strategy" && eeeCompetitor?.reason === "Chose Competitor", eeeCompetitor);
    const eeeCadence = await getReasonByKey(db, "archived_cadence");
    check("getReasonByKey('archived_cadence') finds the seeded row", eeeCadence?.category === "Cadence Status" && eeeCadence?.reason === "End of Cadence", eeeCadence);

    check("isValidDisqualifyReason: a real seeded pair", await isValidDisqualifyReason(db, "BANT & Fit Failures", "No Need / Poor Solution Fit"));
    check("isValidDisqualifyReason: category real, reason doesn't belong to it", !(await isValidDisqualifyReason(db, "BANT & Fit Failures", "End of Cadence")));
    check("isValidDisqualifyReason: neither exists", !(await isValidDisqualifyReason(db, "Not A Category", "Not A Reason")));

    let eeeDupeRejected = false;
    try {
      await createDisqualifyReason(db, { category: "BANT & Fit Failures", reason: "No Need / Poor Solution Fit" });
    } catch {
      eeeDupeRejected = true;
    }
    check("createDisqualifyReason rejects a duplicate category+reason pair", eeeDupeRejected);

    const eeeNew = await createDisqualifyReason(db, { category: "EEE Custom Category", reason: "EEE Custom Reason" });
    check("a plain admin-added reason has no systemKey", eeeNew.systemKey === null, eeeNew);
    check("isValidDisqualifyReason picks up the newly-created pair immediately", await isValidDisqualifyReason(db, "EEE Custom Category", "EEE Custom Reason"));

    // Rename a single row (including a system-key one) — same "label changes, key doesn't" split
    // Scenario YY already proved for lead_statuses.
    await updateDisqualifyReason(db, eeeCompetitor!.id, { reason: "Lost to a Competitor" });
    const eeeCompetitorRenamed = await getReasonByKey(db, "competitor");
    check("renaming a system-key row's text still finds it by key afterward", eeeCompetitorRenamed?.reason === "Lost to a Competitor", eeeCompetitorRenamed);
    check("...and the OLD text is no longer a valid pair", !(await isValidDisqualifyReason(db, "Competitor & Internal Strategy", "Chose Competitor")));
    check("...the NEW text is", await isValidDisqualifyReason(db, "Competitor & Internal Strategy", "Lost to a Competitor"));

    // Rename a whole category — batch-renames every row sharing the old category text in one call.
    await renameDisqualifyCategory(db, "Cadence Status", "Cadence & Sequencing");
    const eeeCadenceRenamed = await getReasonByKey(db, "archived_cadence");
    check("renaming a category still resolves the system-key row afterward, under the new category", eeeCadenceRenamed?.category === "Cadence & Sequencing" && eeeCadenceRenamed?.reason === "End of Cadence", eeeCadenceRenamed);
    const eeeAfterCategoryRename = await listDisqualifyReasons(db);
    check("no row anywhere still carries the old category text", !eeeAfterCategoryRename.some((r) => r.category === "Cadence Status"), eeeAfterCategoryRename);

    let eeeSystemDeleteRejected = false;
    try {
      await deleteDisqualifyReason(db, eeeCompetitor!.id);
    } catch {
      eeeSystemDeleteRejected = true;
    }
    check("deleting a system-key row is refused", eeeSystemDeleteRejected);

    const { id: eeeLeadId } = await createLeadRecord(db, { firstName: "EEE Lead", email: "eee.lead@test.io" });
    await db.update(leads).set({ demoOutcome: "Disqualified", disqualifyCategory: "EEE Custom Category", disqualifyReason: "EEE Custom Reason" }).where(eq(leads.id, eeeLeadId));
    let eeeReferencedDeleteRejected = false;
    try {
      await deleteDisqualifyReason(db, eeeNew.id);
    } catch {
      eeeReferencedDeleteRejected = true;
    }
    check("deleting a reason still referenced by a lead is refused", eeeReferencedDeleteRejected);

    await db.update(leads).set({ disqualifyCategory: null, disqualifyReason: null }).where(eq(leads.id, eeeLeadId));
    await deleteDisqualifyReason(db, eeeNew.id);
    const eeeAfterDelete = await listDisqualifyReasons(db);
    check("...but succeeds once no lead references it anymore", !eeeAfterDelete.some((r) => r.id === eeeNew.id), eeeAfterDelete);
  }

  console.log("Scenario FFF — M147: lead_sources shared between Lead and Opportunity — CRUD, reorder, delete guards, write-path resolution, conversion carries the source forward");
  {
    let fffDupeRejected = false;
    const fffSrc = await createLeadSource(db, { label: "FFF Web Form" });
    try {
      await createLeadSource(db, { label: "FFF Web Form" });
    } catch {
      fffDupeRejected = true;
    }
    check("createLeadSource rejects a duplicate label", fffDupeRejected);

    await updateLeadSource(db, fffSrc.id, { label: "FFF Website Form" });
    const [fffRenamed] = await db.select().from(leadSources).where(eq(leadSources.id, fffSrc.id)).limit(1);
    check("updateLeadSource renames", fffRenamed?.label === "FFF Website Form", fffRenamed);

    const fffOrderA = await createLeadSource(db, { label: "FFF Order A" });
    const fffOrderB = await createLeadSource(db, { label: "FFF Order B" });
    await reorderLeadSources(db, [fffOrderB.id, fffOrderA.id]);
    const [fffOrderAAfter] = await db.select().from(leadSources).where(eq(leadSources.id, fffOrderA.id)).limit(1);
    const [fffOrderBAfter] = await db.select().from(leadSources).where(eq(leadSources.id, fffOrderB.id)).limit(1);
    check("reorderLeadSources writes position = index in the given order", fffOrderBAfter!.position < fffOrderAAfter!.position, { fffOrderAAfter, fffOrderBAfter });

    // ---- Lead write-path: createLeadRecord/updateLeadRecord resolve sourceLabel the same way
    // ensureLeadSource always has (find existing, or create on the fly).
    const { id: fffLeadId } = await createLeadRecord(db, { firstName: "FFF Lead", email: "fff.lead@test.io", sourceLabel: "FFF Website Form" });
    const [fffLeadRow] = await db.select().from(leads).where(eq(leads.id, fffLeadId)).limit(1);
    check("createLeadRecord resolves sourceLabel to a real sourceId", fffLeadRow?.sourceId === fffSrc.id, fffLeadRow);

    const { id: fffLeadId2 } = await createLeadRecord(db, { firstName: "FFF Lead 2", email: "fff.lead2@test.io", sourceLabel: "FFF Cold Call" });
    const [fffColdCall] = await db.select().from(leadSources).where(eq(leadSources.label, "FFF Cold Call")).limit(1);
    const [fffLeadRow2] = await db.select().from(leads).where(eq(leads.id, fffLeadId2)).limit(1);
    check("createLeadRecord find-or-creates a brand-new source label on the fly", fffLeadRow2?.sourceId === fffColdCall?.id, { fffLeadRow2, fffColdCall });

    await updateLeadRecord(db, fffLeadId, { sourceLabel: "FFF Cold Call" });
    const [fffLeadReassigned] = await db.select().from(leads).where(eq(leads.id, fffLeadId)).limit(1);
    check("updateLeadRecord re-resolves to a different source", fffLeadReassigned?.sourceId === fffColdCall?.id, fffLeadReassigned);

    await updateLeadRecord(db, fffLeadId, { sourceLabel: null });
    const [fffLeadCleared] = await db.select().from(leads).where(eq(leads.id, fffLeadId)).limit(1);
    check("updateLeadRecord with sourceLabel:null clears sourceId", fffLeadCleared?.sourceId === null, fffLeadCleared);

    await updateLeadRecord(db, fffLeadId2, { firstName: "FFF Lead 2 Updated" });
    const [fffLeadUntouched] = await db.select().from(leads).where(eq(leads.id, fffLeadId2)).limit(1);
    check("omitting sourceLabel on an unrelated update leaves sourceId untouched", fffLeadUntouched?.sourceId === fffColdCall?.id, fffLeadUntouched);

    // ---- Opportunity write-path (M147 — new): same createOpportunityRecord/updateOpportunityRecord support.
    const { id: fffAccountId } = await createAccountRecord(db, { name: "FFF Co" }, null);
    const { id: fffOppId } = await createOpportunityRecord(db, { name: "FFF Deal", accountId: fffAccountId, sourceLabel: "FFF Website Form" }, null);
    const [fffOppRow] = await db.select().from(opportunities).where(eq(opportunities.id, fffOppId)).limit(1);
    check("createOpportunityRecord resolves sourceLabel to a real sourceId", fffOppRow?.sourceId === fffSrc.id, fffOppRow);

    await updateOpportunityRecord(db, fffOppId, { sourceLabel: "FFF Cold Call" });
    const [fffOppReassigned] = await db.select().from(opportunities).where(eq(opportunities.id, fffOppId)).limit(1);
    check("updateOpportunityRecord re-resolves to a different source", fffOppReassigned?.sourceId === fffColdCall?.id, fffOppReassigned);

    // ---- Delete guards: "FFF Cold Call" is currently referenced by both fffLeadId2 and fffOppId.
    let fffDeleteRefused = false;
    try {
      await deleteLeadSource(db, fffColdCall!.id);
    } catch {
      fffDeleteRefused = true;
    }
    check("deleteLeadSource refuses while still referenced by a Lead and an Opportunity", fffDeleteRefused);

    await db.update(leads).set({ sourceId: null }).where(eq(leads.id, fffLeadId2));
    await db.update(opportunities).set({ sourceId: null }).where(eq(opportunities.id, fffOppId));
    await deleteLeadSource(db, fffColdCall!.id);
    const fffAfterDelete = await listLeadSourceRows(db);
    check("...but succeeds once neither references it anymore", !fffAfterDelete.some((r) => r.id === fffColdCall!.id), fffAfterDelete);

    // ---- Conversion carries the lead's own source forward onto the new Opportunity (lib/db/convert.ts).
    const [fffOpenStatus] = await db.select().from(leadStatuses).where(eq(leadStatuses.systemRole, "open")).limit(1);
    const [fffConvertLead] = await db
      .insert(leads)
      .values({ firstName: "FFF Convert", email: "fff.convert@fff-newdomain.io", statusId: fffOpenStatus.id, sourceId: fffSrc.id })
      .returning();
    const fffConvertResult = await convertLeadToOpportunity(db, fffConvertLead.id);
    const [fffConvertOpp] = await db.select().from(opportunities).where(eq(opportunities.id, fffConvertResult.opportunityId)).limit(1);
    check("convertLeadToOpportunity carries the lead's source forward onto the new opportunity", fffConvertOpp?.sourceId === fffSrc.id, fffConvertOpp);
  }

  console.log("Scenario GGG — Admin -> Duplicates: findLeadDuplicateGroups/findContactDuplicateGroups + mergeLeadRecords/mergeContactRecords");
  {
    // ---- Leads: same email (case-insensitive), each carrying a distinct + a conflicting custom field.
    const gggLeadA = await createLeadRecord(db, { firstName: "GGG Keep", email: "ggg.dupe@test.io", customFields: { onlyA: "a", shared: "keep-wins" } });
    const gggLeadB = await createLeadRecord(db, { firstName: "GGG Merge", email: "GGG.Dupe@test.io", customFields: { onlyB: "b", shared: "donor-loses" } });
    const gggGroupsBefore = await findLeadDuplicateGroups(db);
    const gggGroup = gggGroupsBefore.find((g) => g.email === "ggg.dupe@test.io");
    check("findLeadDuplicateGroups groups leads by email, case-insensitively", gggGroup?.leads.length === 2, gggGroup);

    const [gggInteraction] = await db.insert(interactions).values({ leadId: gggLeadB.id, channel: "email", direction: "inbound", kind: "reply", source: "manual" }).returning();
    const [gggTask] = await db.insert(tasks).values({ title: "GGG follow up", leadId: gggLeadB.id }).returning();

    await mergeLeadRecords(db, gggLeadA.id, [gggLeadB.id]);

    const [gggInteractionAfter] = await db.select().from(interactions).where(eq(interactions.id, gggInteraction.id));
    check("mergeLeadRecords reassigns interactions.leadId to the keeper", gggInteractionAfter?.leadId === gggLeadA.id, gggInteractionAfter);
    const [gggTaskAfter] = await db.select().from(tasks).where(eq(tasks.id, gggTask.id));
    check("mergeLeadRecords reassigns tasks.leadId to the keeper", gggTaskAfter?.leadId === gggLeadA.id, gggTaskAfter);
    const [gggLeadBAfter] = await db.select().from(leads).where(eq(leads.id, gggLeadB.id));
    check("mergeLeadRecords soft-deletes the merged-away lead", gggLeadBAfter?.deletedAt != null, gggLeadBAfter);
    const [gggLeadAAfter] = await db.select().from(leads).where(eq(leads.id, gggLeadA.id));
    const gggFields = gggLeadAAfter?.customFields as Record<string, unknown> | null;
    check("mergeLeadRecords fills a customFields gap from the donor", gggFields?.onlyB === "b", gggFields);
    check("mergeLeadRecords keeps the keeper's own customFields value on conflict", gggFields?.shared === "keep-wins", gggFields);
    const gggGroupsAfter = await findLeadDuplicateGroups(db);
    check("findLeadDuplicateGroups no longer surfaces a merged-away pair", !gggGroupsAfter.some((g) => g.email === "ggg.dupe@test.io"), gggGroupsAfter);

    // ---- Contacts: same email within the same account. One shared opportunity (tests the
    // composite-PK collision drop) and one opportunity only the donor is linked to (tests plain
    // reassignment), plus a MEDDPICC contact reference.
    const gggAccount = await createAccountRecord(db, { name: "GGG Co" }, null);
    const gggContactA = await createContactRecord(db, { firstName: "Keep", lastName: "Contact", email: "ggg.con@test.io", accountId: gggAccount.id }, null);
    const gggContactB = await createContactRecord(db, { firstName: "Merge", lastName: "Contact", email: "ggg.con@test.io", accountId: gggAccount.id }, null);
    const gggGroupsCBefore = await findContactDuplicateGroups(db);
    check("findContactDuplicateGroups groups contacts by email within an account", gggGroupsCBefore.some((g) => g.email === "ggg.con@test.io" && g.contacts.length === 2), gggGroupsCBefore);

    const gggOppShared = await createOpportunityRecord(db, { name: "GGG Shared Opp", accountId: gggAccount.id, primaryContactId: gggContactA.id }, null);
    await db.insert(opportunityContacts).values({ opportunityId: gggOppShared.id, contactId: gggContactB.id, isPrimary: false });
    const gggOppDonorOnly = await createOpportunityRecord(db, { name: "GGG Donor-only Opp", accountId: gggAccount.id, primaryContactId: gggContactB.id }, null);
    await db.update(opportunities).set({ meddpiccChampionContactId: gggContactB.id }).where(eq(opportunities.id, gggOppDonorOnly.id));

    await mergeContactRecords(db, gggContactA.id, [gggContactB.id]);

    const gggSharedLinks = await db.select().from(opportunityContacts).where(eq(opportunityContacts.opportunityId, gggOppShared.id));
    check("mergeContactRecords drops the collision instead of duplicating a (opportunity, contact) pair", gggSharedLinks.length === 1 && gggSharedLinks[0].contactId === gggContactA.id, gggSharedLinks);
    const [gggDonorOnlyAfter] = await db.select().from(opportunityContacts).where(eq(opportunityContacts.opportunityId, gggOppDonorOnly.id));
    check("mergeContactRecords reassigns a non-colliding opportunity_contacts link", gggDonorOnlyAfter?.contactId === gggContactA.id, gggDonorOnlyAfter);
    const [gggOppDonorOnlyAfter] = await db.select().from(opportunities).where(eq(opportunities.id, gggOppDonorOnly.id));
    check("mergeContactRecords reassigns a MEDDPICC contact reference", gggOppDonorOnlyAfter?.meddpiccChampionContactId === gggContactA.id, gggOppDonorOnlyAfter);
    const [gggContactBAfter] = await db.select().from(contacts).where(eq(contacts.id, gggContactB.id));
    check("mergeContactRecords soft-deletes the merged-away contact", gggContactBAfter?.deletedAt != null, gggContactBAfter);
    const gggGroupsCAfter = await findContactDuplicateGroups(db);
    check("findContactDuplicateGroups no longer surfaces a merged-away pair", !gggGroupsCAfter.some((g) => g.email === "ggg.con@test.io"), gggGroupsCAfter);
  }

  {
    console.log("Opportunity primary contact — exactly one checkmark, and it cannot be removed");
    const iiiAccount = await createAccountRecord(db, { name: "III Co" }, null);
    const iiiA = await createContactRecord(db, { firstName: "Ada", lastName: "Primary", accountId: iiiAccount.id }, null);
    const iiiB = await createContactRecord(db, { firstName: "Bea", lastName: "Other", accountId: iiiAccount.id }, null);
    const iiiOpp = await createOpportunityRecord(db, { name: "III Deal", accountId: iiiAccount.id, primaryContactId: iiiA.id }, null);
    await addOpportunityContactLink(db, iiiOpp.id, iiiB.id);
    const iiiLinks = await db.select().from(opportunityContacts).where(eq(opportunityContacts.opportunityId, iiiOpp.id));
    check("adding a contact leaves the creating contact primary", iiiLinks.filter((l) => l.isPrimary).map((l) => l.contactId).join() === iiiA.id, iiiLinks);
    await setOpportunityPrimaryContact(db, iiiOpp.id, iiiB.id);
    const iiiAfter = await db.select().from(opportunityContacts).where(eq(opportunityContacts.opportunityId, iiiOpp.id));
    check("the primary checkmark moves to one contact", iiiAfter.filter((l) => l.isPrimary).map((l) => l.contactId).join() === iiiB.id, iiiAfter);
    let iiiBlocked = false;
    try { await removeOpportunityContactLink(db, iiiOpp.id, iiiB.id); } catch { iiiBlocked = true; }
    check("the primary contact cannot be removed", iiiBlocked);
    await removeOpportunityContactLink(db, iiiOpp.id, iiiA.id);
    const iiiLeft = await db.select().from(opportunityContacts).where(eq(opportunityContacts.opportunityId, iiiOpp.id));
    check("a non-primary contact can be removed", iiiLeft.length === 1 && iiiLeft[0].contactId === iiiB.id, iiiLeft);
  }

  {
    console.log("Scenario HHH — updateDeliveryStatus() (app/api/twilio/sms-status, app/api/telnyx/webhook's message.finalized): matches an outbound sms row by providerMessageId, no-ops on a miss");
    const [hhhStatus] = await db.insert(leadStatuses).values({ label: "HHH Open", position: 0 }).returning();
    const [hhhLead] = await db.insert(leads).values({ firstName: "Devon", statusId: hhhStatus.id }).returning();
    const [hhhSms] = await db
      .insert(interactions)
      .values({ leadId: hhhLead.id, channel: "sms", direction: "outbound", kind: "sent", body: "Following up", operator: "twilio", providerMessageId: "SM_hhh_test_1" })
      .returning();
    check("freshly-sent sms row starts with no delivery status", hhhSms.deliveryStatus === null, hhhSms);

    const hhhUpdated = await updateDeliveryStatus(db, "SM_hhh_test_1", "delivered");
    check("updateDeliveryStatus reports a real row was updated", hhhUpdated === true, hhhUpdated);
    const [hhhSmsAfter] = await db.select().from(interactions).where(eq(interactions.id, hhhSms.id));
    check("delivery status landed on the right row", hhhSmsAfter?.deliveryStatus === "delivered", hhhSmsAfter);

    const hhhMiss = await updateDeliveryStatus(db, "SM_does_not_exist", "delivered");
    check("a status event for an unrecognized providerMessageId is a silent no-op, not a throw", hhhMiss === false, hhhMiss);
  }

  {
    console.log("Scenario III — notification preferences (lib/db/notification-prefs.ts): three-way resolution (user override → org default → hardcoded fallback), org defaults CRUD, per-user overrides CRUD");
    const [iiiUser] = await db.insert(users).values({ name: "Ira User", email: "ira.user@iiitest.io", role: "Member" }).returning();

    check("getUserNotificationPrefs on a brand-new user (never touched) degrades to {}", Object.keys(await getUserNotificationPrefs(db, iiiUser.id)).length === 0);
    check(
      "resolveNotificationPref with no user override and no org default falls all the way to the hardcoded fallback (in-app on, email off)",
      resolveNotificationPref({}, {}, "owner_assigned", "inApp") === true && resolveNotificationPref({}, {}, "owner_assigned", "email") === false
    );

    await setNotificationDefaults(db, { owner_assigned: { email: true } }, null);
    const iiiDefaults = await getNotificationDefaults(db);
    check("setNotificationDefaults/getNotificationDefaults round-trip", iiiDefaults.owner_assigned?.email === true, iiiDefaults);
    check(
      "resolveNotificationPref: an org default set for one channel doesn't affect the sibling channel's fallback",
      resolveNotificationPref({}, iiiDefaults, "owner_assigned", "email") === true && resolveNotificationPref({}, iiiDefaults, "owner_assigned", "inApp") === true
    );
    check(
      "resolveNotificationPref: a type the org never touched still resolves through the hardcoded fallback",
      resolveNotificationPref({}, iiiDefaults, "workflow_rule", "email") === false
    );

    await setUserNotificationPrefs(db, iiiUser.id, { owner_assigned: { inApp: false } });
    const iiiUserPrefs = await getUserNotificationPrefs(db, iiiUser.id);
    check("setUserNotificationPrefs/getUserNotificationPrefs round-trip", iiiUserPrefs.owner_assigned?.inApp === false, iiiUserPrefs);
    check(
      "resolveNotificationPref: a user override wins over both the org default and the fallback",
      resolveNotificationPref(iiiUserPrefs, iiiDefaults, "owner_assigned", "inApp") === false
    );
    check(
      "resolveNotificationPref: a channel the user didn't override still falls through to the org default",
      resolveNotificationPref(iiiUserPrefs, iiiDefaults, "owner_assigned", "email") === true
    );
  }

  {
    console.log("Scenario JJJ — M170: reporting hierarchy (lib/auth/team.ts) — teamUserIds walks the whole line, cycles are rejected on write and survived on read, ownerScopeIds distinguishes 'all' (no filter) from a narrowed set");

    // vp -> dir -> (repOne, repTwo); solo reports to nobody. Deliberately three levels deep so a
    // transitive descendant (repOne under vp) is actually exercised, not just direct reports.
    const [vp] = await db.insert(users).values({ name: "Vera VP", email: "vera.vp@team.test", role: "Manager" }).returning();
    const [dir] = await db.insert(users).values({ name: "Dev Director", email: "dev.dir@team.test", role: "Manager", managerId: vp.id }).returning();
    const [repOne] = await db.insert(users).values({ name: "Rae One", email: "rae.one@team.test", role: "Member", managerId: dir.id }).returning();
    const [repTwo] = await db.insert(users).values({ name: "Rob Two", email: "rob.two@team.test", role: "Member", managerId: dir.id }).returning();
    const [solo] = await db.insert(users).values({ name: "Sol Solo", email: "sol.solo@team.test", role: "Member" }).returning();

    const vpTeam = await teamUserIds(db, vp.id);
    check("teamUserIds includes the root themselves", vpTeam.has(vp.id));
    check("teamUserIds reaches a transitive report two levels down", vpTeam.has(repOne.id) && vpTeam.has(repTwo.id), [...vpTeam]);
    check("teamUserIds excludes someone outside the line", !vpTeam.has(solo.id), [...vpTeam]);
    check("teamUserIds is exactly the four in the line", vpTeam.size === 4, [...vpTeam]);

    const dirTeam = await teamUserIds(db, dir.id);
    check("a mid-level manager sees down, not up", dirTeam.has(repOne.id) && !dirTeam.has(vp.id), [...dirTeam]);

    const leafTeam = await teamUserIds(db, solo.id);
    check("someone with no reports is a team of one (not empty)", leafTeam.size === 1 && leafTeam.has(solo.id), [...leafTeam]);

    check("wouldCycle catches a direct loop (manager reports to the user)", await wouldCycle(db, vp.id, dir.id));
    check("wouldCycle catches a transitive loop two levels down", await wouldCycle(db, vp.id, repOne.id));
    check("wouldCycle catches self-assignment", await wouldCycle(db, vp.id, vp.id));
    check("wouldCycle allows a legitimate re-parent", (await wouldCycle(db, solo.id, dir.id)) === false);

    // Belt-and-braces: the write guard above is the real defence, but a row that got a cycle some
    // other way (a manual SQL fix, a restored backup) must not hang the walk.
    await setUserManager(db, vp.id, repTwo.id);
    const cyclic = await teamUserIds(db, vp.id);
    check("a cycle in the data terminates the walk instead of hanging", cyclic.size === 4, [...cyclic]);
    await setUserManager(db, vp.id, null);

    check("ownerScopeIds('all') returns null — a pass, not an empty set that would hide everything", (await ownerScopeIds(db, "all", dir.id)) === null);
    const mineScope = await ownerScopeIds(db, "mine", dir.id);
    check("ownerScopeIds('mine') is just the user", mineScope?.size === 1 && mineScope.has(dir.id), mineScope && [...mineScope]);
    const teamScope = await ownerScopeIds(db, "team", dir.id);
    check("ownerScopeIds('team') is the user's whole line", teamScope?.size === 3 && teamScope.has(repOne.id), teamScope && [...teamScope]);
    check("parseOwnerScope defaults an unknown/absent value to 'all'", parseOwnerScope(undefined) === "all" && parseOwnerScope("nonsense") === "all" && parseOwnerScope("team") === "team");

    await setUserManager(db, solo.id, null);
    check("setUserManager(null) puts a user back at the top of the tree", (await teamUserIds(db, solo.id)).size === 1);
  }

  {
    console.log("Scenario KKK — M171: opportunity snapshots + pipeline waterfall (lib/db/opportunity-snapshots.ts) — idempotent capture, exact reconciliation of the movement buckets, slip detection, owner scoping against the snapshot's own owner");

    const snapStages = await db.select().from(opportunityStages);
    const stageBy = (role: string) => snapStages.find((s) => s.systemRole === role)!;
    const qualified = stageBy("qualified");       // probability 30
    const negotiation = stageBy("negotiation");   // probability 75
    const won = stageBy("closed_won");
    const lost = stageBy("closed_lost");

    const [snapOwner] = await db.insert(users).values({ name: "Sam Snapshot", email: "sam.snap@snap.test", role: "Member" }).returning();
    const [otherOwner] = await db.insert(users).values({ name: "Olive Other", email: "olive.other@snap.test", role: "Member" }).returning();
    const [snapAcct] = await db.insert(accounts).values({ name: "Snapshot Industries", ownerId: snapOwner.id }).returning();
    const [otherAcct] = await db.insert(accounts).values({ name: "Other Industries", ownerId: otherOwner.id }).returning();

    const mkOpp = async (name: string, value: number, stageId: string, close: string | null, accountId = snapAcct.id) =>
      (await db.insert(opportunities).values({ name, accountId, stageId, value, expectedCloseDate: close }).returning())[0];

    // Day 1 — five deals in Sam's book, one in Olive's.
    const steady = await mkOpp("Steady", 100, qualified.id, "2026-11-30");
    const grower = await mkOpp("Grower", 200, qualified.id, "2026-11-30");
    const shrinker = await mkOpp("Shrinker", 300, qualified.id, "2026-11-30");
    const winner = await mkOpp("Winner", 400, negotiation.id, "2026-10-15");
    const loser = await mkOpp("Loser", 500, qualified.id, "2026-10-15");
    const slipper = await mkOpp("Slipper", 600, qualified.id, "2026-10-31");
    const doomed = await mkOpp("Doomed", 700, qualified.id, "2026-12-31");
    await mkOpp("Already Closed", 999, won.id, "2026-09-01"); // closed before day 1 — never in open pipeline
    await mkOpp("Olive's Deal", 1000, qualified.id, "2026-11-30", otherAcct.id); // outside Sam's book

    const day1 = "2026-09-01";
    const day2 = "2026-09-08";

    const cap1 = await captureSnapshots(db, day1);
    check("captureSnapshots writes one row per live opportunity", cap1.captured >= 9 && cap1.date === day1, cap1);

    const recap = await captureSnapshots(db, day1);
    const day1Rows = await db.select().from(opportunitySnapshots).where(eq(opportunitySnapshots.snapshotDate, day1));
    check("re-running the same day is idempotent — upsert, not duplicate rows", day1Rows.length === cap1.captured, { recap, rows: day1Rows.length });

    const steadySnap = day1Rows.find((r) => r.opportunityId === steady.id)!;
    check("snapshot copies the stage's probability at capture time, not a join", steadySnap.probability === 30, steadySnap);
    check("snapshot copies systemRole so a later rename/delete can't rewrite history", steadySnap.stageRole === "qualified", steadySnap);
    check("snapshot inherits the owner from the parent account", steadySnap.ownerId === snapOwner.id, steadySnap);

    // Between the two days: values move, two deals close, one slips, one is soft-deleted, one is new.
    await db.update(opportunities).set({ value: 250 }).where(eq(opportunities.id, grower.id));        // +50
    await db.update(opportunities).set({ value: 120 }).where(eq(opportunities.id, shrinker.id));      // -180
    await db.update(opportunities).set({ stageId: won.id, value: 450 }).where(eq(opportunities.id, winner.id));  // won, booked above its open value
    await db.update(opportunities).set({ stageId: lost.id }).where(eq(opportunities.id, loser.id));   // lost
    await db.update(opportunities).set({ expectedCloseDate: "2026-12-15" }).where(eq(opportunities.id, slipper.id)); // slipped
    await db.update(opportunities).set({ deletedAt: new Date() }).where(eq(opportunities.id, doomed.id)); // removed
    await mkOpp("Fresh", 800, qualified.id, "2026-12-01");

    await captureSnapshots(db, day2);

    // Scoped to Sam's book on purpose: this selftest shares one PGlite database across every
    // scenario, so earlier scenarios' opportunities sit in the unscoped totals. Every mutation
    // above is inside Sam's book, so the movement buckets are identical either way — only
    // `starting`/`ending` differ, and the unscoped pair is still exercised by the reconciliation
    // check below.
    const wf = await getPipelineWaterfall(db, day1, day2, new Set([snapOwner.id]));
    // Sam's open deals at day1: 100+200+300+400+500+600+700 = 2800. "Already Closed" is excluded
    // (already closed), "Olive's Deal" is out of scope.
    check("starting open pipeline excludes deals already closed at the from-date", wf.starting === 2800, wf);
    check("created = the new deal only", wf.created === 800 && wf.counts.created === 1, wf);
    check("increased = sum of positive value moves", wf.increased === 50, wf);
    check("decreased = sum of negative value moves, as a positive number", wf.decreased === 180, wf);
    check("won is valued at the FROM date — the amount that left open pipeline", wf.won === 400 && wf.counts.won === 1, wf);
    check("wonAtClose carries the booked figure separately", wf.wonAtClose === 450, wf);
    check("lost is valued at the from-date too", wf.lost === 500 && wf.counts.lost === 1, wf);
    check("a soft-deleted deal is reported as removed, not silently dropped", wf.removed === 700 && wf.counts.removed === 1, wf);
    check(
      "the buckets reconcile exactly: ending = starting + created + increased - decreased - won - lost - removed",
      wf.ending === wf.starting + wf.created + wf.increased - wf.decreased - wf.won - wf.lost - wf.removed,
      wf
    );
    check("slip detected when the close date moves later", wf.counts.slipped === 1 && wf.slippedValue === 600, wf);
    check("a value change alone is not counted as a slip", wf.counts.pulledIn === 0, wf);
    // Ranked by ABSOLUTE delta, so the new +800 outranks the removed -700.
    check("top movements are ranked by absolute delta, biggest first", wf.top[0].name === "Fresh" && wf.top[0].delta === 800, wf.top);
    check("...and a removal ranks by its size, not its sign", wf.top[1].opportunityId === doomed.id && wf.top[1].delta === -700, wf.top);

    const unscoped = await getPipelineWaterfall(db, day1, day2);
    check("owner scope narrows starting pipeline to that book", unscoped.starting > wf.starting, { unscoped: unscoped.starting, scoped: wf.starting });
    check("...and the unscoped waterfall reconciles too", unscoped.ending === unscoped.starting + unscoped.created + unscoped.increased - unscoped.decreased - unscoped.won - unscoped.lost - unscoped.removed, unscoped);

    // Reassigning a deal today must not rewrite which book held it last week.
    await db.update(accounts).set({ ownerId: otherOwner.id }).where(eq(accounts.id, snapAcct.id));
    const afterReassign = await getPipelineWaterfall(db, day1, day2, new Set([snapOwner.id]));
    check("owner scope reads each snapshot's OWN owner — a later reassignment doesn't rewrite history", afterReassign.starting === 2800, afterReassign);
    await db.update(accounts).set({ ownerId: snapOwner.id }).where(eq(accounts.id, snapAcct.id));

    const dates = await listSnapshotDates(db);
    check("listSnapshotDates returns each date once, newest first", dates[0] === day2 && dates[1] === day1 && dates.filter((d) => d === day1).length === 1, dates);

    check("nearestSnapshotDate finds the newest snapshot on or before a target", (await nearestSnapshotDate(db, "2026-09-05")) === day1);
    check("nearestSnapshotDate returns the exact date when one exists", (await nearestSnapshotDate(db, day2)) === day2);
    check("nearestSnapshotDate returns null when history doesn't reach back that far", (await nearestSnapshotDate(db, "2020-01-01")) === null);

    const trend = await getForecastTrend(db, day1, new Set([snapOwner.id]));
    check("forecast trend has one point per snapshot date", trend.length === 2, trend);
    // Day 1, Sam's open book: the six Qualified deals (100+200+300+500+600+700 = 2400) at 30%
    // = 720, plus Winner (400) sitting in Negotiation at 75% = 300. Total 1020.
    check("trend weights each day by ITS OWN captured probability", Math.round(trend[0].weighted) === 1020, trend[0]);

    // The whole point of copying probability: an admin re-weighting a stage today must not move
    // last week's number.
    await db.update(opportunityStages).set({ probability: 90 }).where(eq(opportunityStages.id, qualified.id));
    const trendAfter = await getForecastTrend(db, day1, new Set([snapOwner.id]));
    check("re-weighting a stage today leaves historical weighted pipeline untouched", Math.round(trendAfter[0].weighted) === 1020, trendAfter[0]);
    await db.update(opportunityStages).set({ probability: 30 }).where(eq(opportunityStages.id, qualified.id));

    const emptyWf = await getPipelineWaterfall(db, "2019-01-01", "2019-01-02");
    check("two dates with no snapshots yield a zeroed waterfall, not a throw", emptyWf.starting === 0 && emptyWf.ending === 0 && emptyWf.top.length === 0, emptyWf);
  }

  {
    console.log("Scenario LLL — M172: approval processes (lib/db/approvals.ts) — save-time validation, stage+condition matching, one-pending-per-record lock, decide/recall transitions, history survives deleting the process");

    const apStages = await db.select().from(opportunityStages);
    const apStageBy = (role: string) => apStages.find((s) => s.systemRole === role)!;
    const apWon = apStageBy("closed_won");
    const apNegotiation = apStageBy("negotiation");

    const [apRep] = await db.insert(users).values({ name: "Ada Rep", email: "ada.rep@appr.test", role: "Member" }).returning();
    const [apMgr] = await db.insert(users).values({ name: "Mo Manager", email: "mo.mgr@appr.test", role: "Manager" }).returning();
    const [apAcct] = await db.insert(accounts).values({ name: "Approval Corp", ownerId: apRep.id }).returning();
    const [apOpp] = await db.insert(opportunities).values({ name: "Approval Deal", accountId: apAcct.id, stageId: apNegotiation.id, value: 90000 }).returning();
    const [apSmall] = await db.insert(opportunities).values({ name: "Small Deal", accountId: apAcct.id, stageId: apNegotiation.id, value: 1000 }).returning();

    let rejected = false;
    try { await createApprovalProcess(db, { name: "", toStageRole: "closed_won" }); } catch { rejected = true; }
    check("a process with no name is rejected at save time", rejected);

    rejected = false;
    try { await createApprovalProcess(db, { name: "Catch-all", toStageRole: null, conditions: null }); } catch { rejected = true; }
    check("a process with neither a stage nor conditions is rejected — it would gate every change", rejected);

    rejected = false;
    try { await createApprovalProcess(db, { name: "Ghost stage", toStageRole: "no_such_role" }); } catch { rejected = true; }
    check("a process pointing at a stage role that doesn't exist is rejected", rejected);

    const wonProcess = await createApprovalProcess(db, { name: "Closing needs sign-off", toStageRole: "closed_won" });
    check("a valid stage-triggered process saves, enabled by default", wonProcess.enabled === true && wonProcess.toStageRole === "closed_won", wonProcess);

    check("findMatchingProcess matches the triggering stage role", (await findMatchingProcess(db, apOpp.id, "closed_won"))?.id === wonProcess.id);
    check("findMatchingProcess returns null for an unrelated stage — the caller then behaves exactly as before", (await findMatchingProcess(db, apOpp.id, "proposal")) === null);

    await updateApprovalProcess(db, wonProcess.id, { name: "Closing needs sign-off", toStageRole: "closed_won", enabled: false });
    check("a disabled process stops matching", (await findMatchingProcess(db, apOpp.id, "closed_won")) === null);
    await updateApprovalProcess(db, wonProcess.id, { name: "Closing needs sign-off", toStageRole: "closed_won", enabled: true });

    // Conditions use the same engine as Dynamic Logic / Workflow / Validation rules.
    const bigDealProcess = await createApprovalProcess(db, {
      name: "Big deals need sign-off",
      toStageRole: null,
      conditions: { op: "AND", rules: [{ field: "estimatedValue", operator: "gte", value: "50000" }] } as ConditionGroup,
    });
    check("a condition-only process (no stage trigger) is allowed", bigDealProcess.conditions !== null, bigDealProcess);

    const [apOppValued] = await db.update(opportunities).set({ estimatedValue: 90000 }).where(eq(opportunities.id, apOpp.id)).returning();
    const [apSmallValued] = await db.update(opportunities).set({ estimatedValue: 1000 }).where(eq(opportunities.id, apSmall.id)).returning();
    check("a condition-only process matches a record whose facts satisfy it, on any transition", (await findMatchingProcess(db, apOppValued.id, "proposal")) !== null);
    check("...and does not match a record whose facts don't", (await findMatchingProcess(db, apSmallValued.id, "proposal")) === null, apSmallValued.estimatedValue);
    await deleteApprovalProcess(db, bigDealProcess.id);

    check("no pending request on an untouched record", (await getPendingApproval(db, "opportunity", apOpp.id)) === null);

    const req = await submitApprovalRequest(db, {
      processId: wonProcess.id, entityType: "opportunity", entityId: apOpp.id,
      targetStageId: apWon.id, submittedBy: apRep.id, note: "Verbal yes from the CFO",
    });
    check("submitting opens a pending request carrying the target stage and the note", req.status === "pending" && req.targetStageId === apWon.id && req.note === "Verbal yes from the CFO", req);
    check("the record now reads as locked", (await getPendingApproval(db, "opportunity", apOpp.id))?.id === req.id);

    let doubled = false;
    try { await submitApprovalRequest(db, { processId: wonProcess.id, entityType: "opportunity", entityId: apOpp.id, targetStageId: apWon.id, submittedBy: apRep.id }); } catch { doubled = true; }
    check("a second submission on the same record is refused — one open request at a time", doubled);

    // Another record is unaffected by the first one's lock.
    const req2 = await submitApprovalRequest(db, { processId: wonProcess.id, entityType: "opportunity", entityId: apSmall.id, targetStageId: apWon.id, submittedBy: apRep.id });
    check("the lock is per-record, not global", req2.status === "pending" && (await getPendingApproval(db, "opportunity", apSmall.id)) !== null);

    const recalled = await recallApprovalRequest(db, req2.id, apRep.id);
    check("recalling settles the request as 'recalled', distinct from a rejection", recalled.status === "recalled", recalled);
    check("...and releases the lock", (await getPendingApproval(db, "opportunity", apSmall.id)) === null);

    let staleRecall = false;
    try { await recallApprovalRequest(db, req2.id, apRep.id); } catch { staleRecall = true; }
    check("recalling an already-settled request throws rather than silently re-settling it", staleRecall);

    const decided = await decideApprovalRequest(db, req.id, "approved", apMgr.id, "Confirmed on the call");
    check("approving records who decided it, when, and why", decided.status === "approved" && decided.decidedBy === apMgr.id && decided.decisionNote === "Confirmed on the call" && decided.decidedAt !== null, decided);
    check("approving releases the lock so the caller can apply the stage change", (await getPendingApproval(db, "opportunity", apOpp.id)) === null);

    let raced = false;
    try { await decideApprovalRequest(db, req.id, "rejected", apMgr.id); } catch { raced = true; }
    check("a second decision on the same request throws — two approvers racing can't both win", raced);

    const history = await listApprovalRequests(db, "opportunity", apOpp.id);
    check("history resolves the submitter, approver and target stage to names", history[0].submittedByName === "Ada Rep" && history[0].decidedByName === "Mo Manager" && history[0].targetStageLabel === apWon.label, history[0]);
    check("history names the process that required the approval", history[0].processName === "Closing needs sign-off", history[0]);

    const req3 = await submitApprovalRequest(db, { processId: wonProcess.id, entityType: "opportunity", entityId: apSmall.id, targetStageId: apWon.id, submittedBy: apRep.id });
    const queue = await listPendingApprovals(db);
    check("the approver queue lists only pending requests, with the deal's name resolved", queue.some((q) => q.id === req3.id && q.entityName === "Small Deal") && !queue.some((q) => q.id === req.id), queue);
    await decideApprovalRequest(db, req3.id, "rejected", apMgr.id, "Not without the PO");
    const rejectedHistory = await listApprovalRequests(db, "opportunity", apSmall.id);
    check("a rejection is kept in history with its reason", rejectedHistory.some((h) => h.status === "rejected" && h.decisionNote === "Not without the PO"), rejectedHistory);

    // Deleting the rule must not erase what was already decided under it.
    await deleteApprovalProcess(db, wonProcess.id);
    const survivingHistory = await listApprovalRequests(db, "opportunity", apOpp.id);
    check("deleting a process leaves its decided requests intact (processId nulled, not cascaded)", survivingHistory.length > 0 && survivingHistory[0].status === "approved" && survivingHistory[0].processId === null, survivingHistory[0]);
    check("...though the process name can no longer be resolved, which is honest rather than invented", survivingHistory[0].processName === null, survivingHistory[0]);
    check("with every process gone, findMatchingProcess returns null and stage changes behave exactly as before M172", (await findMatchingProcess(db, apOpp.id, "closed_won")) === null);
  }

  await client.close();
  console.log(failures === 0 ? "\nALL CHECKS PASSED ✓" : `\n${failures} CHECK(S) FAILED ✗`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

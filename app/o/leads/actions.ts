"use server";
import { signTelnyxCallState } from "@/lib/telnyx/call-state";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { hasDb, getDb } from "@/lib/db/client";
import { leads, leadStatuses, statusChangeLogs, interactions } from "@/lib/db/schema";
import { createLeadRecord, updateLeadRecord, softDeleteLeadRecord, findLeadByEmail, bulkSetLeadOwner } from "@/lib/db/leads-write";
import { emitWebhook } from "@/lib/webhooks/outbound";
import { getOrCreateStatusByRole, type LeadStatusRole } from "@/lib/db/lead-statuses";
import { convertLeadToOpportunity, ConversionError, ConversionBlockedError } from "@/lib/db/convert";
import { logManualInteraction, updateManualInteraction, deleteManualInteraction, type ActivityType, type ActivityDirection } from "@/lib/db/interactions-write";
import { getCurrentUser } from "@/lib/auth/dal";
import { canWrite, canEditRecord, canEditAny, isSystemLocked, isAdmin } from "@/lib/auth/rbac";
import { notifyOwnerAssigned } from "@/lib/db/notifications";
import { runWorkflowRules, runFieldConditionWorkflowRules } from "@/lib/db/workflow-rules";
import { runValidationRules } from "@/lib/db/validation-rules";
import { logAudit } from "@/lib/audit";
import { listFieldDefs, parseCustomFields, RESERVED_FIELD_KEYS, canSeeField } from "@/lib/db/custom-fields";
import { prospeoConfigured, enrichPerson, enrichPersonByEmail, enrichPersonByNameAndCompany as enrichProspeoByNameAndCompany, ProspeoError } from "@/lib/prospeo/client";
import { mapProspeoToLeadFields, type MappedLeadFields } from "@/lib/prospeo/mapLead";
import { lushaConfigured, enrichPersonByNameAndCompany as enrichLushaByNameAndCompany, LushaError } from "@/lib/lusha/client";
import { mapLushaToLeadFields } from "@/lib/lusha/mapLead";
import { floqerConfigured, enrichPersonByLinkedin, FloqerError } from "@/lib/floqer/client";
import { mapFloqerToLeadPatch } from "@/lib/floqer/mapLead";
import { DEMO_OUTCOMES, RESCHEDULE_OUTCOMES, type DemoOutcome } from "@/lib/leads/demo-outcome";
import { isValidDisqualifyReason } from "@/lib/db/disqualify-reasons";
import {
  twilioConfigured,
  twilioSmsConfigured,
  getTwilioClient,
  twilioCallerNumber,
  twilioAccountSid,
  twilioApiKeySid,
  twilioApiKeySecret,
  twilioTwimlAppSid,
  twilioMessagingServiceSid,
  twilioSmsNumber,
  twilioWebhookBaseUrl,
} from "@/lib/twilio/client";
import { isPhoneBlacklisted } from "@/lib/db/phone-blacklist";
import { normalizePhone } from "@/lib/leads/phone";
import twilioSdk from "twilio";
import {
  telnyxConfigured,
  getTelnyxClient,
  telnyxCredentialId,
  telnyxCallerNumber,
  telnyxSmsConfigured,
  telnyxMessagingProfileId,
  telnyxSmsNumber,
} from "@/lib/telnyx/client";
import { MAX_PARALLEL_LINES } from "@/lib/db/dial-parallel";
import { isDialRegion } from "@/lib/dialer/region";

export type Duplicate = { label: string; href: string };
export type CreateLeadResult = { ok: true; id: string } | { ok: false; error: string; duplicate?: Duplicate };

function str(fd: FormData, k: string): string | null {
  const v = fd.get(k);
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

export async function createLead(fd: FormData): Promise<CreateLeadResult> {
  const email = str(fd, "email");
  if (!email) return { ok: false, error: "Email is required." };
  const firstName = str(fd, "firstName");
  if (!firstName) return { ok: false, error: "First name is required." };
  if (!hasDb()) {
    return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to save leads." };
  }
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot create records." };
  try {
    const db = getDb();

    // Soft duplicate warning (same natural key every webhook ingest path already matches on) —
    // skipped when the client resubmits with force=1 after the rep confirms "create anyway".
    if (str(fd, "force") !== "1") {
      const dupe = await findLeadByEmail(db, email);
      if (dupe) {
        return {
          ok: false,
          error: `A lead with this email already exists: ${dupe.firstName}.`,
          duplicate: { label: dupe.firstName, href: `/o/leads/${dupe.id}` },
        };
      }
    }

    const defs = await listFieldDefs(db, "lead");
    const cf = parseCustomFields(fd, defs, "lead", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    // M144 — no entityId yet (nothing to fetch pending facts from); the only typed candidate a
    // create form can meaningfully set is the initial status (LEAD_TYPED_CANDIDATES).
    const validation = await runValidationRules(db, "lead", null, { ...cf.values, status: str(fd, "statusLabel") });
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };

    const { id } = await createLeadRecord(db, {
      firstName,
      email: str(fd, "email"),
      statusLabel: str(fd, "statusLabel"),
      sourceLabel: str(fd, "sourceLabel"),
      customFields: cf.values,
      verifiedEmail: str(fd, "verifiedEmail"),
      verifiedPhone: str(fd, "verifiedPhone"),
      enrichmentStatus: str(fd, "enrichmentStatus"),
      enrichmentSource: str(fd, "enrichmentSource"),
      actorId: u.id,
    });
    await logAudit(db, { actorId: u.id, action: "lead.created", entityType: "lead", entityId: id, summary: `Created lead ${firstName}` });
    revalidatePath("/o/leads");
    revalidatePath("/o"); // a new lead shifts the Outreach dashboard funnel's first-stage count
    return { ok: true, id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to create lead." };
  }
}

type BubbleResult = { ok: true; message?: string } | { ok: false; error: string };

/** Shared setup for every per-card inline-edit action below: DB/session/canWrite gates, fetch the
 *  existing lead for ownership + the system-created lock, and the ownership check itself. Returns
 *  the lead + actor on success, or a ready-to-return failure `Result`. */
async function beginLeadEdit(id: string): Promise<{ ok: true; lead: typeof leads.$inferSelect; u: NonNullable<Awaited<ReturnType<typeof getCurrentUser>>> } | { ok: false; error: string }> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to save leads." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot edit records." };
  const db = getDb();
  const [lead] = await db.select().from(leads).where(eq(leads.id, id)).limit(1);
  if (!lead) return { ok: false, error: "Lead not found." };
  if (!canEditRecord(u.role, u.id, lead.leadOwnerId)) return { ok: false, error: "You don't have permission to edit this lead." };
  if (isSystemLocked(lead.createdBy, u.role)) return { ok: false, error: "This lead was created automatically (no signed-in actor) — only an Admin can edit it." };
  return { ok: true, lead, u };
}

/** "Contact details" card — components/crm/EditableCard.tsx wraps this. firstName/email/
 *  verifiedPhone are typed columns; last_name/job_title/linkedin are customFields keys that live
 *  in this bubble specifically (not admin-section-configurable — this trio's placement here is a
 *  fixed app convention, same as before this rework, see RESERVED_FIELD_KEYS.lead's own comment). */
export async function updateLeadContactDetails(id: string, fd: FormData): Promise<BubbleResult> {
  const begin = await beginLeadEdit(id);
  if (!begin.ok) return begin;
  const { u } = begin;
  const firstName = str(fd, "firstName");
  if (!firstName) return { ok: false, error: "First name is required." };
  try {
    const db = getDb();
    // M127: must match app/o/leads/[id]/page.tsx's contactDetailsFieldDefs exactly — a field this
    // action doesn't know about but the page rendered an input for would get silently dropped
    // (absent from `defs` means parseCustomFields never looks for its `cf_<key>` at all).
    const defs = (await listFieldDefs(db, "lead")).filter((d) => d.key === "linkedin" || d.section === "lead.contact_details" || ["last_name", "job_title"].includes(d.key));
    const cf = parseCustomFields(fd, defs, "lead", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "lead", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateLeadRecord(getDb(), id, {
      firstName,
      email: str(fd, "email"),
      verifiedPhone: str(fd, "verifiedPhone"),
      sourceLabel: str(fd, "sourceLabel"),
      customFields: cf.values,
    });
    await logAudit(db, { actorId: u.id, action: "lead.updated", entityType: "lead", entityId: id, summary: `Updated ${firstName}'s contact details` });
    revalidatePath(`/o/leads/${id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to save." };
  }
}

/** "Lead Progression" card's demo_date/product_type mini-editor — sits alongside
 *  DemoOutcomeControl (untouched) in the same visual card. Runs runFieldConditionWorkflowRules
 *  (M141) afterward — an admin-configured rule (e.g. "Product Type and Demo Date are both set ->
 *  set status to Demo Booked") is what used to be the hardcoded promoteLeadToDemoBooked() check;
 *  this call site is unchanged, only what fires from it is now admin-configurable. */
export async function updateLeadProgressionFields(id: string, fd: FormData): Promise<BubbleResult> {
  const begin = await beginLeadEdit(id);
  if (!begin.ok) return begin;
  const { u, lead } = begin;
  try {
    const db = getDb();
    // M127: must match app/o/leads/[id]/page.tsx's progressionFieldDefs exactly — see
    // updateLeadContactDetails's own comment for why.
    const defs = (await listFieldDefs(db, "lead")).filter((d) => d.section === "lead.progression" || ["demo_date", "product_type"].includes(d.key));
    const cf = parseCustomFields(fd, defs, "lead", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "lead", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateLeadRecord(db, id, { customFields: cf.values });
    await runFieldConditionWorkflowRules(db, {
      entityType: "lead", entityId: id, ownerId: lead.leadOwnerId, recordLabel: lead.firstName, href: `/o/leads/${id}`, actorId: u.id,
    });
    await logAudit(db, { actorId: u.id, action: "lead.updated", entityType: "lead", entityId: id, summary: "Updated lead progression fields" });
    revalidatePath(`/o/leads/${id}`);
    // A field-condition rule can silently move this lead's status — same funnel-freshness
    // reasoning as setDemoOutcome/logLeadActivity above.
    revalidatePath("/o");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to save." };
  }
}

/** "Additional details" card — every lead custom field not claimed by another bubble (Contact
 *  details, Lead Progression) and not a reserved/retired key, i.e. exactly what
 *  app/o/leads/[id]/page.tsx already computes as `additionalDetailsFieldDefs`. */
export async function updateLeadAdditionalDetails(id: string, fd: FormData): Promise<BubbleResult> {
  const begin = await beginLeadEdit(id);
  if (!begin.ok) return begin;
  const { u, lead } = begin;
  try {
    const db = getDb();
    const RELOCATED_KEYS = new Set(["last_name", "job_title", "demo_date", "product_type"]);
    const RETIRED_KEYS = new Set(["territory"]);
    const normalizesToLinkedin = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "").includes("linkedin");
    // M127: must match app/o/leads/[id]/page.tsx's additionalDetailsFieldDefs exactly — see
    // updateLeadContactDetails's own comment for why.
    const defs = (await listFieldDefs(db, "lead")).filter(
      (d) =>
        !RESERVED_FIELD_KEYS.lead.has(d.key) &&
        !RELOCATED_KEYS.has(d.key) &&
        !RETIRED_KEYS.has(d.key) &&
        d.section !== "lead.contact_details" &&
        d.section !== "lead.progression" &&
        !normalizesToLinkedin(d.key) &&
        !normalizesToLinkedin(d.label)
    );
    const cf = parseCustomFields(fd, defs, "lead", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "lead", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateLeadRecord(db, id, { customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: "lead.updated", entityType: "lead", entityId: id, summary: `Updated ${lead.firstName}'s additional details` });
    revalidatePath(`/o/leads/${id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to save." };
  }
}

/** "Activity" card's admin-assigned extra fields (M154) — the tile grid itself has no data of its
 *  own to write (a pure derived count of timeline items), so this only ever writes fields pointed
 *  at the "Activity" section, same additive mechanism as Contact details/Progression above. */
export async function updateLeadActivityFields(id: string, fd: FormData): Promise<BubbleResult> {
  const begin = await beginLeadEdit(id);
  if (!begin.ok) return begin;
  const { u } = begin;
  try {
    const db = getDb();
    const defs = (await listFieldDefs(db, "lead")).filter((d) => d.section === "lead.activity");
    const cf = parseCustomFields(fd, defs, "lead", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "lead", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateLeadRecord(db, id, { customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: "lead.updated", entityType: "lead", entityId: id, summary: "Updated Activity fields" });
    revalidatePath(`/o/leads/${id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to save." };
  }
}

/** "Research agents" card's admin-assigned extra fields (M154) — the mock-feed bubbles above
 *  (components/crm/ResearchAgents.tsx) are unrelated, only writes fields pointed at the
 *  "Research agents" section. */
export async function updateLeadResearchAgentsFields(id: string, fd: FormData): Promise<BubbleResult> {
  const begin = await beginLeadEdit(id);
  if (!begin.ok) return begin;
  const { u } = begin;
  try {
    const db = getDb();
    const defs = (await listFieldDefs(db, "lead")).filter((d) => d.section === "lead.research_agents");
    const cf = parseCustomFields(fd, defs, "lead", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "lead", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateLeadRecord(db, id, { customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: "lead.updated", entityType: "lead", entityId: id, summary: "Updated Research agents fields" });
    revalidatePath(`/o/leads/${id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to save." };
  }
}

/** "Timeline" card's admin-assigned extra fields (M154) — logLeadActivity/updateLeadActivity/
 *  deleteLeadActivity above manage individual timeline entries; this is unrelated, only writing
 *  fields pointed at the "Timeline" section. */
export async function updateLeadTimelineFields(id: string, fd: FormData): Promise<BubbleResult> {
  const begin = await beginLeadEdit(id);
  if (!begin.ok) return begin;
  const { u } = begin;
  try {
    const db = getDb();
    const defs = (await listFieldDefs(db, "lead")).filter((d) => d.section === "lead.timeline");
    const cf = parseCustomFields(fd, defs, "lead", u.role);
    if (!cf.ok) return { ok: false, error: cf.errors.join(" ") };
    const validation = await runValidationRules(db, "lead", id, cf.values);
    if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };
    await updateLeadRecord(db, id, { customFields: cf.values });
    await logAudit(db, { actorId: u.id, action: "lead.updated", entityType: "lead", entityId: id, summary: "Updated Timeline fields" });
    revalidatePath(`/o/leads/${id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to save." };
  }
}

const ACTIVITY_TYPES = new Set(["call", "email", "meeting", "note", "sms"]);

/** Manually log a call/email/meeting/note against a lead — as opposed to the webhook-driven
 *  paths (lib/dialer/ingest.ts, lib/lemlist/ingest.ts) that create interactions automatically. */
export async function logLeadActivity(leadId: string, fd: FormData): Promise<CreateLeadResult> {
  if (!hasDb()) {
    return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to log activity." };
  }
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot log activity." };

  const type = str(fd, "type");
  if (!type || !ACTIVITY_TYPES.has(type)) return { ok: false, error: "Pick an activity type." };

  const db = getDb();
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  if (!lead) return { ok: false, error: "Lead not found." };
  if (!canEditRecord(u.role, u.id, lead.leadOwnerId)) {
    return { ok: false, error: "You don't have permission to log activity on this lead." };
  }

  const occurredAtStr = str(fd, "occurredAt");
  const occurredAt = occurredAtStr ? new Date(occurredAtStr) : new Date();
  if (Number.isNaN(occurredAt.getTime())) return { ok: false, error: "Invalid date." };
  const directionRaw = str(fd, "direction");
  const direction: ActivityDirection = directionRaw === "inbound" ? "inbound" : "outbound";

  try {
    const { id } = await logManualInteraction(db, {
      type: type as ActivityType,
      direction,
      subject: str(fd, "subject"),
      body: str(fd, "body"),
      occurredAt,
      leadId,
      disposition: str(fd, "disposition"),
      sentiment: str(fd, "sentiment"),
      operator: str(fd, "operator"),
      providerMessageId: str(fd, "providerMessageId"),
    });
    await logAudit(db, { actorId: u.id, action: "lead.activity_logged", entityType: "lead", entityId: leadId, summary: `Logged a ${type} on ${lead.firstName}` });
    revalidatePath(`/o/leads/${leadId}`);
    // logManualInteraction can silently move this lead's status (promoteLeadToWorking on the
    // first-ever activity, or disqualifyLead on a "Not interested"/"Do not contact" outcome) —
    // both change what the Outreach dashboard funnel shows, same reasoning as setDemoOutcome's
    // own revalidatePath("/o") above.
    revalidatePath("/o");
    return { ok: true, id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to log activity." };
  }
}

/** Edit a manually-logged activity entry — gated the same way as logging one (canWrite +
 *  canEditRecord on the lead), plus a scope check that the interaction actually belongs to this
 *  lead (an id from a different record can't be edited through this action). */
export async function updateLeadActivity(leadId: string, interactionId: string, fd: FormData): Promise<CreateLeadResult> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to edit activity." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot edit activity." };

  const type = str(fd, "type");
  if (!type || !ACTIVITY_TYPES.has(type)) return { ok: false, error: "Pick an activity type." };

  const db = getDb();
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  if (!lead) return { ok: false, error: "Lead not found." };
  if (!canEditRecord(u.role, u.id, lead.leadOwnerId)) {
    return { ok: false, error: "You don't have permission to edit activity on this lead." };
  }
  const [existing] = await db.select().from(interactions).where(eq(interactions.id, interactionId)).limit(1);
  if (!existing || existing.leadId !== leadId) return { ok: false, error: "Activity not found." };

  const occurredAtStr = str(fd, "occurredAt");
  const occurredAt = occurredAtStr ? new Date(occurredAtStr) : new Date();
  if (Number.isNaN(occurredAt.getTime())) return { ok: false, error: "Invalid date." };
  const directionRaw = str(fd, "direction");
  const direction: ActivityDirection = directionRaw === "inbound" ? "inbound" : "outbound";

  try {
    const result = await updateManualInteraction(db, interactionId, {
      type: type as ActivityType,
      direction,
      subject: str(fd, "subject"),
      body: str(fd, "body"),
      occurredAt,
    });
    if (!result) return { ok: false, error: "Only manually logged activity can be edited." };
    await logAudit(db, { actorId: u.id, action: "lead.activity_updated", entityType: "lead", entityId: leadId, summary: `Edited an activity entry on ${lead.firstName}` });
    revalidatePath(`/o/leads/${leadId}`);
    return { ok: true, id: interactionId };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to edit activity." };
  }
}

/** Delete a manually-logged activity entry — same gating as updateLeadActivity. */
export async function deleteLeadActivity(leadId: string, interactionId: string): Promise<CreateLeadResult> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to delete activity." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot delete activity." };

  const db = getDb();
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  if (!lead) return { ok: false, error: "Lead not found." };
  if (!canEditRecord(u.role, u.id, lead.leadOwnerId)) {
    return { ok: false, error: "You don't have permission to delete activity on this lead." };
  }
  const [existing] = await db.select().from(interactions).where(eq(interactions.id, interactionId)).limit(1);
  if (!existing || existing.leadId !== leadId) return { ok: false, error: "Activity not found." };

  const deleted = await deleteManualInteraction(db, interactionId);
  if (!deleted) return { ok: false, error: "Only manually logged activity can be deleted." };
  await logAudit(db, { actorId: u.id, action: "lead.activity_deleted", entityType: "lead", entityId: leadId, summary: `Deleted an activity entry on ${lead.firstName}` });
  revalidatePath(`/o/leads/${leadId}`);
  return { ok: true, id: interactionId };
}

export type EnrichLeadResult =
  | { ok: true; found: true; fields: MappedLeadFields }
  | { ok: true; found: false }
  | { ok: false; error: string };

/** Looks up a person by email via Prospeo, for the New Lead modal's "Enrich" step. Read-only —
 *  doesn't write anything; the returned fields are just used to pre-fill the create form, which
 *  still goes through createLead()'s own validation/RBAC when submitted. Gated on canWrite so a
 *  read-only user (who couldn't create the lead anyway) can't spend enrichment credits. */
export async function enrichLeadByEmail(email: string): Promise<EnrichLeadResult> {
  if (!(await prospeoConfigured())) return { ok: false, error: "Prospeo isn't connected — ask an admin to configure it." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot enrich leads." };
  try {
    const profile = await enrichPersonByEmail(email);
    if (!profile) return { ok: true, found: false };
    return { ok: true, found: true, fields: mapProspeoToLeadFields(profile) };
  } catch (e) {
    const message = e instanceof ProspeoError ? e.message : e instanceof Error ? e.message : "Enrichment failed.";
    return { ok: false, error: message };
  }
}

/** Looks up a person by first name + last name + company website via Prospeo — the New Lead
 *  modal's name-first intake step (direct ask: fill in name + company, then choose a vendor to
 *  enrich with, rather than starting from email). Same read-only/RBAC contract as
 *  enrichLeadByEmail() above. */
export async function enrichLeadByNameAndCompanyProspeo(firstName: string, lastName: string, companyWebsite: string): Promise<EnrichLeadResult> {
  if (!(await prospeoConfigured())) return { ok: false, error: "Prospeo isn't connected — ask an admin to configure it." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot enrich leads." };
  try {
    const profile = await enrichProspeoByNameAndCompany(firstName, lastName, companyWebsite);
    if (!profile) return { ok: true, found: false };
    return { ok: true, found: true, fields: mapProspeoToLeadFields(profile) };
  } catch (e) {
    const message = e instanceof ProspeoError ? e.message : e instanceof Error ? e.message : "Enrichment failed.";
    return { ok: false, error: message };
  }
}

/** Same as enrichLeadByNameAndCompanyProspeo(), Vendor 2 (Lusha) instead. */
export async function enrichLeadByNameAndCompanyLusha(firstName: string, lastName: string, companyWebsite: string): Promise<EnrichLeadResult> {
  if (!(await lushaConfigured())) return { ok: false, error: "Lusha isn't connected — ask an admin to configure it." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot enrich leads." };
  try {
    const profile = await enrichLushaByNameAndCompany(firstName, lastName, companyWebsite);
    if (!profile) return { ok: true, found: false };
    return { ok: true, found: true, fields: mapLushaToLeadFields(profile) };
  } catch (e) {
    const message = e instanceof LushaError ? e.message : e instanceof Error ? e.message : "Enrichment failed.";
    return { ok: false, error: message };
  }
}

export type FloqerEnrichResult = { ok: true; filled: string[] } | { ok: false; error: string };

/** Enrich existing fields only; re-read and lock the record after the external lookup. */
export async function enrichExistingLead(id: string, provider: "Treg" | "Prospeo"): Promise<FloqerEnrichResult> {
  if (provider !== "Treg" && provider !== "Prospeo") return { ok: false, error: "Invalid provider." };
  const begin = await beginLeadEdit(id);
  if (!begin.ok) return begin;
  const { lead, u } = begin;
  const cf = (lead.customFields ?? {}) as Record<string, unknown>;
  const input: Record<string, string> = {};
  if (lead.email) input.email = lead.email;
  if (typeof cf.linkedin === "string" && cf.linkedin.trim()) input.linkedin_url = cf.linkedin.trim();
  if (lead.firstName) input.first_name = lead.firstName;
  if (typeof cf.last_name === "string" && cf.last_name.trim()) input.last_name = cf.last_name.trim();
  if (typeof cf.website === "string" && cf.website.trim()) input.company_website = cf.website.trim();
  if (!input.email && !input.linkedin_url && !(input.first_name && input.last_name && input.company_website)) return { ok: false, error: "Add an email, LinkedIn URL, or name and company website first." };
  try {
    const profile = await enrichPerson(input, provider);
    if (!profile) return { ok: true, filled: [] };
    const mapped = mapProspeoToLeadFields(profile);
    const db = getDb();
    const filled = await db.transaction(async tx => {
      const [current] = await tx.select().from(leads).where(eq(leads.id, id)).for("update");
      if (!current || current.deletedAt || !canEditRecord(u.role, u.id, current.leadOwnerId) || isSystemLocked(current.createdBy, u.role)) throw new Error("This lead can no longer be edited.");
      if (current.email !== lead.email || current.firstName !== lead.firstName || JSON.stringify(current.customFields) !== JSON.stringify(lead.customFields)) throw new Error("This lead changed during enrichment. Please try again.");
      const defs = await listFieldDefs(tx, "lead");
      const currentFields = (current.customFields ?? {}) as Record<string, unknown>;
      const patch: Record<string, string> = {};
      const labels: string[] = [];
      for (const [key, value] of Object.entries(mapped.customFields)) {
        const def = defs.find(d => d.key === key && canSeeField(u.role, d));
        if (!def || (currentFields[key] != null && String(currentFields[key]).trim())) continue;
        if (def.fieldType === "select" && !def.options?.includes(value)) continue;
        if (!["text", "textarea", "url", "email", "phone", "select"].includes(def.fieldType)) continue;
        patch[key] = value; labels.push(def.label);
      }
      const email = !current.email ? mapped.verifiedEmail : null;
      if (email) labels.push("Email");
      if (!labels.length) return labels;
      await updateLeadRecord(tx, id, { customFields: patch, ...(email ? { email, verifiedEmail: email } : {}), enrichmentStatus: "Enriched", enrichmentSource: provider });
      await logAudit(tx, { actorId: u.id, action: "lead.enriched", entityType: "lead", entityId: id, summary: `Enriched ${current.firstName} via ${provider} (${labels.join(", ")})` });
      return labels;
    });
    revalidatePath(`/o/leads/${id}`);
    return { ok: true, filled };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Enrichment failed." }; }
}

/** "Enrich with Floqer" button on the lead detail page — looks up the lead's own LinkedIn URL (the
 *  only input this org's published Shortcut currently accepts; there's no first-name+last-name+
 *  company path wired into it) and fills in whichever of last name / job title / country / work
 *  email / phone are still blank. Never overwrites a value a rep already entered, same rule every
 *  other enrich flow in this app follows (see mapProspeoToLeadFields' own reasoning). Unlike
 *  enrichLeadByEmail() and friends (which only return fields for the New Lead form to pre-fill),
 *  this writes straight onto an existing lead — there's no "create" step to route the result
 *  through. */
export async function enrichLeadWithFloqer(id: string): Promise<FloqerEnrichResult> {
  const begin = await beginLeadEdit(id);
  if (!begin.ok) return begin;
  const { u, lead } = begin;

  if (!(await floqerConfigured())) return { ok: false, error: "Floqer isn't connected — ask an admin to configure it." };

  const cf = (lead.customFields as Record<string, unknown> | null) ?? {};
  const linkedinUrl = typeof cf.linkedin === "string" ? cf.linkedin.trim() : "";
  if (!linkedinUrl) {
    return { ok: false, error: "This lead has no LinkedIn URL on file — add one in Contact details first." };
  }

  let profile;
  try {
    profile = await enrichPersonByLinkedin(linkedinUrl);
  } catch (e) {
    return { ok: false, error: e instanceof FloqerError ? e.message : e instanceof Error ? e.message : "Enrichment failed." };
  }
  if (!profile) return { ok: true, filled: [] };

  const mapped = mapFloqerToLeadPatch(profile, {
    lastName: typeof cf.last_name === "string" ? cf.last_name : null,
    jobTitle: typeof cf.job_title === "string" ? cf.job_title : null,
    city: typeof cf.city === "string" ? cf.city : null,
    state: typeof cf.state === "string" ? cf.state : null,
    country: typeof cf.country === "string" ? cf.country : null,
    email: lead.email,
    verifiedPhone: lead.verifiedPhone,
  });
  if (!mapped.filled.length) return { ok: true, filled: [] };

  const patch: {
    customFields?: Record<string, string>;
    email?: string;
    verifiedEmail?: string;
    verifiedPhone?: string;
    enrichmentStatus?: string;
    enrichmentSource?: string;
  } = {
    enrichmentStatus: "Enriched",
    enrichmentSource: "Floqer",
  };
  if (Object.keys(mapped.customFields).length) patch.customFields = mapped.customFields;
  if (mapped.email) patch.email = mapped.email;
  if (mapped.verifiedEmail) patch.verifiedEmail = mapped.verifiedEmail;
  if (mapped.verifiedPhone) patch.verifiedPhone = mapped.verifiedPhone;

  try {
    const db = getDb();
    await updateLeadRecord(db, id, patch);
    await logAudit(db, {
      actorId: u.id,
      action: "lead.enriched",
      entityType: "lead",
      entityId: id,
      summary: `Enriched ${lead.firstName} via Floqer (${mapped.filled.join(", ")})`,
    });
    revalidatePath(`/o/leads/${id}`);
    return { ok: true, filled: mapped.filled };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to save enrichment." };
  }
}

export type SetDemoOutcomeInput = {
  outcome: DemoOutcome;
  disqualifyCategory?: string;
  disqualifyReason?: string;
  disqualifyCompetitor?: string;
  /** Required when outcome is "No Show" or "Rescheduled" (RESCHEDULE_OUTCOMES) — the new demo
   *  date, ISO "YYYY-MM-DD" to match how the `demo_date` custom field is stored everywhere else. */
  rescheduleDate?: string;
};

/** Records a demo's outcome. Qualified converts the lead to an Opportunity
 *  (convertLeadToOpportunity, lib/db/convert.ts) — this is the SINGLE gate for lead conversion.
 *  Conversion leaves demoOutcome = "Qualified" on the lead. Pending
 *  Qualification / Disqualified move the lead's status to match. No Show / Rescheduled instead
 *  write a new `demo_date` and reset demoOutcome back to null, so DemoOutcomeControl's dropdown
 *  naturally re-prompts for a real outcome once the rescheduled demo actually happens — this
 *  lead's row itself can't hold outcome history (single text column), but every call here still
 *  gets its own logAudit entry below, so the No Show/Rescheduled event isn't lost, just not
 *  surfaced on the lead row itself. A Disqualified outcome requires a category + reason from
 *  lib/leads/demo-outcome.ts's taxonomy — there's no existing conditional-required helper in the
 *  custom-fields system to reuse, so this check is bespoke. */
export async function setDemoOutcome(leadId: string, input: SetDemoOutcomeInput): Promise<CreateLeadResult> {
  if (!hasDb()) {
    return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to record a demo outcome." };
  }
  if (!DEMO_OUTCOMES.includes(input.outcome)) return { ok: false, error: "Pick a valid demo outcome." };

  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot record a demo outcome." };

  const db = getDb();
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  if (!lead) return { ok: false, error: "Lead not found." };
  if (!canEditRecord(u.role, u.id, lead.leadOwnerId)) {
    return { ok: false, error: "You don't have permission to edit this lead." };
  }

  let disqualifyCategory: string | null = null;
  let disqualifyReason: string | null = null;
  let disqualifyCompetitor: string | null = null;
  if (input.outcome === "Disqualified") {
    disqualifyCategory = input.disqualifyCategory?.trim() || null;
    disqualifyReason = input.disqualifyReason?.trim() || null;
    if (!disqualifyCategory || !disqualifyReason || !(await isValidDisqualifyReason(db, disqualifyCategory, disqualifyReason))) {
      return { ok: false, error: "Pick a disqualification reason before disqualifying this lead." };
    }
    disqualifyCompetitor = input.disqualifyCompetitor?.trim() || null;
  }

  const isReschedule = RESCHEDULE_OUTCOMES.has(input.outcome);
  let rescheduleDate: string | null = null;
  if (isReschedule) {
    rescheduleDate = input.rescheduleDate?.trim() || null;
    if (!rescheduleDate || Number.isNaN(new Date(rescheduleDate).getTime())) {
      return { ok: false, error: `Pick a new demo date before marking this ${input.outcome}.` };
    }
  }

  try {
    await db
      .update(leads)
      .set({
        // Reset back to unset for No Show/Rescheduled so the Outcome dropdown re-prompts once the
        // new date's demo actually happens, instead of staying pinned on a non-terminal outcome.
        demoOutcome: isReschedule ? null : input.outcome,
        disqualifyCategory, disqualifyReason, disqualifyCompetitor,
        ...(isReschedule ? { customFields: { ...((lead.customFields as Record<string, unknown> | null) ?? {}), demo_date: rescheduleDate } } : {}),
        updatedAt: new Date(),
      })
      .where(eq(leads.id, leadId));

    if (isReschedule) {
      // Same field-condition check every other customFields-touching lead action runs afterward
      // (M141) — harmless no-op here in practice (a lead reaching this action is already past
      // Demo Booked), kept for consistency rather than special-casing this one write path.
      await runFieldConditionWorkflowRules(db, {
        entityType: "lead", entityId: leadId, ownerId: lead.leadOwnerId, recordLabel: lead.firstName, href: `/o/leads/${leadId}`, actorId: u.id,
      });
    }

    if (input.outcome === "Qualified") {
      try {
        await convertLeadToOpportunity(db, leadId, { actorId: u.id });
      } catch (e) {
        const message =
          e instanceof ConversionBlockedError || e instanceof ConversionError
            ? e.message
            : e instanceof Error
              ? e.message
              : "Failed to convert lead.";
        return { ok: false, error: `Marked Qualified, but couldn't convert: ${message}` };
      }
    } else if (isReschedule) {
      // Deliberately no status change — same reasoning No Show always had: this just needs a new
      // date on the calendar, not a pipeline move. The lead stays at Demo Booked (or wherever it
      // was); only demo_date and the audit log below record what happened.
    } else {
      const [fromStatus] = lead.statusId
        ? await db.select().from(leadStatuses).where(eq(leadStatuses.id, lead.statusId)).limit(1)
        : [];
      // Only "Pending Qualification" and "Disqualified" ever reach here — Qualified/No Show/
      // Rescheduled are all handled above. Role-based lookup (not
      // ensureLeadStatus(db, input.outcome, ...)) so this still lands on the right status even if
      // Admin → Pipeline has renamed it.
      const outcomeRole: LeadStatusRole = input.outcome === "Disqualified" ? "disqualified" : "pending_qualification";
      const toStatus = await getOrCreateStatusByRole(db, outcomeRole);
      await db.update(leads).set({ statusId: toStatus.id, updatedAt: new Date() }).where(eq(leads.id, leadId));
      // A re-save of the outcome a lead is already at (e.g. re-entering the disqualify reason on
      // an already-Disqualified lead — DemoOutcomeControl has no gate against this, only
      // `!l.converted`, and a disqualified lead is never converted) would otherwise log a self-loop
      // "Disqualified -> Disqualified" row. Since disqualifiedFromStatusByLeadId (lib/data/leads.ts)
      // always takes the most recent row, that self-loop overwrites the real "dropped from Demo
      // Booked" (or wherever) transition with a from-status the Outreach funnel doesn't recognize as
      // a stage — silently dropping the lead from every funnel count, not just misattributing it.
      // Same guard updateOpportunityStage (app/d/actions.ts) already uses for the same reason.
      if (fromStatus?.label !== toStatus.label) {
        await db.insert(statusChangeLogs).values({
          parentType: "lead",
          parentId: leadId,
          fromStatus: fromStatus?.label ?? null,
          toStatus: toStatus.label,
          changedBy: u.id,
        });
        await runWorkflowRules(db, {
          entityType: "lead", toStatus: toStatus.label, entityId: leadId,
          ownerId: lead.leadOwnerId, recordLabel: lead.firstName, href: `/o/leads/${leadId}`, actorId: u.id,
        });
      }
    }

    await logAudit(db, {
      actorId: u.id,
      action: "lead.demo_outcome_set",
      entityType: "lead",
      entityId: leadId,
      summary: `Recorded demo outcome: ${input.outcome}${disqualifyReason ? ` (${disqualifyReason})` : ""}${rescheduleDate ? ` — new demo date ${rescheduleDate}` : ""}`,
      meta: { outcome: input.outcome, disqualifyCategory, disqualifyReason, disqualifyCompetitor, rescheduleDate },
    });
    revalidatePath(`/o/leads/${leadId}`);
    revalidatePath("/o/leads");
    // A demo outcome (Qualified/Disqualified/Pending Qualification/No Show/Rescheduled) is
    // exactly what moves a lead between the Outreach dashboard funnel's stages — without this,
    // the funnel kept showing pre-outcome numbers until a hard reload, since /o was never told
    // its data might have changed (the Router Cache only knew about /o/leads and this lead's own
    // detail page).
    revalidatePath("/o");
    // Emitted here, at the end, rather than beside the writes above: this action can touch the
    // lead two or three times (outcome fields, then the status move) and emitWebhook re-reads the
    // record, so an earlier emit would race the later write and ship a half-updated row.
    void emitWebhook(db, "lead", "updated", leadId);
    return { ok: true, id: leadId };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to record demo outcome." };
  }
}

/* ---- Native dialer (see docs/twilio-dialer.md) ----
   DialerDrawer's real Voice SDK / SMS calls, replacing its old simulated flow. Ported from
   S9N-Dialer-CompanyAcct's token.js — same AccessToken/VoiceGrant shape, but identity is the
   real signed-in user (S9N had no auth of its own, hardcoded 'dialer_agent'). */
export type VoiceTokenResult = { ok: true; token: string } | { ok: false; error: string };

export async function mintVoiceToken(): Promise<VoiceTokenResult> {
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!twilioConfigured()) return { ok: false, error: "Dialer not connected — Twilio isn't configured." };

  const token = new twilioSdk.jwt.AccessToken(twilioAccountSid()!, twilioApiKeySid()!, twilioApiKeySecret()!, {
    identity: u.id,
    ttl: 3600,
  });
  token.addGrant(
    new twilioSdk.jwt.AccessToken.VoiceGrant({
      outgoingApplicationSid: twilioTwimlAppSid()!,
      incomingAllow: false,
    })
  );
  return { ok: true, token: token.toJwt() };
}

export type TelnyxVoiceTokenResult = { ok: true; token: string; callerNumber: string } | { ok: false; error: string };

/** Telnyx counterpart to mintVoiceToken() above (Phase 1, docs/telnyx-dialer.md) — same
 *  signed-in-user gate, different provider underneath. Telnyx's browser SDK (@telnyx/webrtc's
 *  TelnyxRTC) authenticates with a short-lived JWT ("login_token") minted from a pre-created
 *  "On-demand Credential" (TELNYX_CREDENTIAL_ID, the one-time Portal setup — the Telnyx analogue
 *  of Twilio's TWIML_APP_SID) rather than Twilio's AccessToken-from-scratch model, but the effect
 *  is the same: a fresh, per-call credential the browser holds only for the duration of one call,
 *  never a long-lived password. Bundles the caller number too (the browser needs both to place a
 *  call, and Telnyx — unlike Twilio's TwiML App — has no server-side webhook to supply it from)
 *  so the browser only needs one round trip before dialing. Needs live verification against a
 *  real Telnyx account (this sandbox has no network access to Telnyx, same posture as every other
 *  external-API integration built this way in this codebase — see docs/handoff.md). */
/** Signed PowerDial clientState for Telnyx WebRTC newCall() — stamps the current user so the
 *  webhook can load their queue for parallel (N-line) dialing. `parallelLines` < 2 is ordinary
 *  single-line PowerDial (`{pd:1}` plus uid, harmless). */
export async function mintTelnyxPowerDialTag(
  parallelLines = 0,
  region?: string
): Promise<{ ok: true; clientState: string } | { ok: false; error: string }> {
  const u = await getCurrentUser().catch(() => null);
  if (!u || u.demo) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot start PowerDial." };
  const par = Math.min(MAX_PARALLEL_LINES, Math.max(0, Math.floor(parallelLines)));
  const payload: { pd: 1; uid: string; par?: number; rg?: string } = { pd: 1, uid: u.id };
  if (par >= 2) payload.par = par;
  // Region filter (lib/dialer/region.ts) so parallel lines only ring leads in the rep's chosen region.
  if (isDialRegion(region)) payload.rg = region;
  return { ok: true, clientState: await signTelnyxCallState("agent", payload) };
}

export async function mintTelnyxToken(): Promise<TelnyxVoiceTokenResult> {
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!telnyxConfigured()) return { ok: false, error: "Dialer not connected — Telnyx isn't configured." };

  try {
    const token = await getTelnyxClient().telephonyCredentials.createToken(telnyxCredentialId()!);
    if (!token || typeof token !== "string") return { ok: false, error: "Telnyx returned an empty token." };
    return { ok: true, token, callerNumber: telnyxCallerNumber()! };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to mint a Telnyx token." };
  }
}

/** Ends a Telnyx call via the Call Control REST API, called alongside (not instead of) the
 *  browser SDK's own local `call.hangup()` (components/crm/useDialerCall.ts's endCallTelnyx()) —
 *  a belt-and-suspenders fix for a real bug report: the rep's end-call button doing nothing for a
 *  live Telnyx call. Once a leg has been pulled under full Call Control ownership (PowerDial's
 *  conferences.create(), app/api/telnyx/webhook/route.ts), Call Control's REST API is the
 *  authoritative way to end it — the client SDK's local BYE signal isn't guaranteed to still have
 *  standalone authority over a leg the platform is actively managing. Best-effort: errors are
 *  swallowed by the caller (a failed REST hangup here still leaves the local hangup() attempt,
 *  and the call will still terminate on its own via timeLimit_secs/ring timeout as a last
 *  resort) — never blocks the rep from moving on. */
export async function hangupTelnyxCall(callControlId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!telnyxConfigured()) return { ok: false, error: "Telnyx isn't configured." };

  try {
    await getTelnyxClient().calls.actions.hangup(callControlId, {});
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to hang up the call." };
  }
}

export type SendSmsResult = { ok: true; sid: string } | { ok: false; error: string };

/** Sends the SMS itself. The caller (DialerDrawer) still separately calls logLeadActivity to
 *  write the interactions row — same split as before, only what actually sends the text changed. */
export async function sendDialerSms(toPhone: string, body: string): Promise<SendSmsResult> {
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot send texts." };
  if (!twilioSmsConfigured()) return { ok: false, error: "SMS not connected — Twilio messaging isn't configured." };

  const to = normalizePhone(toPhone);
  if (!to) return { ok: false, error: "Invalid phone number." };

  if (hasDb() && (await isPhoneBlacklisted(getDb(), to))) {
    return { ok: false, error: "This number is on the Do Not Call list." };
  }

  try {
    const client = getTwilioClient();
    const messagingServiceSid = twilioMessagingServiceSid();
    const baseUrl = twilioWebhookBaseUrl();
    const message = await client.messages.create({
      to,
      body,
      ...(messagingServiceSid ? { messagingServiceSid } : { from: twilioCallerNumber() ?? twilioSmsNumber()! }),
      // Delivery-status tracking (app/api/twilio/sms-status) — omitted entirely rather than
      // pointed at a URL Twilio can't reach when TWILIO_WEBHOOK_BASE_URL isn't set (same guard
      // app/api/twilio/sms's own inbound webhook setup already requires).
      ...(baseUrl ? { statusCallback: baseUrl.replace(/\/$/, "") + "/api/twilio/sms-status" } : {}),
    });
    return { ok: true, sid: message.sid };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to send text." };
  }
}

/** Telnyx counterpart to sendDialerSms() above — same shape, same signed-in-user/blacklist gates,
 *  different provider underneath. Telnyx's `messages.send()` is a single REST call (no access
 *  token or connection needed, unlike voice) — either a Messaging Profile id or a raw sending
 *  number works, mirroring Twilio's messagingServiceSid-or-callerNumber fallback right above. */
export async function sendTelnyxSms(toPhone: string, body: string): Promise<SendSmsResult> {
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot send texts." };
  if (!telnyxSmsConfigured()) return { ok: false, error: "SMS not connected — Telnyx messaging isn't configured." };

  const to = normalizePhone(toPhone);
  if (!to) return { ok: false, error: "Invalid phone number." };

  if (hasDb() && (await isPhoneBlacklisted(getDb(), to))) {
    return { ok: false, error: "This number is on the Do Not Call list." };
  }

  try {
    const messagingProfileId = telnyxMessagingProfileId();
    const response = await getTelnyxClient().messages.send({
      to,
      text: body,
      ...(messagingProfileId ? { messaging_profile_id: messagingProfileId } : { from: telnyxSmsNumber() ?? telnyxCallerNumber()! }),
    });
    const id = response.data?.id;
    if (!id) return { ok: false, error: "Telnyx accepted the send but returned no message id." };
    return { ok: true, sid: id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to send text." };
  }
}

export type ReplyResult = { ok: true } | { ok: false; error: string };

/** Combines sendDialerSms/sendTelnyxSms + logLeadActivity into one call — DialerDrawer keeps them
 *  separate because it's already page-bound to one lead with logText pre-bound as a server action
 *  prop; the global Messages inbox panel (components/crm/MessagesFeed.tsx, embedded in the Calls
 *  page's Dialpad tab) isn't bound to any one lead's page, so it needs a plain (leadId, ...) action
 *  it can call directly instead. Both
 *  sendDialerSms/sendTelnyxSms and logLeadActivity already enforce their own signed-in/canWrite
 *  gates — nothing duplicated here beyond picking which provider to send through. */
export async function replyToLeadMessage(leadId: string, phone: string, text: string, operator: "twilio" | "telnyx"): Promise<ReplyResult> {
  const sendFn = operator === "telnyx" ? sendTelnyxSms : sendDialerSms;
  const sent = await sendFn(phone, text);
  if (!sent.ok) return sent;

  const fd = new FormData();
  fd.set("type", "sms");
  fd.set("direction", "outbound");
  fd.set("subject", "Text sent");
  fd.set("body", text);
  // No occurredAt — the server defaults to a precise new Date() (logLeadActivity), exactly right
  // for "sending this right now". A date-only string here (toISOString().slice(0, 10)) parses
  // back as midnight UTC, silently dropping the actual send time and breaking same-day
  // chronological ordering against anything with a real timestamp (e.g. a full-precision inbound
  // SMS reply logged the same day) — the actual root cause of a "messages show in the wrong
  // order" report. Fixed at the root across every call site with the same bug (DialerDrawer.tsx,
  // useDialerCall.ts).
  fd.set("operator", operator);
  fd.set("providerMessageId", sent.sid);
  const logged = await logLeadActivity(leadId, fd);
  return logged.ok ? { ok: true } : { ok: false, error: logged.error };
}

export type BulkDeleteResult = { ok: true; deleted: number } | { ok: false; error: string };

/** Admin-only bulk delete from the Leads list view's checkbox multi-select. Soft delete only
 *  (softDeleteLeadRecord sets deletedAt) — dial_queue_items.leadId is a NOT NULL foreign key, so a
 *  real delete isn't safely possible without cascading away real dial-queue/call history; see
 *  that function's own comment. isAdmin(), not requireAdmin() — this list view isn't under
 *  /admin, so a failed check should return an error the UI can show inline, not redirect the
 *  rep away from the page they were on. */
export async function bulkDeleteLeads(ids: string[]): Promise<BulkDeleteResult> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to delete leads." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!isAdmin(u.role)) return { ok: false, error: "Only an Admin can delete leads." };
  if (ids.length === 0) return { ok: false, error: "Pick at least one lead to delete." };

  const db = getDb();
  for (const id of ids) {
    await softDeleteLeadRecord(db, id);
  }

  await logAudit(db, {
    actorId: u.id,
    action: "lead.bulk_deleted",
    entityType: "lead",
    entityId: u.id,
    summary: `Deleted ${ids.length} lead${ids.length === 1 ? "" : "s"}`,
  });

  revalidatePath("/o/leads");
  return { ok: true, deleted: ids.length };
}

export type BulkOwnerResult = { ok: true; count: number } | { ok: false; error: string };

/** Mass Update — bulk owner reassignment from the Leads list view's checkbox multi-select
 *  (EspoCRM-style; complements the "My records" scope toggle). Manager/Admin only — same
 *  reasoning createAccountRecord's own owner-override select uses ("Managers/Admins may assign to
 *  another member; Members always own what they create") applied post-creation instead of at
 *  create time. Unlike bulkDeleteLeads this doesn't gate on isAdmin() specifically — reassigning
 *  ownership is a lighter-weight action than deleting, so Manager is enough. */
export async function bulkSetLeadOwnerAction(ids: string[], ownerId: string): Promise<BulkOwnerResult> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to reassign leads." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canEditAny(u.role)) return { ok: false, error: "Only a Manager or Admin can reassign leads." };
  if (ids.length === 0) return { ok: false, error: "Pick at least one lead to reassign." };
  if (!ownerId) return { ok: false, error: "Pick an owner." };

  const db = getDb();
  await bulkSetLeadOwner(db, ids, ownerId);
  await logAudit(db, {
    actorId: u.id,
    action: "lead.bulk_owner_changed",
    entityType: "lead",
    entityId: u.id,
    summary: `Reassigned ${ids.length} lead${ids.length === 1 ? "" : "s"}`,
    meta: { to: ownerId, ids },
  });
  // One summary notification for the whole batch, not one per record — see
  // lib/db/notifications.ts's own header for why this stays direct calls, not a generic bus.
  await notifyOwnerAssigned(db, {
    recipientId: ownerId, actorId: u.id, entityType: "lead", entityId: ids[0],
    title: `${ids.length} lead${ids.length === 1 ? "" : "s"} reassigned to you`, href: "/o/leads",
  });
  revalidatePath("/o/leads");
  return { ok: true, count: ids.length };
}

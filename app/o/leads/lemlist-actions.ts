"use server";
/* Browse-and-import: pick a lemlist campaign, see who's enrolled, import selected people as
   Leads here. Read side (list campaigns/leads) only needs a signed-in user; the import itself
   goes through the same RBAC + audit-log conventions as manual/CSV lead creation. */
import { resolveLemlistLeadOwnerId } from "@/lib/lemlist/owner";
import { revalidatePath } from "next/cache";
import { hasDb, getDb } from "@/lib/db/client";
import { listLinkedLemlistCampaignIds } from "@/lib/db/linked-lemlist-campaigns";
import { getCurrentUser } from "@/lib/auth/dal";
import { inArray } from "drizzle-orm";
import { canWrite, canEditRecord } from "@/lib/auth/rbac";
import { logAudit } from "@/lib/audit";
import { leads, contacts } from "@/lib/db/schema";
import { createLeadRecord } from "@/lib/db/leads-write";
import { enrollLeadInCampaign } from "@/lib/lemlist/enroll";
import {
  lemlistConfigured,
  listCampaigns,
  getCampaignLeads,
  hydrateLeads,
  getLeadByEmail,
  findLeadAcrossCampaigns,
  listPhoneTasks,
  type LemlistCampaign,
  type LemlistLeadProfile,
} from "@/lib/lemlist/client";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export async function fetchLemlistCampaigns(): Promise<Result<LemlistCampaign[]>> {
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!lemlistConfigured()) return { ok: false, error: "LEMLIST_API_KEY is not set." };
  try {
    const linked = hasDb() ? await listLinkedLemlistCampaignIds(getDb()) : new Set<string>();
    const campaigns = linked.size ? await listCampaigns() : [];
    return { ok: true, data: campaigns.filter((campaign) => linked.has(campaign.id)) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to load campaigns." };
  }
}

export type LemlistLeadRow = LemlistLeadProfile & { alreadyImported: boolean; lemlistTaskId: string | null };

/** `withTasks` (M65, `components/crm/BuildQueueModal.tsx` only) additionally fetches this
 *  campaign's pending "phone" tasks and attaches each lead's matching task id — needed later so a
 *  logged call can mark that specific task done (`lib/lemlist/client.ts`'s `markTaskDone()`).
 *  Skipped by default: the plain browse-and-import flow (`LemlistImportModal.tsx`) has no use for
 *  a task id, and fetching it there would just spend rate-limit budget on an extra request for
 *  every campaign browsed. Best-effort — a failure here shouldn't block browsing/queueing the
 *  campaign's leads at all, it just means no task gets marked done later for this batch. */
export async function fetchLemlistCampaignLeads(campaignId: string, opts: { withTasks?: boolean } = {}): Promise<Result<LemlistLeadRow[]>> {
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!lemlistConfigured()) return { ok: false, error: "LEMLIST_API_KEY is not set." };
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database to check for duplicates." };
  try {
    const db = getDb();
    const linked = await listLinkedLemlistCampaignIds(db);
    if (!linked.has(campaignId)) return { ok: false, error: "This campaign has no linked CRM records." };
    let profiles: LemlistLeadProfile[];
    let taskByLeadId = new Map<string, string>();

    if (opts.withTasks) {
      // M69 fix: the previous approach here fetched ALL campaign leads (GET /campaigns/{id}/leads
      // — sparse entries keyed by a campaign-ENROLLMENT id) and tried to cross-reference them
      // against a separately-fetched task list by matching `task.leadId` against that enrollment
      // id — which is why lemlistTaskId came back null for practically every lead: confirmed by
      // reading S9N-Dialer-CompanyAcct's real, currently-working lemlist_contacts.js, which never
      // does any such cross-reference at all. It builds its contact list DIRECTLY from the
      // pending phone tasks (GET /tasks?filters=[{campaignId},{type:"phone"}]) and fetches each
      // task's own lead info by `task.leadId` — that id IS the correct "lemlist lead id" this
      // client's getLeadById()/hydrateLeads() already expect, just never actually used as the
      // starting point before. This also matches BuildQueueModal's actual product intent better:
      // a dial queue should offer people currently due for a phone step, not every lead enrolled
      // in the campaign regardless of sequence position.
      const tasks = await listPhoneTasks(campaignId);
      console.log(`lemlist: campaign ${campaignId} — ${tasks.length} pending phone task(s)`);
      taskByLeadId = new Map(tasks.map((t) => [t.leadId, t.id]));
      profiles = await hydrateLeads(tasks.map((t) => t.leadId));
    } else {
      const sparse = await getCampaignLeads(campaignId, { limit: 100 });
      profiles = await hydrateLeads(sparse.map((l) => l.id));
    }

    if (!lemlistConfigured()) return { ok: false, error: "Connect the Lemlist integration first." };
  const existingEmails = new Set<string>();
    for (const r of await db.select({ email: leads.email }).from(leads)) if (r.email) existingEmails.add(r.email.toLowerCase());
    for (const r of await db.select({ email: contacts.email }).from(contacts)) if (r.email) existingEmails.add(r.email.toLowerCase());

    const rows: LemlistLeadRow[] = profiles.map((p) => ({
      ...p,
      alreadyImported: Boolean(p.email && existingEmails.has(p.email.toLowerCase())),
      lemlistTaskId: taskByLeadId.get(p.id) ?? null,
    }));
    if (opts.withTasks) {
      const matched = rows.filter((r) => r.lemlistTaskId).length;
      console.log(`lemlist: campaign ${campaignId} — ${matched}/${rows.length} hydrated lead profile(s) carry a lemlistTaskId`);
    }
    return { ok: true, data: rows };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to load campaign leads." };
  }
}

/** Look up a single lemlist lead by email — the entry point for importing one person without
 *  first knowing which campaign they're enrolled in. Returns `data: null` (not an error) on a
 *  clean "no such lead" — a real lemlist failure (bad key, network) still surfaces as `ok: false`. */
export async function findLemlistLeadByEmail(email: string): Promise<Result<LemlistLeadRow | null>> {
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!lemlistConfigured()) return { ok: false, error: "LEMLIST_API_KEY is not set." };
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database to check for duplicates." };
  const trimmed = email.trim();
  if (!trimmed) return { ok: false, error: "Enter an email." };
  try {
    // Try the direct by-email lookup first (fast); if it comes back empty OR the guessed
    // request shape fails outright, fall back to crawling every campaign's enrolled leads —
    // slower, but built from primitives already proven to work end-to-end here (the
    // campaign-browse import path), unlike the direct lookup's guessed request shape.
    const direct = await getLeadByEmail(trimmed).catch(() => null);
    const profile = direct ?? (await findLeadAcrossCampaigns(trimmed));
    if (!profile) return { ok: true, data: null };

    const db = getDb();
    const existingEmails = new Set<string>();
    for (const r of await db.select({ email: leads.email }).from(leads)) if (r.email) existingEmails.add(r.email.toLowerCase());
    for (const r of await db.select({ email: contacts.email }).from(contacts)) if (r.email) existingEmails.add(r.email.toLowerCase());

    return {
      ok: true,
      data: { ...profile, alreadyImported: Boolean(profile.email && existingEmails.has(profile.email.toLowerCase())), lemlistTaskId: null },
    };
  } catch (e) {
    // lemlist 404s on a genuine no-match — treat that as "not found", not a hard error.
    const message = e instanceof Error ? e.message : "Failed to search lemlist.";
    if (message.includes("lemlist 404")) return { ok: true, data: null };
    return { ok: false, error: message };
  }
}

export async function importLemlistLeads(
  selected: LemlistLeadProfile[]
): Promise<Result<{ imported: number; skipped: number }>> {
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot create records." };
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to save leads." };

  const db = getDb();
  const existingEmails = new Set<string>();
  for (const r of await db.select({ email: leads.email }).from(leads)) if (r.email) existingEmails.add(r.email.toLowerCase());
  for (const r of await db.select({ email: contacts.email }).from(contacts)) if (r.email) existingEmails.add(r.email.toLowerCase());
  const leadOwnerId = await resolveLemlistLeadOwnerId(db); // resolved once, reused across the whole batch below

  let imported = 0;
  let skipped = 0;
  for (const p of selected) {
    if (!p.firstName || !p.email) {
      skipped++;
      continue;
    }
    const key = p.email.toLowerCase();
    if (existingEmails.has(key)) {
      skipped++;
      continue;
    }
    existingEmails.add(key);

    const customFields = Object.fromEntries(
      Object.entries({
        ...p.extra, // everything lemlist had that isn't one of the named fields below
        last_name: p.lastName,
        organisation: p.companyName,
        job_title: p.jobTitle,
        website: p.companyDomain,
      }).filter(([, v]) => v != null && v !== "")
    );

    const { id } = await createLeadRecord(db, {
      firstName: p.firstName,
      email: p.email,
      // No statusLabel — createLeadRecord's own default resolves the status tagged "open" by role.
      sourceLabel: "Lemlist sequence",
      customFields,
      lemlistLeadId: p.id,
      lemlistCampaignId: p.campaignId,
      verifiedPhone: p.phone,
      leadOwnerId,
      actorId: u.id,
    });
    await logAudit(db, {
      actorId: u.id,
      action: "lead.imported_from_lemlist",
      entityType: "lead",
      entityId: id,
      summary: `Imported ${p.firstName} from Lemlist campaign ${p.campaignId ?? "unknown"}`,
    });
    imported++;
  }

  revalidatePath("/o/leads");
  return { ok: true, data: { imported, skipped } };
}

export type EnrollLeadsResult = {
  enrolled: number;
  skipped: number;
  blocked: number;
  failed: number;
  errors: { name: string; reason: string }[];
};

/** Push GTMEngine leads into a Lemlist campaign. Per-lead email+phone gate; rest of the batch continues. */
export async function enrollLeadsInCampaign(
  leadIds: string[],
  campaignId: string
): Promise<Result<EnrollLeadsResult>> {
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot enroll leads." };
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to enroll leads." };
  if (!lemlistConfigured()) return { ok: false, error: "LEMLIST_API_KEY is not set." };
  const cid = campaignId.trim();
  if (!cid) return { ok: false, error: "Pick a campaign." };
  const ids = [...new Set(leadIds.filter(Boolean))];
  if (!ids.length) return { ok: false, error: "No leads selected." };

  const db = getDb();
  const linked = await listLinkedLemlistCampaignIds(db);
  if (!linked.has(cid)) return { ok: false, error: "This campaign has no linked CRM records." };
  const rows = await db.select().from(leads).where(inArray(leads.id, ids));
  const byId = new Map(rows.map((r) => [r.id, r]));

  const tally: EnrollLeadsResult = { enrolled: 0, skipped: 0, blocked: 0, failed: 0, errors: [] };
  for (const id of ids) {
    const lead = byId.get(id);
    if (!lead || lead.deletedAt) {
      tally.failed++;
      tally.errors.push({ name: id, reason: "Lead not found." });
      continue;
    }
    if (!canEditRecord(u.role, u.id, lead.leadOwnerId)) {
      tally.failed++;
      tally.errors.push({ name: lead.firstName, reason: "You don't have permission to enroll this lead." });
      continue;
    }
    const out = await enrollLeadInCampaign(db, lead, cid);
    if (out.status === "enrolled") {
      tally.enrolled++;
      await logAudit(db, {
        actorId: u.id,
        action: "lead.enrolled_in_lemlist",
        entityType: "lead",
        entityId: lead.id,
        summary: `Enrolled ${lead.firstName} in Lemlist campaign ${cid}`,
      });
    } else if (out.status === "skipped") {
      tally.skipped++;
    } else if (out.status === "blocked") {
      tally.blocked++;
      tally.errors.push({ name: lead.firstName, reason: out.reason ?? "blocked" });
    } else {
      tally.failed++;
      tally.errors.push({ name: lead.firstName, reason: out.reason ?? "failed" });
    }
  }

  revalidatePath("/o/leads");
  for (const id of ids) revalidatePath(`/o/leads/${id}`);
  return { ok: true, data: tally };
}

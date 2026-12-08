"use server";
/* Native power-dial queue (Phase 2, see docs/twilio-dialer.md) — auth-wrapping layer over
   lib/db/dial-queue.ts's pure DB logic, same split every other object in this app uses (the
   app-side actions files wrap RBAC/audit around lib/db/*.ts). */
import { resolveLemlistLeadOwnerId } from "@/lib/lemlist/owner";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { hasDb, getDb } from "@/lib/db/client";
import { getCurrentUser } from "@/lib/auth/dal";
import { canWrite } from "@/lib/auth/rbac";
import { logAudit } from "@/lib/audit";
import { leads, contacts } from "@/lib/db/schema";
import { createLeadRecord } from "@/lib/db/leads-write";
import { getQueueState, replaceQueue, appendToQueue, markCurrentQueueItem, type QueueState } from "@/lib/db/dial-queue";
import { isDialRegion } from "@/lib/dialer/region";
import { importDialQueueRows, type DialImportSummary } from "@/lib/db/import-dials";
import type { FieldMapping } from "@/lib/leads/field-mapping";
import { lemlistConfigured, markTaskDone } from "@/lib/lemlist/client";
import type { LemlistLeadRow } from "@/app/o/leads/lemlist-actions";
type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** Server actions are public POST endpoints — anything that isn't a known region means "all". */
const asRegion = (v: unknown) => (isDialRegion(v) ? v : undefined);

export async function getMyQueue(region?: string): Promise<Result<QueueState>> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to use the dial queue." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };

  const data = await getQueueState(getDb(), u.id, 5, asRegion(region));
  return { ok: true, data };
}

/** Builds (replaces) the caller's queue from a set of lemlist lead profiles — same resolve-or-
 *  create-by-email logic app/o/leads/lemlist-actions.ts's importLemlistLeads() uses, except a
 *  lead that already exists is *resolved*, not skipped, since queue-building wants every selected
 *  person queued regardless of whether they were already in this app. Each row's own
 *  `lemlistTaskId` (M65, fetched by fetchLemlistCampaignLeads({withTasks:true})) rides along onto
 *  the queue item so a later logged call can mark that real lemlist task done. */
export async function buildDialQueue(selected: LemlistLeadRow[]): Promise<Result<{ queued: number }>> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to use the dial queue." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot build a dial queue." };
  if (!lemlistConfigured()) return { ok: false, error: "Connect the Lemlist integration first." };
  if (selected.length === 0) return { ok: false, error: "Pick at least one lead to queue." };

  const db = getDb();
  const items: { leadId: string; lemlistTaskId: string | null }[] = [];
  const leadOwnerId = await resolveLemlistLeadOwnerId(db); // resolved once, reused across the whole batch below

  for (const p of selected) {
    if (!p.firstName || !p.email) continue; // same minimum bar as importLemlistLeads

    let existingId: string | null = null;
    if (p.id) {
      const [byLemlistId] = await db.select({ id: leads.id }).from(leads).where(eq(leads.lemlistLeadId, p.id)).limit(1);
      existingId = byLemlistId?.id ?? null;
    }
    if (!existingId) {
      const [byEmail] = await db.select({ id: leads.id }).from(leads).where(eq(leads.email, p.email)).limit(1);
      existingId = byEmail?.id ?? null;
    }
    if (!existingId) {
      const [byContactEmail] = await db.select({ id: contacts.id }).from(contacts).where(eq(contacts.email, p.email)).limit(1);
      // A contact-only match (already converted) has no Lead row to queue against — the native
      // dialer works Leads today, same as DialerDrawer; skip rather than half-support it.
      if (byContactEmail) continue;
    }

    if (existingId) {
      items.push({ leadId: existingId, lemlistTaskId: p.lemlistTaskId });
      continue;
    }

    const customFields = Object.fromEntries(
      Object.entries({
        ...p.extra,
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
    items.push({ leadId: id, lemlistTaskId: p.lemlistTaskId });
  }

  if (items.length === 0) return { ok: false, error: "None of the selected leads could be queued (missing name/email, or already a Contact)." };

  await replaceQueue(db, u.id, items);
  await logAudit(db, {
    actorId: u.id,
    action: "dial_queue.built",
    entityType: "dial_queue",
    entityId: u.id,
    summary: `Built a dial queue of ${items.length} lead${items.length === 1 ? "" : "s"}`,
  });

  revalidatePath("/o/calls/queue");
  return { ok: true, data: { queued: items.length } };
}

/** Bulk-add from the Leads list view's own checkbox multi-select (app/o/leads/page.tsx via
 *  components/crm/LeadsTable.tsx) — distinct from buildDialQueue() above, which replaces the
 *  whole queue from a lemlist campaign pick. This *appends*, via appendToQueue() (lib/db/
 *  dial-queue.ts), which is already idempotent per lead/owner pair — safe to call in a loop, and
 *  a lead already pending in the queue is silently skipped rather than duplicated. */
export async function bulkAddLeadsToQueue(leadIds: string[]): Promise<Result<{ queued: number }>> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to use the dial queue." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot add leads to the dial queue." };
  if (leadIds.length === 0) return { ok: false, error: "Pick at least one lead to queue." };

  const db = getDb();
  for (const leadId of leadIds) {
    await appendToQueue(db, u.id, leadId);
  }

  await logAudit(db, {
    actorId: u.id,
    action: "dial_queue.bulk_added",
    entityType: "dial_queue",
    entityId: u.id,
    summary: `Added ${leadIds.length} lead${leadIds.length === 1 ? "" : "s"} to the dial queue from the Leads list`,
  });

  revalidatePath("/o/calls/queue");
  return { ok: true, data: { queued: leadIds.length } };
}

/** CSV → dial queue import (direct ask: "I need a way to import dials by CSV to feed into the
 *  power dialing queue"). Unlike buildDialQueue() above (which *replaces* the queue from a lemlist
 *  campaign selection), this *appends* — a rep loading a fresh list shouldn't wipe out whatever
 *  they haven't gotten to yet. Self-import only: always the caller's own queue, ownerId === actorId
 *  — there's no rep picker. Rows are parsed client-side (same pattern as importLeadsCsv/
 *  CsvImportModal.tsx) so what the user previewed is exactly what gets imported. */
export async function importDialQueueCsv(rows: Record<string, unknown>[], mapping: FieldMapping): Promise<Result<DialImportSummary>> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to use the dial queue." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot import a dial list." };
  if (!rows.length) return { ok: false, error: "No rows found in the CSV." };

  // M171 — bug fix: this had no try/catch at all, so any throw (a timeout, a transient DB error)
  // became an unhandled rejection the client's submit() couldn't catch either — the modal just
  // silently reverted to the mapping step with no error shown. Wrapped so a real failure is at
  // least visible now, even if some other trigger causes one in the future.
  try {
    const db = getDb();
    const summary = await importDialQueueRows(db, rows, mapping, u.id, u.id);
    if (summary.queued > 0) {
      await logAudit(db, {
        actorId: u.id,
        action: "dial_queue.csv_imported",
        entityType: "dial_queue",
        entityId: u.id,
        summary: `Imported ${summary.queued} row${summary.queued === 1 ? "" : "s"} into the dial queue from CSV (${summary.matched} matched, ${summary.created} created)`,
      });
    }

    revalidatePath("/o/calls/queue");
    if (summary.created > 0) revalidatePath("/o/leads");
    return { ok: true, data: summary };
  } catch (e) {
    console.error("importDialQueueCsv failed", e);
    return { ok: false, error: e instanceof Error ? e.message : "Import failed — see server logs." };
  }
}

/** Marks the current lead's queue item `done` (a call was logged) and returns the new current
 *  state. Called right after a successful `logLeadActivity` in PowerDialQueue.tsx — the call log
 *  itself is a separate write (same path DialerDrawer uses), this only advances the queue. */
export async function advanceQueue(region?: string): Promise<Result<QueueState>> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to use the dial queue." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };

  const data = await markCurrentQueueItem(getDb(), u.id, "done", asRegion(region));
  revalidatePath("/o/calls/queue");
  return { ok: true, data };
}

/** Rep-initiated skip (didn't call, still wants to move on). */
export async function skipCurrent(region?: string): Promise<Result<QueueState>> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to use the dial queue." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };

  const data = await markCurrentQueueItem(getDb(), u.id, "skipped", asRegion(region));
  revalidatePath("/o/calls/queue");
  return { ok: true, data };
}

/** Marks a lemlist "phone" task done (M65) — fired by PowerDialQueue.tsx's wrappedLogCall for
 *  every call logged from the native queue, any disposition at all, manual or auto (M62's
 *  AMD/no-answer auto-disposition already funnels through the same wrappedLogCall). Deliberately
 *  NOT gated by outcome the way lib/lemlist/pushback.ts's pushCallOutcomeToLemlist() is — closing
 *  out the lemlist task just means "this call happened," independent of what was said on it;
 *  that's a separate, narrower concern from whether to pause/mark-interested/unsubscribe the lead.
 *  Best-effort, matching every other lemlist push in this app: a failure here must never surface
 *  to the rep or unwind the call log that already committed — this fires after that write is
 *  already durable. Same signed-in-user gate as every other exported action in this file (a
 *  Next.js server action is a real POST endpoint regardless of which client code happens to call
 *  it) — no stronger RBAC beyond that, since marking a lemlist task done isn't a write against
 *  this app's own data. */
export async function markQueueTaskDone(taskId: string): Promise<void> {
  const u = await getCurrentUser().catch(() => null);
  if (!u || !lemlistConfigured()) return;
  try {
    await markTaskDone(taskId);
  } catch (e) {
    console.error(`lemlist: failed to mark task ${taskId} done`, e);
  }
}


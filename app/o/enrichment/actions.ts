"use server";
import { revalidatePath } from "next/cache";
import { hasDb, getDb } from "@/lib/db/client";
import { importLeadRows, type ImportSummary } from "@/lib/db/import-leads";
import type { FieldMapping } from "@/lib/leads/field-mapping";
import { getCurrentUser } from "@/lib/auth/dal";
import { isAdmin, canEditAny } from "@/lib/auth/rbac";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { leads } from "@/lib/db/schema";
import { listFieldDefs, createFieldDef } from "@/lib/db/custom-fields";
import { jsonbMerge } from "@/lib/db/jsonb-merge";
import { SITE_SIGNALS, leadDomain, profileSite } from "@/lib/signals/site-profile";

export type ImportResult = ({ ok: true } & ImportSummary) | { ok: false; error: string };

// Rows are parsed client-side (the mapping UI needs them for the live preview anyway) and passed
// through as-is, so what the user previewed and confirmed is exactly what gets imported — no
// second, potentially divergent parse/mapping pass on the server.
export async function importLeadsCsv(
  rows: Record<string, unknown>[],
  mapping: FieldMapping
): Promise<ImportResult> {
  if (!hasDb()) {
    return {
      ok: false,
      error: "Connect a Postgres database (set DATABASE_URL) to persist imported leads.",
    };
  }
  if (!rows.length) return { ok: false, error: "No rows found in the CSV." };

  const u = await getCurrentUser().catch(() => null);
  const summary = await importLeadRows(getDb(), rows, mapping, u?.id ?? null);
  revalidatePath("/o/leads");
  return { ok: true, ...summary };
}

/* Website signals (ported from Harvey — see lib/signals/site-profile.ts). Enabling creates one
   lead custom field per signal; profiling only ever writes signals whose field exists, so deleting
   a field in Admin → Fields is how a signal gets switched off. */
export async function enableSiteSignals(): Promise<{ ok: true; created: number } | { ok: false; error: string }> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) first." };
  const u = await getCurrentUser().catch(() => null);
  if (!u || !isAdmin(u.role)) return { ok: false, error: "Only admins can add signal fields." };
  const db = getDb();
  const have = new Set((await listFieldDefs(db, "lead")).map((d) => d.key));
  let created = 0;
  for (const s of SITE_SIGNALS) {
    if (have.has(s.key)) continue;
    await createFieldDef(db, { label: s.label, fieldType: s.fieldType, entityTypes: ["lead"], presetKey: s.key }, u.id);
    created++;
  }
  revalidatePath("/o/enrichment");
  return { ok: true, created };
}

const PROFILE_BATCH = 15; // ponytail: fixed batch per click, fits maxDuration 60; move to a cron if the backlog grows
const PROFILE_CONCURRENCY = 5;

export async function profileLeadSites(): Promise<
  { ok: true; profiled: number; unreachable: number; remaining: number } | { ok: false; error: string }
> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) first." };
  const u = await getCurrentUser().catch(() => null);
  if (!u || !canEditAny(u.role)) return { ok: false, error: "You don't have permission to enrich leads." };
  const db = getDb();
  const enabled = new Set((await listFieldDefs(db, "lead")).map((d) => d.key).filter((k) => k.startsWith("sig_")));
  if (!enabled.has("sig_profiled_at")) return { ok: false, error: "Enable website signals first." };

  const unprofiled = and(isNull(leads.deletedAt), eq(leads.converted, false), sql`${leads.customFields}->>'sig_profiled_at' IS NULL`);
  const batch = await db
    .select({ id: leads.id, email: leads.email, customFields: leads.customFields })
    .from(leads)
    .where(unprofiled)
    .orderBy(desc(leads.createdAt))
    .limit(PROFILE_BATCH);

  const today = new Date();
  let unreachable = 0;
  const work = async (lead: (typeof batch)[number]) => {
    const domain = leadDomain((lead.customFields as Record<string, unknown> | null)?.website, lead.email);
    const found = domain ? await profileSite(domain, today) : null;
    if (!found) unreachable++;
    const patch: Record<string, unknown> = { ...found, sig_site_unreachable: !found, sig_profiled_at: today.toISOString().slice(0, 10) };
    const allowed = Object.fromEntries(Object.entries(patch).filter(([k]) => enabled.has(k)));
    await db.update(leads).set({ customFields: jsonbMerge(leads.customFields, allowed) }).where(eq(leads.id, lead.id));
  };
  for (let i = 0; i < batch.length; i += PROFILE_CONCURRENCY) {
    await Promise.all(batch.slice(i, i + PROFILE_CONCURRENCY).map(work));
  }

  const [{ remaining }] = await db.select({ remaining: sql<number>`count(*)::int` }).from(leads).where(unprofiled);
  revalidatePath("/o/enrichment");
  revalidatePath("/o/leads");
  return { ok: true, profiled: batch.length, unreachable, remaining };
}

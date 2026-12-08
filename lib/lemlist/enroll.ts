/* Enroll a GTMEngine lead into a Lemlist campaign. Sequences stay in Lemlist; this is the
   Engine → Lemlist create-in-campaign path. Phone/email gates live here so the server action
   and smoke tests share one rule. */
import { and, eq, inArray } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { leads, enrollments } from "../db/schema";
import { normalizePhone } from "@/lib/leads/phone";
import { addLeadToCampaign } from "./client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

type LeadRow = typeof leads.$inferSelect;

export type EnrollStatus = "enrolled" | "skipped" | "blocked" | "failed";

export type EnrollOutcome = {
  status: EnrollStatus;
  reason?: string;
  lemlistLeadId?: string;
};

function clean(v: string | null | undefined): string | null {
  const t = (v ?? "").trim();
  return t ? t : null;
}

function cf(lead: LeadRow): Record<string, string | undefined> {
  return ((lead.customFields as Record<string, string | undefined> | null) ?? {});
}

export function leadEnrollEmail(lead: LeadRow): string | null {
  return clean(lead.verifiedEmail) ?? clean(lead.email);
}

/** Same resolution as list/detail/DNC: verifiedPhone, then mobile, then phone. Prefer E.164. */
export function leadEnrollPhone(lead: LeadRow): string | null {
  const c = cf(lead);
  return (
    clean(lead.verifiedPhone) ??
    normalizePhone(c.mobile) ??
    normalizePhone(c.phone) ??
    clean(c.mobile) ??
    clean(c.phone)
  );
}

function companyDomain(raw: string | undefined): string | null {
  const t = clean(raw);
  if (!t) return null;
  return t.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0] || null;
}

export async function enrollLeadInCampaign(db: AnyPgDb, lead: LeadRow, campaignId: string): Promise<EnrollOutcome> {
  if (lead.lemlistCampaignId === campaignId) {
    return { status: "skipped", reason: "already in this sequence", lemlistLeadId: lead.lemlistLeadId ?? undefined };
  }
  if (lead.lemlistCampaignId) {
    return { status: "skipped", reason: "already in another sequence" };
  }
  // One person, one sequence: the GTM Engine's own sequences (docs/outreach-engine.md) count too.
  const [live] = await db.select({ id: enrollments.id }).from(enrollments).where(and(eq(enrollments.leadId, lead.id), inArray(enrollments.status, ["active", "paused"]))).limit(1);
  if (live) return { status: "skipped", reason: "already in a GTM Engine sequence" };

  const email = leadEnrollEmail(lead);
  if (!email) return { status: "blocked", reason: "missing email" };
  const phone = leadEnrollPhone(lead);
  if (!phone) return { status: "blocked", reason: "missing phone" };

  const c = cf(lead);
  try {
    const created = await addLeadToCampaign(campaignId, email, {
      firstName: lead.firstName,
      lastName: c.last_name ?? null,
      companyName: c.organisation ?? null,
      jobTitle: c.job_title ?? null,
      linkedinUrl: c.linkedin ?? null,
      phone,
      companyDomain: companyDomain(c.website) ?? c.companyDomain ?? null,
    });
    await db
      .update(leads)
      .set({
        lemlistLeadId: created.id,
        lemlistCampaignId: campaignId,
        outreachStatus: "In sequence",
        updatedAt: new Date(),
      })
      .where(eq(leads.id, lead.id));
    return { status: "enrolled", lemlistLeadId: created.id };
  } catch (e) {
    return { status: "failed", reason: e instanceof Error ? e.message : "lemlist enroll failed" };
  }
}

"use server";
/* Calls page (M58) — dialpad ad-hoc call logging + call-costs data fetch. Same RBAC/auth-wrapping
   split as every other app-side actions.ts file: pure DB/Twilio logic lives in lib/, this wraps it. */
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { hasDb, getDb } from "@/lib/db/client";
import { leads } from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/auth/dal";
import { canWrite } from "@/lib/auth/rbac";
import { logManualInteraction, type ActivityDirection } from "@/lib/db/interactions-write";
import { normalizePhone } from "@/lib/leads/phone";
import { twilioConfigured } from "@/lib/twilio/client";
import { getCallCharges, getUsageBreakdown, getAccountBalance, type CallChargesResult, type UsageBreakdownResult, type BalanceResult } from "@/lib/twilio/costs";

function str(fd: FormData, k: string): string | null {
  const v = fd.get(k);
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** Logs a call placed from the Dialpad tab — no lead is picked up front (the whole point of a
 *  free-dial pad is calling any number), so this tries to attach it to an existing Lead by exact
 *  E.164 phone match first; falls back to a lead-less interaction (still shows up in the Call log
 *  tab) rather than refusing to log anything. */
export async function logAdHocCall(fd: FormData): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to log calls." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot log calls." };

  const phone = normalizePhone(str(fd, "phone"));
  if (!phone) return { ok: false, error: "Invalid phone number." };

  const occurredAtStr = str(fd, "occurredAt");
  const occurredAt = occurredAtStr ? new Date(occurredAtStr) : new Date();
  if (Number.isNaN(occurredAt.getTime())) return { ok: false, error: "Invalid date." };
  const directionRaw = str(fd, "direction");
  const direction: ActivityDirection = directionRaw === "inbound" ? "inbound" : "outbound";

  const db = getDb();
  const [matchedLead] = await db.select({ id: leads.id }).from(leads).where(eq(leads.verifiedPhone, phone)).limit(1);

  try {
    const { id } = await logManualInteraction(db, {
      type: "call",
      direction,
      subject: str(fd, "subject"),
      body: str(fd, "body"),
      occurredAt,
      leadId: matchedLead?.id ?? null,
      disposition: str(fd, "disposition"),
      sentiment: str(fd, "sentiment"),
      operator: str(fd, "operator"),
    });
    revalidatePath("/o/calls");
    if (matchedLead) {
      revalidatePath(`/o/leads/${matchedLead.id}`);
      // Same reasoning as setDemoOutcome/logLeadActivity in app/o/leads/actions.ts: logManualInteraction
      // can auto-disqualify this lead (M89, "Not interested"/"Do not contact" dispositions), which
      // moves the Outreach dashboard funnel's numbers — this path was missed when M95 fixed the same
      // staleness everywhere else, since ad-hoc Dialpad calls go through this file, not leads/actions.ts.
      revalidatePath("/o");
    }
    return { ok: true, id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to log the call." };
  }
}

export type CallCostsData = { charges: CallChargesResult; usage: UsageBreakdownResult | null; balance: BalanceResult | null };

/** Call costs tab data — pulled live from Twilio on demand (not cached, not fetched on every page
 *  load), same three-endpoint shape as S9N-Dialer-CompanyAcct's costs.html
 *  (call_charges/usage_breakdown/balance). Usage/balance are best-effort: a permissions error on
 *  either shouldn't hide the per-call charges the rest of the dashboard is built from. */
export async function fetchCallCosts(since: string, until?: string): Promise<{ ok: true; data: CallCostsData } | { ok: false; error: string }> {
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!twilioConfigured()) return { ok: false, error: "Dialer not connected — Twilio isn't configured." };

  try {
    const [charges, usage, balance] = await Promise.all([
      getCallCharges(since, until),
      getUsageBreakdown(since, until).catch(() => null),
      getAccountBalance().catch(() => null),
    ]);
    return { ok: true, data: { charges, usage, balance } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not load call charges." };
  }
}

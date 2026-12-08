/* Org-wide settings (admin console → Settings). Generic key/value store (see orgSettings's own
   schema comment) — this file is the one currently-used key: "default_currency". Degrades to the
   fallback instead of throwing if the org_settings table doesn't exist yet (migration 0029 not
   applied) — same pattern lib/db/custom-fields.ts's listFieldDefs already uses for a missing
   custom_field_defs table. */
import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { orgSettings } from "./schema";
import { hasDb, getDb } from "./client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type CurrencyOption = { code: string; symbol: string; label: string };

export const CURRENCIES: CurrencyOption[] = [
  { code: "USD", symbol: "$", label: "US Dollar ($)" },
  { code: "GBP", symbol: "£", label: "British Pound (£)" },
  { code: "EUR", symbol: "€", label: "Euro (€)" },
  { code: "CAD", symbol: "CA$", label: "Canadian Dollar (CA$)" },
  { code: "INR", symbol: "₹", label: "Indian Rupee (₹)" },
];

export const DEFAULT_CURRENCY = "USD";

const DEFAULT_CURRENCY_KEY = "default_currency";

/** The workspace's admin-configured default currency code (e.g. "USD") — used everywhere a money
 *  figure has no more specific currency of its own (KPI tiles, Opportunity values — Opportunity
 *  has no currency column, see schema.ts). Products/Quotes/MSAs carry their own `currency` column
 *  and should prefer that over this when displaying a specific row — see lib/crm-data.ts's
 *  money()/moneyShort() call sites for the convention (row currency ?? getDefaultCurrency()). */
export async function getDefaultCurrency(db: AnyPgDb): Promise<string> {
  try {
    const [row] = await db.select({ value: orgSettings.value }).from(orgSettings).where(eq(orgSettings.key, DEFAULT_CURRENCY_KEY)).limit(1);
    const code = row?.value;
    return code && CURRENCIES.some((c) => c.code === code) ? code : DEFAULT_CURRENCY;
  } catch {
    return DEFAULT_CURRENCY;
  }
}

/** Convenience wrapper for the ~20 read-only call sites that just need "the currency to display
 *  money in" and don't otherwise touch the DB — demo mode (no DATABASE_URL) short-circuits to
 *  DEFAULT_CURRENCY without a query, same hasDb()-gated convention every other DB-backed read in
 *  this app already follows. */
export async function getCurrentCurrency(): Promise<string> {
  return hasDb() ? getDefaultCurrency(getDb()) : DEFAULT_CURRENCY;
}

export async function setDefaultCurrency(db: AnyPgDb, code: string, actorId: string | null): Promise<void> {
  if (!CURRENCIES.some((c) => c.code === code)) throw new Error("Unknown currency.");
  await db
    .insert(orgSettings)
    .values({ key: DEFAULT_CURRENCY_KEY, value: code, updatedBy: actorId })
    .onConflictDoUpdate({ target: orgSettings.key, set: { value: code, updatedAt: new Date(), updatedBy: actorId } });
}

/* ---------- Fiscal year start month (M167) ---------- */
// Same generic org_settings key/value store as currency above, cloned pattern. Drives
// getClosedArrSummary()'s QTD/FYTD split — independent of the deal-term FY1-FY5 revenue-breakdown
// custom fields (Admin -> Fields), which are per-opportunity and don't touch this workspace-level
// calendar setting.
export const MONTHS: { value: string; label: string }[] = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
].map((label, i) => ({ value: String(i + 1), label }));

export const DEFAULT_FISCAL_YEAR_START_MONTH = 1; // calendar year — untouched workspaces render as they always have

const FISCAL_YEAR_START_MONTH_KEY = "fiscal_year_start_month";

export async function getFiscalYearStartMonth(db: AnyPgDb): Promise<number> {
  try {
    const [row] = await db.select({ value: orgSettings.value }).from(orgSettings).where(eq(orgSettings.key, FISCAL_YEAR_START_MONTH_KEY)).limit(1);
    const n = row?.value ? Number(row.value) : NaN;
    return Number.isInteger(n) && n >= 1 && n <= 12 ? n : DEFAULT_FISCAL_YEAR_START_MONTH;
  } catch {
    return DEFAULT_FISCAL_YEAR_START_MONTH;
  }
}

export async function getCurrentFiscalYearStartMonth(): Promise<number> {
  return hasDb() ? getFiscalYearStartMonth(getDb()) : DEFAULT_FISCAL_YEAR_START_MONTH;
}

export async function setFiscalYearStartMonth(db: AnyPgDb, month: number, actorId: string | null): Promise<void> {
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new Error("Month must be 1-12.");
  const value = String(month);
  await db
    .insert(orgSettings)
    .values({ key: FISCAL_YEAR_START_MONTH_KEY, value, updatedBy: actorId })
    .onConflictDoUpdate({ target: orgSettings.key, set: { value, updatedAt: new Date(), updatedBy: actorId } });
}

/* ---------- Closed-Won editor lock (M168) ---------- */
// Sachin/Rakesh review item 15: once an opportunity is Closed Won, only ONE named user (not a
// role) may edit it going forward. Same generic org_settings store; unset (empty string / no row)
// is the safe default — falls back to Admin-only, not "everyone." Enforced in app/d/actions.ts's
// beginBubbleEdit (widened oppGate) and updateOpportunityStage's reopen check.
const CLOSED_WON_EDITOR_KEY = "closed_won_editor_user_id";

export async function getClosedWonEditorUserId(db: AnyPgDb): Promise<string | null> {
  try {
    const [row] = await db.select({ value: orgSettings.value }).from(orgSettings).where(eq(orgSettings.key, CLOSED_WON_EDITOR_KEY)).limit(1);
    return row?.value || null;
  } catch {
    return null;
  }
}

export async function getCurrentClosedWonEditorUserId(): Promise<string | null> {
  return hasDb() ? getClosedWonEditorUserId(getDb()) : null;
}

/** `userId: null` clears the lock back to Admin-only. */
export async function setClosedWonEditorUserId(db: AnyPgDb, userId: string | null, actorId: string | null): Promise<void> {
  const value = userId ?? "";
  await db
    .insert(orgSettings)
    .values({ key: CLOSED_WON_EDITOR_KEY, value, updatedBy: actorId })
    .onConflictDoUpdate({ target: orgSettings.key, set: { value, updatedAt: new Date(), updatedBy: actorId } });
}

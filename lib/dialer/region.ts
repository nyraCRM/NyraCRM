/* Dial-queue region filter — buckets a lead by its phone's country calling code so a rep can work
   just one part of the world at a time (no ringing Europe at 2am). Derived from the E.164 number
   every queued lead already has (lib/leads/phone.ts normalizes on write), so there's no extra
   column to backfill. Each region carries one representative timezone, only for the "local time
   now" hint in the picker. */

export const DIAL_REGIONS = [
  { value: "na", label: "North America", tz: "America/New_York" },
  { value: "latam", label: "Latin America", tz: "America/Sao_Paulo" },
  { value: "europe", label: "Europe", tz: "Europe/Berlin" },
  { value: "mea", label: "Middle East & Africa", tz: "Asia/Dubai" },
  { value: "apac", label: "Asia-Pacific", tz: "Asia/Singapore" },
] as const;

export type DialRegion = (typeof DIAL_REGIONS)[number]["value"];

// ponytail: calling-code prefixes, not per-country — +1 lumps the Caribbean into NA, +7 counts
// Kazakhstan as Europe. Swap for libphonenumber-js country → region if that ever matters.
export function regionOfPhone(e164: string): DialRegion | null {
  const d = e164.replace(/^\+/, "");
  if (d.startsWith("1")) return "na";
  if (d.startsWith("5")) return "latam";
  if (/^(3|4|7|90)/.test(d)) return "europe";
  if (/^(2|96|97|98)/.test(d)) return "mea";
  if (/^(6|8|9)/.test(d)) return "apac";
  return null;
}

export function isDialRegion(v: unknown): v is DialRegion {
  return DIAL_REGIONS.some((r) => r.value === v);
}

/** Region-matching predicate for the queue — `undefined`/"all" means no filter. */
export function phoneInRegion(phone: string, region: DialRegion | undefined): boolean {
  return !region || regionOfPhone(phone) === region;
}

if (process.argv[1]?.endsWith("region.ts")) {
  const cases: [string, DialRegion | null][] = [
    ["+14155551234", "na"], ["+5511987654321", "latam"], ["+525512345678", "latam"],
    ["+442071838750", "europe"], ["+33123456789", "europe"], ["+905321234567", "europe"],
    ["+971501234567", "mea"], ["+27821234567", "mea"], ["+919876543210", "apac"],
    ["+6591234567", "apac"], ["+81312345678", "apac"],
  ];
  for (const [p, want] of cases) console.assert(regionOfPhone(p) === want, `${p} → ${regionOfPhone(p)}, want ${want}`);
  console.log("region self-check done");
}

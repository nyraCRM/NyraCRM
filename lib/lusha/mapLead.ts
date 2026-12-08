/* Maps a normalized Lusha profile onto this app's Lead fields — mirrors lib/prospeo/mapLead.ts
   exactly (same MappedLeadFields shape, same field-by-field mapping, same employee-count bucketing,
   same deliberate omission of company revenue) since LushaProfile and ProspeoProfile carry the
   identical normalized shape. Kept as its own file rather than a thin re-export of the Prospeo
   version so the two vendors stay fully independent — a future change to one enrichment mapping
   (e.g. Prospeo adjusting its bucket boundaries) shouldn't silently also change the other's. */
import type { LushaProfile } from "./client";

const EMPLOYEE_BUCKETS: [max: number, label: string][] = [
  [10, "1-10"],
  [50, "11-50"],
  [200, "51-200"],
  [500, "201-500"],
  [1000, "501-1000"],
];

/** Buckets a raw headcount into this app's fixed `no_of_employees` select options. Realistically
 *  always a no-op for Lusha today (LushaProfile.employeeCount is always null — see client.ts's own
 *  comment), kept for parity with Prospeo's mapping and in case a future Lusha endpoint adds it. */
function bucketEmployeeCount(n: number | null): string | null {
  if (n == null) return null;
  for (const [max, label] of EMPLOYEE_BUCKETS) if (n <= max) return label;
  return "1000+";
}

export type MappedLeadFields = {
  firstName: string | null;
  verifiedEmail: string | null;
  verifiedPhone: string | null;
  /** Keyed by custom-field `key` (not `cf_<key>`) — matches CustomFieldInputs' `values` prop. */
  customFields: Record<string, string>;
};

export function mapLushaToLeadFields(profile: LushaProfile): MappedLeadFields {
  const customFields: Record<string, string> = {};
  const set = (key: string, value: string | null | undefined) => {
    if (value) customFields[key] = value;
  };

  set("last_name", profile.lastName);
  set("job_title", profile.jobTitle);
  set("linkedin", profile.linkedinUrl);
  set("organisation", profile.companyName);
  set("website", profile.companyWebsite);
  set("industry", profile.industry);
  // Same merge as lib/prospeo/mapLead.ts (M87) — "territory" and "country" were separate lead
  // custom fields holding the same geography data; now both vendors write to "country".
  set("country", profile.territory);
  set("mobile", profile.verifiedPhone);
  const employeeBucket = bucketEmployeeCount(profile.employeeCount);
  if (employeeBucket) customFields.no_of_employees = employeeBucket;

  return {
    firstName: profile.firstName,
    verifiedEmail: profile.verifiedEmail,
    verifiedPhone: profile.verifiedPhone,
    customFields,
  };
}

/* Maps a normalized Prospeo profile onto this app's Lead fields — the typed enrichment columns
   (verifiedEmail/verifiedPhone) plus whichever lead-scoped custom fields (lib/db/custom-fields.ts)
   the data can fill. Deliberately does NOT map company revenue: Prospeo reports it in USD with no
   FX conversion, and the app's `annual_revenue` custom field is explicitly labelled "(£)" — writing
   an unconverted number into a £ field would be quietly wrong, so it's left for the rep to fill in
   by hand instead. */
import type { ProspeoProfile } from "./client";

const EMPLOYEE_BUCKETS: [max: number, label: string][] = [
  [10, "1-10"],
  [50, "11-50"],
  [200, "51-200"],
  [500, "201-500"],
  [1000, "501-1000"],
];

/** Buckets a raw headcount into this app's fixed `no_of_employees` select options — Prospeo's own
 *  `employee_range` string doesn't line up with this app's bucket boundaries, so the exact count is
 *  rebucketed here rather than passed through. */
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

export function mapProspeoToLeadFields(profile: ProspeoProfile): MappedLeadFields {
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
  // "territory" (state + country combined) was a separate custom field from "country" until M87
  // merged them — both keyed the same "lead" object, both effectively the same geography data.
  // Written to "country" now; ProspeoProfile's own `territory` name is unchanged since that's this
  // vendor client's internal concept, independent of which CRM custom-field key consumes it.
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

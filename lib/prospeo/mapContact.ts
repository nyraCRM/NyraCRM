/* Maps a normalized Prospeo profile onto a Contact — the counterpart to mapLead.ts. A Contact has
   no typed enrichment columns of its own (unlike Lead's verifiedEmail/verifiedPhone), so everything
   but lastName (a real typed column) lands in customFields, using the same shared key convention
   Lead already uses (job_title/linkedin/phone) plus `verifiedEmail`, matching the key
   lib/db/convert.ts's Lead→Contact conversion already writes on that path. Deliberately skips the
   company-context fields mapLead.ts captures (organisation/website/industry/etc.) — a Contact
   created here is already scoped to a known Account, so that context doesn't need re-capturing. */
import type { ProspeoProfile } from "./client";

export type MappedContactFields = {
  lastName: string | null;
  verifiedEmail: string | null;
  /** Keyed by custom-field `key` (not `cf_<key>`) — matches CustomFieldInputs' `values` prop. */
  customFields: Record<string, string>;
};

export function mapProspeoToContactFields(profile: ProspeoProfile): MappedContactFields {
  const customFields: Record<string, string> = {};
  const set = (key: string, value: string | null | undefined) => {
    if (value) customFields[key] = value;
  };

  set("job_title", profile.jobTitle);
  set("linkedin", profile.linkedinUrl);
  set("phone", profile.verifiedPhone);

  return {
    lastName: profile.lastName,
    verifiedEmail: profile.verifiedEmail,
    customFields,
  };
}

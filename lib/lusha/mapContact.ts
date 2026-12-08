/* Maps a normalized Lusha profile onto a Contact — mirrors lib/prospeo/mapContact.ts exactly
   (same MappedContactFields shape, same field-by-field mapping) since LushaProfile and
   ProspeoProfile carry the identical normalized shape. Kept as its own file rather than a thin
   re-export of the Prospeo version for the same reason lib/lusha/mapLead.ts is: the two vendors
   stay fully independent. */
import type { LushaProfile } from "./client";

export type MappedContactFields = {
  lastName: string | null;
  verifiedEmail: string | null;
  /** Keyed by custom-field `key` (not `cf_<key>`) — matches CustomFieldInputs' `values` prop. */
  customFields: Record<string, string>;
};

export function mapLushaToContactFields(profile: LushaProfile): MappedContactFields {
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

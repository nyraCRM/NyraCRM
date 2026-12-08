/* Maps a normalized Floqer profile onto an *existing* lead's still-blank fields. Unlike
   lib/prospeo/mapLead.ts (which fills a fresh New Lead form with nothing yet to preserve), this
   runs against a lead that may already carry data a rep entered by hand — every field is filled
   only when the lead's current value is blank, never overwritten. Pure/framework-free so it's
   testable without a network call — see scripts/db-selftest.ts. */
import type { FloqerProfile } from "./client";

export type ExistingLeadFields = {
  lastName: string | null | undefined;
  jobTitle: string | null | undefined;
  city: string | null | undefined;
  state: string | null | undefined;
  country: string | null | undefined;
  /** The lead's primary, visible Email field (leads.email) — NOT verifiedEmail. A found Work
   *  Email only ever fills *this*, since verifiedEmail has no UI surface on the lead detail page
   *  (it's written but never displayed) — see the "Work Email wasn't syncing" bug this replaced. */
  email: string | null | undefined;
  verifiedPhone: string | null | undefined;
};

export type FloqerLeadPatch = {
  customFields: Record<string, string>;
  email?: string;
  /** Set alongside `email` whenever it fills — same "this value came from an enrichment
   *  provider" signal Prospeo/Lusha already write at lead creation (lib/prospeo/mapLead.ts).
   *  Not surfaced anywhere on its own; kept for parity/future use, not a second visible field. */
  verifiedEmail?: string;
  verifiedPhone?: string;
  /** Human-readable labels of what actually got filled — empty when the run found data but every
   *  matching field was already set, so the caller can tell "no-op" apart from "nothing found". */
  filled: string[];
};

export function mapFloqerToLeadPatch(profile: FloqerProfile, existing: ExistingLeadFields): FloqerLeadPatch {
  const filled: string[] = [];
  const customFields: Record<string, string> = {};

  if (!existing.lastName && profile.lastName) {
    customFields.last_name = profile.lastName;
    filled.push("Last name");
  }
  if (!existing.jobTitle && profile.jobTitle) {
    customFields.job_title = profile.jobTitle;
    filled.push("Job title");
  }
  // Kept as three separate fields (not merged into "country" the way lib/prospeo/mapLead.ts's
  // territory->country handling does — M87) because this org has dedicated City/State/Country
  // custom fields for Leads already; each fills independently and blank-only, same rule as
  // every other field below.
  if (!existing.city && profile.city) {
    customFields.city = profile.city;
    filled.push("City");
  }
  if (!existing.state && profile.state) {
    customFields.state = profile.state;
    filled.push("State");
  }
  if (!existing.country && profile.country) {
    customFields.country = profile.country;
    filled.push("Country");
  }

  const patch: FloqerLeadPatch = { customFields, filled };
  if (!existing.email && profile.workEmail) {
    patch.email = profile.workEmail;
    patch.verifiedEmail = profile.workEmail;
    filled.push("Email");
  }
  if (!existing.verifiedPhone && profile.phone) {
    patch.verifiedPhone = profile.phone;
    filled.push("Phone");
  }
  return patch;
}

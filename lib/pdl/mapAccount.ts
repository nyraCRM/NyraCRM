/* Maps a normalized PDL company profile onto Account fields — the counterpart to
   lib/pdl/client.ts's normalize(). Deliberately narrower than the full PDL payload: only fields
   with a real home in this app's Account schema (see docs/handoff.md's Account field inventory).

   Two custom fields with an existing typed/generic counterpart are deliberately left unmapped to
   avoid writing the same fact twice: `industry` (the RESERVED `sector` field already captures
   this) and the generic `website` custom field (the typed `domain` column already captures this).
   `description` is skipped too — it overlaps `about_us`, and one text blob is enough.

   `annual_revenue` is USD (relabelled from its original HubSpot-imported "(£)" label — see the
   handoff for that decision) and gets PDL's `inferred_revenue` range parsed to a midpoint number
   by lib/pdl/client.ts's parseRevenueRange(). Unlike Prospeo/Lusha's lead mapping, which skips
   revenue entirely over a £-vs-USD mismatch, this field's currency now matches PDL's own. */
import type { PDLCompanyProfile } from "./client";

export type MappedAccountFields = {
  name: string | null;
  domain: string | null;
  /** Keyed by custom-field `key` (not `cf_<key>`) — matches CustomFieldInputs' `values` prop. */
  customFields: Record<string, string>;
  /** PDL's raw revenue range string, e.g. "$50M-$100M" — surfaced only for the enrich preview's
   *  sanity-check caption next to annual_revenue; never written anywhere by itself. */
  inferredRevenueRaw: string | null;
};

export function mapPDLToAccountFields(profile: PDLCompanyProfile): MappedAccountFields {
  const customFields: Record<string, string> = {};
  const set = (key: string, value: string | null | undefined) => {
    if (value) customFields[key] = value;
  };

  set("sector", profile.sector);
  set("hq", profile.hq);
  set("employees", profile.employees);
  set("about_us", profile.aboutUs);
  set("founded_year", profile.foundedYear);
  // Checkbox convention (CustomFieldInputs/parseCustomFields): key PRESENT = checked, regardless
  // of value — the string "false" is truthy in JS, so writing it would render as checked. Only
  // set the key when PDL says public; leaving it absent means "not checked", matching the same
  // "present at all = checked" rule the rest of this app's checkbox fields already use.
  if (profile.isPublic === true) customFields.is_public = "true";
  set("linkedin_company_page", profile.linkedinCompanyPage);
  set("twitterhandle", profile.twitterHandle);
  set("total_money_raised", profile.totalMoneyRaised);
  set("city", profile.city);
  set("state", profile.state);
  set("country", profile.country);
  set("address", profile.address);
  set("address2", profile.address2);
  set("zip_postal_code", profile.zipPostalCode);
  if (profile.annualRevenue != null) customFields.annual_revenue = String(profile.annualRevenue);

  return {
    name: profile.name,
    domain: profile.domain,
    customFields,
    inferredRevenueRaw: profile.inferredRevenueRaw,
  };
}

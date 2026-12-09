import { getIntegrationCredential } from "@/lib/integrations/credentials";

/* Thin Lusha API client — person enrichment keyed by name + company (Vendor 2 for New Lead's
   enrich flow, alongside lib/prospeo/client.ts's Vendor 1). Auth: header `api_key: <key>`, per
   Lusha's V3 API docs (docs.lusha.com). Env var is `LUSHA_API_KEY`, matching what's actually set
   in this deployment.

   Uses Search & Enrich (POST /v3/contacts/search-and-enrich) rather than the separate Search-then
   -Enrich two-step flow — one call, no intermediate id to round-trip, exactly what a single
   "Lusha" button in the New Lead form needs. Request/response shape below is copied directly from
   Lusha's own published schema and example (docs.lusha.com/apis/openapi/search-and-enrich/
   searchandenrichcontacts.md), not guessed. */

const BASE_URL = "https://api.lusha.com";

/** True when a Lusha API key is configured. Callers should degrade gracefully when false. */
export async function lushaConfigured(): Promise<boolean> {
  return Boolean(await getIntegrationCredential("LUSHA_API_KEY"));
}

export class LushaError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = "LushaError";
  }
}

type RawEmail = { email?: string | null; type?: string | null; confidence?: string | null };
type RawPhone = { number?: string | null; type?: string | null };
type RawResult = {
  firstName?: string | null;
  lastName?: string | null;
  jobTitle?: { title?: string | null } | null;
  location?: { country?: string | null; state?: string | null } | null;
  emails?: RawEmail[] | null;
  phones?: RawPhone[] | null;
  company?: { name?: string | null; domain?: string | null; industry?: string | null } | null;
  socialLinks?: { linkedin?: string | null } | null;
  error?: { code?: string; message?: string } | null;
};
type RawSearchAndEnrichResponse = {
  requestId?: string;
  results?: RawResult[];
  billing?: { creditsCharged?: number; resultsReturned?: number };
};

/** Same shape as lib/prospeo/client.ts's ProspeoProfile — lets lib/lusha/mapLead.ts reuse
 *  lib/prospeo/mapLead.ts's exact mapping logic (see that file) rather than a parallel copy.
 *  Lusha's search-and-enrich response has no headcount/employee-count field at all (that's a
 *  Company-Enrich-only datapoint this app doesn't call), so employeeCount is always null here —
 *  an honest gap, not a guess. */
export type LushaProfile = {
  firstName: string | null;
  lastName: string | null;
  jobTitle: string | null;
  linkedinUrl: string | null;
  verifiedEmail: string | null;
  verifiedPhone: string | null;
  companyName: string | null;
  companyWebsite: string | null;
  industry: string | null;
  employeeCount: number | null;
  territory: string | null;
};

/** Best work email first (a cold-outreach lead's own inbox, not a personal address), else
 *  whatever Lusha returned first — Lusha's "confidence" is a letter grade, not a boolean the way
 *  Prospeo's VERIFIED status is, so there's no stronger signal than "revealed at all" to filter on. */
function pickEmail(emails: RawEmail[] | null | undefined): string | null {
  if (!emails?.length) return null;
  const work = emails.find((e) => e.type === "work" && e.email);
  return (work ?? emails.find((e) => e.email))?.email ?? null;
}
function pickPhone(phones: RawPhone[] | null | undefined): string | null {
  if (!phones?.length) return null;
  const mobile = phones.find((p) => (p.type === "mobile" || p.type === "direct") && p.number);
  return (mobile ?? phones.find((p) => p.number))?.number ?? null;
}

function normalize(r: RawResult): LushaProfile {
  const territory = [r.location?.state, r.location?.country].filter(Boolean).join(", ") || null;
  return {
    firstName: r.firstName ?? null,
    lastName: r.lastName ?? null,
    jobTitle: r.jobTitle?.title ?? null,
    linkedinUrl: r.socialLinks?.linkedin ?? null,
    verifiedEmail: pickEmail(r.emails),
    verifiedPhone: pickPhone(r.phones),
    companyName: r.company?.name ?? null,
    companyWebsite: r.company?.domain ?? null,
    industry: r.company?.industry ?? null,
    employeeCount: null,
    territory,
  };
}

/** Strips a scheme/path/trailing slash off a company website so it reads as a bare domain —
 *  Lusha's own field is literally named `companyDomain`, and its docs' own example passes a bare
 *  name, not a URL. Same spirit as lib/db/convert.ts's deriveDomain(). */
function toDomain(website: string): string {
  return website.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/.*$/, "");
}

/** Enrich a person by first name + last name + company website. Returns `null` on a clean
 *  "no match" (NOT_FOUND) — throws LushaError for everything else (bad key, no credits, rate
 *  limit) so the caller can tell "no data" apart from "broken", same contract as
 *  lib/prospeo/client.ts's enrichPersonByEmail(). */
export async function enrichPersonByNameAndCompany(firstName: string, lastName: string, companyWebsite: string): Promise<LushaProfile | null> {
  const key = await getIntegrationCredential("LUSHA_API_KEY");
  if (!key) throw new LushaError("Lusha is not configured", 0);

  const res = await fetch(`${BASE_URL}/v3/contacts/search-and-enrich`, {
    method: "POST",
    headers: {
      api_key: key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      contacts: [{ firstName, lastName, companyDomain: toDomain(companyWebsite) }],
      reveal: ["emails", "phones"],
    }),
  });

  const body = (await res.json().catch(() => null)) as RawSearchAndEnrichResponse | null;

  if (!res.ok) {
    throw new LushaError(`Lusha ${res.status}${body ? `: ${JSON.stringify(body).slice(0, 200)}` : ""}`, res.status);
  }

  const result = body?.results?.[0];
  if (!result) return null;
  if (result.error) {
    if (result.error.code === "NOT_FOUND") return null;
    throw new LushaError(`Lusha ${result.error.code ?? "error"}: ${result.error.message ?? "enrichment failed"}`, res.status);
  }

  return normalize(result);
}

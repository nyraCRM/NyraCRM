import { getIntegrationCredential } from "@/lib/integrations/credentials";

/* Thin Prospeo API client — person enrichment keyed by email.
   Auth: header `X-KEY: <api key>`, per Prospeo's API docs
   (https://prospeo.io/api-docs/enrich-person). One credit per email found; 10 credits if a
   mobile is requested and found (not requested here — this app only asks for email-keyed
   enrichment, no `enrich_mobile`/`only_verified_mobile`).

   Env var is `PROSPEO_KEY` (matches what's actually set in this deployment), not the
   `PROSPEO_API_KEY` name lemlist's equivalent would suggest — kept as-is rather than renamed,
   since the deployed env var is the source of truth. */

const BASE_URL = "https://api.prospeo.io";

/** True when a Prospeo API key is configured. Callers should degrade gracefully when false. */
export async function prospeoConfigured(): Promise<boolean> {
  return Boolean(await getIntegrationCredential("PROSPEO_KEY"));
}

export class ProspeoError extends Error {
  constructor(
    message: string,
    readonly code: string | null,
    readonly status: number
  ) {
    super(message);
    this.name = "ProspeoError";
  }
}

type RawJobHistoryEntry = {
  title?: string;
  company_name?: string;
  current?: boolean;
  start_year?: number;
  start_month?: number;
};

type RawPerson = {
  first_name?: string | null;
  last_name?: string | null;
  full_name?: string | null;
  linkedin_url?: string | null;
  current_job_title?: string | null;
  headline?: string | null;
  job_history?: RawJobHistoryEntry[];
  mobile?: {
    status?: string;
    revealed?: boolean;
    mobile?: string | null;
    mobile_international?: string | null;
  } | null;
  email?: {
    status?: string;
    revealed?: boolean;
    email?: string | null;
  } | null;
  location?: {
    country?: string | null;
    state?: string | null;
    city?: string | null;
  } | null;
};

type RawCompany = {
  name?: string | null;
  website?: string | null;
  domain?: string | null;
  industry?: string | null;
  employee_count?: number | null;
  employee_range?: string | null;
  location?: {
    country?: string | null;
    state?: string | null;
    city?: string | null;
  } | null;
} | null;

type RawEnrichPersonResponse = {
  error: boolean;
  error_code?: string;
  free_enrichment?: boolean;
  person?: RawPerson | null;
  company?: RawCompany;
};

/** Normalized shape this app actually maps onto lead fields — see lib/prospeo/mapLead.ts. */
export type ProspeoProfile = {
  firstName: string | null;
  lastName: string | null;
  jobTitle: string | null;
  linkedinUrl: string | null;
  /** Only set when Prospeo reports the email as VERIFIED and revealed. */
  verifiedEmail: string | null;
  /** Only set when Prospeo reports a mobile as VERIFIED and revealed (this app never requests
   *  mobile reveal, so this is realistically always null today — kept for when it is). */
  verifiedPhone: string | null;
  companyName: string | null;
  companyWebsite: string | null;
  industry: string | null;
  employeeCount: number | null;
  territory: string | null;
};

function normalize(raw: RawEnrichPersonResponse): ProspeoProfile {
  const p = raw.person ?? null;
  const c = raw.company ?? null;
  const loc = p?.location ?? c?.location ?? null;
  const territory = [loc?.state, loc?.country].filter(Boolean).join(", ") || null;

  return {
    firstName: p?.first_name ?? null,
    lastName: p?.last_name ?? null,
    jobTitle: p?.current_job_title ?? null,
    linkedinUrl: p?.linkedin_url ?? null,
    verifiedEmail: p?.email?.status === "VERIFIED" && p.email.revealed ? (p.email.email ?? null) : null,
    verifiedPhone: p?.mobile?.status === "VERIFIED" && p.mobile.revealed ? (p.mobile.mobile ?? null) : null,
    companyName: c?.name ?? null,
    companyWebsite: c?.website ?? c?.domain ?? null,
    industry: c?.industry ?? null,
    employeeCount: c?.employee_count ?? null,
    territory,
  };
}

export async function enrichPerson(data: Record<string, string>, provider: "Prospeo" | "Treg" = "Prospeo"): Promise<ProspeoProfile | null> {
  const key = await getIntegrationCredential(provider === "Treg" ? "TREG_KEY" : "PROSPEO_KEY");
  if (!key) throw new ProspeoError(`${provider} is not configured`, null, 0);

  const res = await fetch(provider === "Treg" ? "https://treg.to/call/prospeo.people.enrich" : `${BASE_URL}/enrich-person`, {
    method: "POST",
    headers: {
      [provider === "Treg" ? "X-Treg-Token" : "X-KEY"]: key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ data }),
    signal: AbortSignal.timeout(20000),
    redirect: "error",
  });

  const body = (await res.json().catch(() => null)) as RawEnrichPersonResponse | null;

  if (!res.ok || !body || body.error) {
    const code = body?.error_code ?? null;
    if (code === "NO_MATCH") return null;
    throw new ProspeoError(`${provider} ${res.status}${code ? ` (${code})` : ""}`, code, res.status);
  }

  return normalize(body);
}

/** Enrich a person by email. Returns `null` on a clean "no match" (not an error state a caller
 *  needs to surface differently from "nothing found") — throws ProspeoError for everything else
 *  (bad key, no credits, rate limit) so the caller can tell "no data" apart from "broken". */
export async function enrichPersonByEmail(email: string): Promise<ProspeoProfile | null> {
  return enrichPerson({ email });
}

/** Enrich a person by first name + last name + company website — the New Lead form's alternative
 *  to email-keyed lookup (Vendor 1 of its two enrich buttons, alongside Lusha). Confirmed against
 *  Prospeo's own published /enrich-person docs: `first_name` + `last_name` + one of
 *  `company_name`/`company_website`/`company_linkedin_url` is a documented valid identifier
 *  combination, not a guess — same NO_MATCH/error contract as enrichPersonByEmail() above. */
export async function enrichPersonByNameAndCompany(firstName: string, lastName: string, companyWebsite: string): Promise<ProspeoProfile | null> {
  return enrichPerson({ first_name: firstName, last_name: lastName, company_website: companyWebsite });
}

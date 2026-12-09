import { getIntegrationCredential } from "@/lib/integrations/credentials";

/* Thin People Data Labs (PDL) API client — company enrichment keyed by domain or name.
   Auth: header `X-Api-Key: <api key>`, per PDL's published Company Enrichment API
   (https://docs.peopledatalabs.com/docs/company-enrichment-api). GET /v5/company/enrich with a
   `website` or `name` query param.

   Env var is `PDL_KEY` (matches what's actually set in this deployment).

   Response shape below is typed directly off a real sample response supplied for this
   integration (People Data Labs, dataset_version 35.0) — not guessed from docs alone, same
   convention as lib/prospeo/client.ts. PDL's payload carries dozens of workforce-analytics
   fields (job postings, employee headcount time series, funding rounds, tenure/turnover,
   next/previous employers, technologies used, etc.) that have no home in this app's schema —
   only the subset below is typed/consumed; the rest is ignored. The sample had no top-level
   `data`/`status` wrapper (fields sat directly at the root), so that's what's read here — if a
   live call turns out wrapped, `body.data ?? body` below already tolerates either shape. */

const BASE_URL = "https://api.peopledatalabs.com/v5";

/** True when a PDL API key is configured. Callers should degrade gracefully when false. */
export async function pdlConfigured(): Promise<boolean> {
  return Boolean(await getIntegrationCredential("PDL_KEY"));
}

export class PDLError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = "PDLError";
  }
}

type RawLocation = {
  name?: string | null;
  locality?: string | null;
  region?: string | null;
  country?: string | null;
  street_address?: string | null;
  address_line_2?: string | null;
  postal_code?: string | null;
};

type RawCompany = {
  name?: string | null;
  display_name?: string | null;
  website?: string | null;
  size?: string | null; // e.g. "51-200" — already a bucketed range string
  founded?: number | null;
  industry?: string | null;
  industry_v2?: string | null;
  location?: RawLocation | null;
  linkedin_url?: string | null;
  twitter_url?: string | null;
  summary?: string | null;
  type?: string | null; // "private" | "public"
  total_funding_raised?: number | null;
  latest_funding_stage?: string | null;
  inferred_revenue?: string | null; // e.g. "$50M-$100M" — a bucketed range, not a single figure
};

/** Normalized shape this app maps onto account fields — see lib/pdl/mapAccount.ts. */
export type PDLCompanyProfile = {
  name: string | null;
  domain: string | null;
  sector: string | null; // industry_v2, fallback industry
  hq: string | null; // primary location's human-readable name
  employees: string | null; // PDL's own size bucket, e.g. "51-200"
  aboutUs: string | null;
  foundedYear: string | null;
  isPublic: boolean | null;
  linkedinCompanyPage: string | null;
  twitterHandle: string | null;
  totalMoneyRaised: string | null; // formatted, e.g. "$55.5M raised (Series B)"
  city: string | null;
  state: string | null;
  country: string | null;
  address: string | null;
  address2: string | null;
  zipPostalCode: string | null;
  /** Parsed midpoint of PDL's revenue range, e.g. "$50M-$100M" -> 75000000. USD, matching the
   *  annual_revenue field's own currency (see lib/pdl/mapAccount.ts's header comment). */
  annualRevenue: number | null;
  /** PDL's own raw range string, kept alongside the parsed number so a rep can sanity-check the
   *  midpoint estimate in the enrich preview before saving. */
  inferredRevenueRaw: string | null;
};

const REVENUE_SUFFIX_MULTIPLIER: Record<string, number> = { K: 1_000, M: 1_000_000, B: 1_000_000_000 };

/** Parses PDL's bucketed revenue range strings ("$50M-$100M", "$1B+", "$500K") into a single USD
 *  number: the midpoint of a two-sided range, or the bare figure of an open-ended one. Returns
 *  `null` on anything unparseable (a future PDL bucket format this hasn't seen) rather than
 *  throwing, so a shape drift degrades to "field left unfilled" instead of breaking enrichment. */
export function parseRevenueRange(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[$,]/g, "").trim();

  function parseOne(token: string): number | null {
    const m = token.trim().match(/^(\d+(?:\.\d+)?)\s*([KMB])?$/i);
    if (!m) return null;
    const n = Number(m[1]);
    if (!Number.isFinite(n)) return null;
    const mult = m[2] ? REVENUE_SUFFIX_MULTIPLIER[m[2].toUpperCase()] : 1;
    return n * mult;
  }

  if (cleaned.includes("-")) {
    const [lo, hi] = cleaned.split("-", 2);
    const loN = parseOne(lo);
    const hiN = parseOne(hi);
    if (loN == null || hiN == null) return null;
    return Math.round((loN + hiN) / 2);
  }

  const single = parseOne(cleaned.replace(/\+$/, ""));
  return single == null ? null : Math.round(single);
}

function fmtFunding(raised: number | null | undefined, stage: string | null | undefined): string | null {
  if (raised == null) return null;
  const millions = raised / 1_000_000;
  const amount = millions >= 1 ? `$${millions.toFixed(1)}M` : `$${Math.round(raised).toLocaleString()}`;
  const stageLabel = stage ? ` (${stage.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())})` : "";
  return `${amount} raised${stageLabel}`;
}

function normalize(raw: RawCompany): PDLCompanyProfile {
  const loc = raw.location ?? null;
  return {
    name: raw.display_name ?? raw.name ?? null,
    domain: raw.website ?? null,
    sector: raw.industry_v2 ?? raw.industry ?? null,
    hq: loc?.name ?? null,
    employees: raw.size ?? null,
    aboutUs: raw.summary ?? null,
    foundedYear: raw.founded != null ? String(raw.founded) : null,
    isPublic: raw.type ? raw.type === "public" : null,
    linkedinCompanyPage: raw.linkedin_url ?? null,
    twitterHandle: raw.twitter_url ?? null,
    totalMoneyRaised: fmtFunding(raw.total_funding_raised, raw.latest_funding_stage),
    city: loc?.locality ?? null,
    state: loc?.region ?? null,
    country: loc?.country ?? null,
    address: loc?.street_address ?? null,
    address2: loc?.address_line_2 ?? null,
    zipPostalCode: loc?.postal_code ?? null,
    annualRevenue: parseRevenueRange(raw.inferred_revenue),
    inferredRevenueRaw: raw.inferred_revenue ?? null,
  };
}

/** Enrich a company by domain (preferred) or name. Returns `null` on a clean "no match" (PDL
 *  returns HTTP 404 for this endpoint) — throws PDLError for everything else (bad key, no
 *  credits, rate limit) so the caller can tell "no data" apart from "broken". */
export async function enrichCompany(params: { domain?: string; name?: string }): Promise<PDLCompanyProfile | null> {
  const key = await getIntegrationCredential("PDL_KEY");
  if (!key) throw new PDLError("PDL is not configured", 0);
  if (!params.domain && !params.name) throw new PDLError("enrichCompany needs a domain or name", 0);

  const qs = new URLSearchParams();
  if (params.domain) qs.set("website", params.domain);
  else if (params.name) qs.set("name", params.name);

  const res = await fetch(`${BASE_URL}/company/enrich?${qs.toString()}`, {
    method: "GET",
    headers: { "X-Api-Key": key },
  });

  if (res.status === 404) return null;

  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !body) {
    throw new PDLError(`PDL ${res.status}`, res.status);
  }

  const raw = (body.data ?? body) as RawCompany;
  return normalize(raw);
}

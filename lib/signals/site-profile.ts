/* Website signals — ported from Harvey's PROFILE collector (github.com/ethanplusai/harvey,
   harvey/collectors/profile.py @ e114e95), retuned for a B2B startup ICP. Free: a handful of plain
   HTTP GETs per lead (homepage, robots.txt, sitemap.xml, maybe a careers page), then regex over
   HTML already in hand. No browser, no model call.

   Harvey's other stages are deliberately NOT ported — this stack already covers them: discovery
   (Prospeo/Clay/Gojiberry/CSV), email finding + verification (Prospeo), sending and reply handling
   (Lemlist). Its local-business signals (incumbent agency, online booking, schema markup) don't
   apply to a startup ICP and were dropped.

   Each signal is stored as a lead custom field (key = SITE_SIGNALS[].key), so Saved Views' condition
   builder doubles as Harvey's cohort builder ("hiring AND running LinkedIn ads AND NOT blocks AI
   crawlers") with no new table. Harvey's "nothing is collected until you confirm it" rule maps to
   the field defs: app/o/enrichment/actions.ts only writes keys whose def exists, so an admin
   turns a signal off by deleting its field in Admin → Fields. */

export type SiteSignalDef = { key: string; label: string; fieldType: "checkbox" | "number" | "text" | "date" };

export const SITE_SIGNALS: SiteSignalDef[] = [
  { key: "sig_google_ads", label: "Signal: Running Google Ads", fieldType: "checkbox" },
  { key: "sig_meta_ads", label: "Signal: Running Meta Ads", fieldType: "checkbox" },
  { key: "sig_linkedin_ads", label: "Signal: Running LinkedIn Ads", fieldType: "checkbox" },
  { key: "sig_tech_stack", label: "Signal: Tech stack", fieldType: "text" },
  { key: "sig_hiring", label: "Signal: Hiring", fieldType: "text" },
  { key: "sig_has_pricing", label: "Signal: Public pricing page", fieldType: "checkbox" },
  { key: "sig_blocks_ai_crawlers", label: "Signal: Blocks AI crawlers", fieldType: "checkbox" },
  { key: "sig_page_count", label: "Signal: Site page count", fieldType: "number" },
  { key: "sig_content_age_days", label: "Signal: Days since content update", fieldType: "number" },
  // Set on every attempt, reachable or not — an unreachable site still counts as checked, or the
  // same handful gets retried every run instead of rotating through the backlog (Harvey's rule).
  { key: "sig_profiled_at", label: "Signal: Website profiled on", fieldType: "date" },
  { key: "sig_site_unreachable", label: "Signal: Website unreachable", fieldType: "checkbox" },
];

const TECH_FINGERPRINTS: Record<string, RegExp[]> = {
  HubSpot: [/js\.hs-scripts\.com/i, /js\.hsforms\.net/i],
  Marketo: [/munchkin\.marketo\.net/i],
  Salesforce: [/pardot\.com/i, /force\.com/i],
  Intercom: [/widget\.intercom\.io/i],
  Drift: [/js\.driftt\.com/i],
  Segment: [/cdn\.segment\.com/i],
  Mixpanel: [/cdn\.mxpnl\.com/i, /mixpanel/i],
  Amplitude: [/cdn\.amplitude\.com/i],
  PostHog: [/posthog/i],
  Stripe: [/js\.stripe\.com/i],
  Webflow: [/assets\.website-files\.com/i, /data-wf-domain/i],
  WordPress: [/wp-content\//i],
  "Next.js": [/\/_next\/static\//i],
  Framer: [/framerusercontent\.com/i],
  Calendly: [/assets\.calendly\.com/i],
  "Google Tag Manager": [/googletagmanager\.com\/gtm\.js/i],
};

const GOOGLE_ADS = [/googleadservices\.com/i, /gtag\/js\?id=AW-/i, /google_conversion/i];
const META_PIXEL = [/connect\.facebook\.net\/[^"']*fbevents\.js/i, /fbq\s*\(\s*['"]init/i];
const LINKEDIN_INSIGHT = [/snap\.licdn\.com/i, /_linkedin_partner_id/i];
const AI_CRAWLERS = ["gptbot", "google-extended", "ccbot", "anthropic-ai", "claudebot", "perplexitybot", "bytespider"];
const ATS = { Greenhouse: /greenhouse\.io/i, Lever: /jobs\.lever\.co/i, Ashby: /ashbyhq\.com/i, Workable: /workable\.com/i };
const ROLE_WORDS = /\b(engineer|developer|sales|account executive|sdr|bdr|marketing|product|designer|data|devops|success|growth|head of|director|manager)\b/i;
export const CAREERS_PATHS = ["/careers", "/jobs", "/company/careers"];

const any = (s: string, res: RegExp[]) => res.some((r) => r.test(s));

/** Remove script/style/comments before any text regex — otherwise minified JS reads as prose. */
function stripCode(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
}

export type SitePages = { home: string; robots: string; sitemap: string; careers: string };

/** Pure: pages already fetched → signal values keyed by SITE_SIGNALS key. A key is omitted (not
 *  false) when its source page wasn't available, so "unknown" never reads as "no". */
export function signalsFromPages(p: SitePages, today: Date): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const home = p.home;
  out.sig_google_ads = any(home, GOOGLE_ADS);
  out.sig_meta_ads = any(home, META_PIXEL);
  out.sig_linkedin_ads = any(home, LINKEDIN_INSIGHT);
  const tech = Object.keys(TECH_FINGERPRINTS).filter((name) => any(home, TECH_FINGERPRINTS[name])).sort();
  if (tech.length) out.sig_tech_stack = tech.join(", ");
  out.sig_has_pricing = /href=["'][^"']*\/pricing\b/i.test(home);

  if (p.robots) {
    const robots = p.robots.toLowerCase();
    out.sig_blocks_ai_crawlers = AI_CRAWLERS.some((bot) =>
      new RegExp(`user-agent:\\s*${bot.replace(/[-]/g, "\\-")}[\\s\\S]{0,200}?disallow:\\s*/`).test(robots)
    );
  }

  if (p.sitemap) {
    const locs = p.sitemap.match(/<loc>/gi);
    if (locs) out.sig_page_count = locs.length;
    const dates = [...p.sitemap.matchAll(/<lastmod>\s*(\d{4}-\d{2}-\d{2})/gi)].map((m) => m[1]).sort();
    if (dates.length) {
      const newest = Date.parse(dates[dates.length - 1] + "T00:00:00Z");
      if (!Number.isNaN(newest)) out.sig_content_age_days = Math.max(0, Math.floor((today.getTime() - newest) / 86_400_000));
    }
  }

  // Hiring: an ATS link anywhere wins (it names the board); otherwise up to 3 role-shaped headings
  // or links from the careers page.
  const ats = Object.entries(ATS).find(([, re]) => re.test(home) || re.test(p.careers))?.[0];
  const roles: string[] = [];
  if (p.careers) {
    for (const m of stripCode(p.careers).matchAll(/<(h[2-5]|a|li)[^>]*>\s*([^<]{6,70})\s*<\/\1>/gi)) {
      const t = m[2].replace(/\s+/g, " ").trim();
      if (ROLE_WORDS.test(t) && !roles.some((r) => r.toLowerCase() === t.toLowerCase())) roles.push(t);
      if (roles.length >= 3) break;
    }
  }
  if (ats || roles.length) out.sig_hiring = [ats && `via ${ats}`, ...roles].filter(Boolean).join(" · ");
  return out;
}

const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "yahoo.com", "icloud.com", "proton.me", "protonmail.com", "live.com", "aol.com"]);

/** The lead's company domain: its website field, else its email's domain (free-mail excluded). */
export function leadDomain(website: unknown, email: string | null): string | null {
  const raw = typeof website === "string" && website.trim() ? website.trim() : email?.split("@")[1] ?? "";
  if (!raw) return null;
  let host: string;
  try {
    host = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase();
  } catch {
    return null;
  }
  host = host.replace(/^www\./, "");
  return isPublicHost(host) && !FREE_MAIL.has(host) ? host : null;
}

/** Website values arrive from CSV imports and webhooks (untrusted), and this fetches them from our
 *  server — refuse IP literals and internal-looking names so a lead can't point us at internal
 *  infrastructure. ponytail: hostname check only, no DNS-resolution check; add one if this ever
 *  runs somewhere with reachable private hosts. */
export function isPublicHost(host: string): boolean {
  if (!host.includes(".") || host.endsWith(".local") || host.endsWith(".internal") || host === "localhost") return false;
  if (/^[\d.]+$/.test(host) || host.includes(":") || host.startsWith("[")) return false;
  return true;
}

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

async function get(url: string): Promise<string> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,*/*;q=0.8" }, redirect: "follow", signal: AbortSignal.timeout(8000) });
    if (!res.ok || !isPublicHost(new URL(res.url).hostname)) return "";
    if (!/html|xml|text/i.test(res.headers.get("content-type") ?? "")) return "";
    return (await res.text()).slice(0, 2_000_000);
  } catch {
    return "";
  }
}

/** Fetch a domain's pages and derive its signals. null = site unreachable on every variant. */
export async function profileSite(domain: string, today = new Date()): Promise<Record<string, unknown> | null> {
  // https/www variants first; plain http last — plenty of live sites only answer on one of them.
  let site = "";
  let home = "";
  for (const base of [`https://${domain}`, `https://www.${domain}`, `http://${domain}`]) {
    home = await get(base);
    if (home) {
      site = base;
      break;
    }
  }
  if (!home) return null;
  const [robots, sitemap, careers] = await Promise.all([
    get(`${site}/robots.txt`),
    get(`${site}/sitemap.xml`),
    (async () => {
      for (const path of CAREERS_PATHS) {
        const html = await get(`${site}${path}`);
        if (html.length > 500) return html;
      }
      return "";
    })(),
  ]);
  return signalsFromPages({ home, robots, sitemap, careers }, today);
}

import assert from "node:assert/strict";
import { signalsFromPages, leadDomain, isPublicHost } from "../lib/signals/site-profile";

const home = `<html><script src="https://snap.licdn.com/li.lms-analytics/insight.min.js"></script>
<script src="https://js.hs-scripts.com/1.js"></script><script src="/_next/static/x.js"></script>
<a href="/pricing">Pricing</a><a href="https://boards.greenhouse.io/acme">Jobs</a></html>`;
const robots = "User-agent: GPTBot\nDisallow: /\n";
const sitemap = "<url><loc>a</loc><lastmod>2026-10-01</lastmod></url><url><loc>b</loc><lastmod>2026-09-01</lastmod></url>";
const careers = "<h3>Senior Backend Engineer</h3><h3>Account Executive, EMEA</h3><h3>Our values</h3>";

const s = signalsFromPages({ home, robots, sitemap, careers }, new Date("2026-10-19T12:00:00Z"));
assert.equal(s.sig_linkedin_ads, true);
assert.equal(s.sig_google_ads, false);
assert.equal(s.sig_tech_stack, "HubSpot, Next.js");
assert.equal(s.sig_has_pricing, true);
assert.equal(s.sig_blocks_ai_crawlers, true);
assert.equal(s.sig_page_count, 2);
assert.equal(s.sig_content_age_days, 18);
assert.equal(s.sig_hiring, "via Greenhouse · Senior Backend Engineer · Account Executive, EMEA");

// Missing pages → keys omitted, never a false "no".
const bare = signalsFromPages({ home: "<html></html>", robots: "", sitemap: "", careers: "" }, new Date());
assert.equal("sig_blocks_ai_crawlers" in bare, false);
assert.equal("sig_hiring" in bare, false);

assert.equal(leadDomain("https://www.Acme.io/about", null), "acme.io");
assert.equal(leadDomain("", "jo@acme.io"), "acme.io");
assert.equal(leadDomain("", "jo@gmail.com"), null);
assert.equal(leadDomain("http://169.254.169.254/latest", null), null);
assert.equal(isPublicHost("localhost"), false);
assert.equal(isPublicHost("db.internal"), false);
console.log("site-signals-smoke: ok");

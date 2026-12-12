/* ─────────────────────────────────────────────────────────────
   Nyra — demo data + helpers.
   Ported from docs/prototypes/nyra.html. All data is
   hardcoded for the V1 Outreach iteration; a DB layer replaces this later.
   ───────────────────────────────────────────────────────────── */

export type Company = {
  id: string;
  name: string;
  sector: string;
  hq: string;
  employees: string;
  status: string;
  score: number;
};
export type Contact = {
  id: string;
  name: string;
  role: string;
  company: string;
  email: string;
  last: string;
};
export type Opportunity = {
  id: string;
  name: string;
  company: string;
  stage: string;
  value: number;
  estimated?: boolean;
  contacts: string[];
  primary: string;
  doc: string | null;
  docNo: string | null;
  opened: string;
  fromOutreach?: boolean;
};
export type Interaction = {
  id: string;
  type: "call" | "meeting" | "email" | "note";
  contact: string;
  opp: string | null;
  title: string;
  date: string;
  text: string;
  synced?: string;
  dir?: "in" | "out";
};
export type Task = {
  id: string;
  title: string;
  contact: string | null;
  opp?: string | null;
  seq?: string | null;
  due: string;
  bucket: "today" | "over" | "up";
  done: boolean;
  auto?: boolean;
};
export type Sequence = {
  id: string;
  name: string;
  sector: string;
  enrolled: number;
  replyRate: number;
  meetings: number;
  active: boolean;
  steps: { day: number; ch: "email" | "linkedin" | "call"; label: string }[];
};
export type Lead = {
  contact?: string;
  name?: string;
  role?: string;
  companyName?: string;
  seq: string;
  step: number;
  status: string;
  leadStatus: string; // true pipeline status (LEAD_STATUSES) — distinct from `status` (outreach progress)
  enrich: string;
  last: string;
};
export type Reply = {
  contact: string;
  seq: string;
  kind: "meeting" | "positive" | "neutral" | "negative";
  when: string;
  text: string;
};

export const companies: Company[] = [
  { id: "c1", name: "Halton & Merrow LLP", sector: "Legal", hq: "London", employees: "240", status: "Customer", score: 9 },
  { id: "c2", name: "Aldergate Capital", sector: "Finance", hq: "London", employees: "85", status: "Active", score: 8 },
  { id: "c3", name: "Brackenfield Construction", sector: "Construction", hq: "Manchester", employees: "520", status: "Active", score: 7 },
  { id: "c4", name: "Verity Professional Services", sector: "Professional Services", hq: "Bristol", employees: "160", status: "Customer", score: 8 },
  { id: "c5", name: "Northwind Health Group", sector: "Healthcare", hq: "Leeds", employees: "1,100", status: "Lead", score: 6 },
  { id: "c6", name: "Larkmere Components", sector: "Manufacturing", hq: "Sheffield", employees: "310", status: "Active", score: 8 },
  { id: "c7", name: "Fenwick Quay Logistics", sector: "Logistics", hq: "Liverpool", employees: "74", status: "Lead", score: 7 },
  { id: "c8", name: "Morrowvale Housing", sector: "Housing", hq: "Birmingham", employees: "680", status: "Customer", score: 9 },
  { id: "c9", name: "Tallowbrook Retail", sector: "Retail", hq: "Cardiff", employees: "125", status: "Churned", score: 4 },
];

export const contacts: Contact[] = [
  { id: "p1", name: "Eleanor Vance", role: "Chief Operating Officer", company: "c1", email: "eleanor.vance@haltonmerrow.co.uk", last: "2 days ago" },
  { id: "p2", name: "Rachel Adeyemi", role: "Director, Knowledge", company: "c1", email: "r.adeyemi@haltonmerrow.co.uk", last: "1 week ago" },
  { id: "p3", name: "Priya Nair", role: "Chief Information Officer", company: "c2", email: "priya.nair@aldergate.com", last: "Yesterday" },
  { id: "p4", name: "Tomas Weber", role: "Chief Financial Officer", company: "c2", email: "t.weber@aldergate.com", last: "4 days ago" },
  { id: "p5", name: "James Okafor", role: "Head of Operations", company: "c3", email: "james.okafor@brackenfield.co.uk", last: "3 days ago" },
  { id: "p6", name: "Sophie Laurent", role: "Head of Transformation", company: "c4", email: "sophie.laurent@verity.co.uk", last: "2 weeks ago" },
  { id: "p7", name: "Marcus Bell", role: "Chief Executive", company: "c5", email: "marcus.bell@northwindhealth.nhs.uk", last: "5 days ago" },
  { id: "p8", name: "Nadia Farrow", role: "Operations Director", company: "c6", email: "nadia.farrow@larkmere.example", last: "3 days ago" },
  { id: "p9", name: "Daniel Mirek", role: "IT Manager", company: "c6", email: "daniel.mirek@larkmere.example", last: "1 week ago" },
  { id: "p10", name: "Leila Rowen", role: "Managing Director", company: "c7", email: "leila.rowen@fenwickquay.example", last: "6 days ago" },
  { id: "p11", name: "Owen Ellery", role: "Head of Customer Services", company: "c8", email: "owen.ellery@morrowvale.example", last: "2 weeks ago" },
  { id: "p12", name: "Mira Kersey", role: "Finance Director", company: "c9", email: "mira.kersey@tallowbrook.example", last: "3 months ago" },
];

// M159 — mirrors lib/db/opportunity-stages.ts's ROLE_DEFAULTS; the demo-mode (no DATABASE_URL)
// fallback for listStages(), kept as a plain array like every other demo fixture in this file.
export const STAGES = ["Demo Done", "Qualified", "Technical Validation", "Proposal", "Negotiation", "Pending Payment", "Closed Won", "Closed Lost"];
export const stageColor: Record<string, string> = {
  "Demo Done": "#E24AF2", Qualified: "#1A8AF6", "Technical Validation": "#EC4899", Proposal: "#8B78F5", Negotiation: "#F28B68", "Pending Payment": "#E6B800", "Closed Won": "#3DD680", "Closed Lost": "#EF4444",
};
export const STAGE_SYSTEM_ROLES: Record<string, string> = {
  "Demo Done": "demo_done", Qualified: "qualified", "Technical Validation": "technical_validation", Proposal: "proposal", Negotiation: "negotiation", "Pending Payment": "pending_payment", "Closed Won": "closed_won", "Closed Lost": "closed_lost",
};
export const STAGE_PROBABILITY: Record<string, number> = {
  "Demo Done": 10, Qualified: 30, "Technical Validation": 45, Proposal: 60, Negotiation: 75, "Pending Payment": 90, "Closed Won": 100, "Closed Lost": 0,
};

/** Account lifecycle status — the fixed 4-value set every Account's `lifecycleStatus` column
 *  holds. M135: consolidated here from three independent local copies (app/d/accounts/[id]/
 *  page.tsx, app/d/accounts/page.tsx, components/deals/EnrichAccount.tsx) that had drifted into
 *  being the same array maintained three times — also now the source of truth for the "reaches a
 *  status" options a Workflow rule scoped to Account can trigger on (lib/db/workflow-rules.ts). */
export const ACCOUNT_LIFECYCLE_STATUSES = ["Lead", "Active", "Customer", "Churned"] as const;

/** Lead pipeline status — distinct from the opportunity `STAGES` above and from a lead's
 *  `outreachStatus` (lemlist progress, a separate vocabulary shown elsewhere). Demo Outcome
 *  drives Pending Qualification/Disqualified/conversion — see lib/leads/demo-outcome.ts. */
export const LEAD_STATUSES = ["Open", "Working", "Demo Booked", "Pending Qualification", "Disqualified"];
export const leadStatusColor: Record<string, string> = {
  Open: "#969696", Working: "#1A8AF6", "Demo Booked": "#3DD680",
  "Pending Qualification": "#8B78F5", Disqualified: "#EF4444",
};

export const opps: Opportunity[] = [
  { id: "o1", name: "Cognitive OS rollout", company: "c1", stage: "Negotiation", value: 48000, contacts: ["p1", "p2"], primary: "p1", doc: "Invoice", docNo: "INV-0012", opened: "12 Jun" },
  { id: "o2", name: "Analytics pilot — investment team", company: "c2", stage: "Proposal", value: 26000, contacts: ["p3", "p4"], primary: "p3", doc: "Quote", docNo: "QUO-0031", opened: "28 Jun" },
  { id: "o3", name: "Operations intelligence pilot", company: "c3", stage: "Qualified", value: 18500, contacts: ["p5"], primary: "p5", doc: "Quote", docNo: "QUO-0034", opened: "2 Jul" },
  { id: "o4", name: "Knowledge synthesis programme", company: "c4", stage: "Closed Won", value: 34000, contacts: ["p6"], primary: "p6", doc: "Receipt", docNo: "REC-0009", opened: "8 May" },
  { id: "o5", name: "Legacy DMS replacement", company: "c1", stage: "Closed Lost", value: 22000, contacts: ["p1"], primary: "p1", doc: "Quote", docNo: "QUO-0021", opened: "3 Apr" },
  { id: "o6", name: "Nyra evaluation", company: "c5", stage: "Demo Done", value: 15000, estimated: true, contacts: ["p7"], primary: "p7", doc: null, docNo: null, opened: "16 Jul", fromOutreach: true },
  { id: "o7", name: "Production reporting pilot", company: "c6", stage: "Technical Validation", value: 32000, contacts: ["p8", "p9"], primary: "p8", doc: null, docNo: null, opened: "4 Jul" },
  { id: "o8", name: "Dispatch workflow assessment", company: "c7", stage: "Demo Done", value: 12000, estimated: true, contacts: ["p10"], primary: "p10", doc: null, docNo: null, opened: "10 Jul" },
  { id: "o9", name: "Resident enquiries rollout", company: "c8", stage: "Closed Won", value: 42000, contacts: ["p11"], primary: "p11", doc: "Receipt", docNo: "REC-0011", opened: "22 Apr" },
  { id: "o10", name: "Store operations pilot", company: "c9", stage: "Closed Lost", value: 16500, contacts: ["p12"], primary: "p12", doc: "Quote", docNo: "QUO-0028", opened: "19 Mar" },
];

export const interactions: Interaction[] = [
  { id: "i1", type: "meeting", contact: "p1", opp: "o1", title: "Commercial review call", date: "14 Jul", text: "Walked Eleanor and procurement through the revised terms. She is comfortable with the annual figure; legal to confirm the data-processing addendum this week." },
  { id: "i2", type: "email", contact: "p1", opp: "o1", title: "Re: Revised proposal & DPA", date: "13 Jul", synced: "gmail", dir: "in", text: '"Thanks — the numbers work. Sending the signed order once our DPA questions are cleared. Can we get the addendum by Friday?"' },
  { id: "i3", type: "email", contact: "p3", opp: "o2", title: "Analytics pilot scope", date: "15 Jul", synced: "Outreach", dir: "out", text: "Sent the 6-week pilot scope covering the investment research workflow, with success metrics agreed on the call." },
  { id: "i4", type: "call", contact: "p5", opp: "o3", title: "Discovery — operations pain points", date: "13 Jul", synced: "Outreach", text: "James described three teams drowning in tender documentation. Strong fit for concept-level synthesis. Agreed a scoped pilot; opportunity created off the back of this call." },
  { id: "i5", type: "note", contact: "p3", opp: "o2", title: "Champion identified", date: "14 Jul", text: "Priya is our champion; Tomas (CFO) holds the budget and will want an ROI view before proposal sign-off." },
  { id: "i6", type: "email", contact: "p7", opp: null, title: "Re: Introduction from HIMSS", date: "11 Jul", synced: "Outreach", dir: "in", text: '"Happy to find 30 minutes next fortnight. We are early in exploring this — no active project yet, but curious." Logged against the contact; no opportunity opened yet.' },
  { id: "i7", type: "meeting", contact: "p6", opp: "o4", title: "Kick-off & handover", date: "1 Jul", text: "Programme signed. Ran kick-off with Sophie and her transformation leads; receipt issued and onboarding scheduled." },
  { id: "i8", type: "meeting", contact: "p8", opp: "o7", title: "Pilot requirements review", date: "12 Jul", text: "Nadia wants to reduce time spent consolidating production reports across two sites. Daniel will review the data export and security requirements before a pilot is approved." },
  { id: "i9", type: "call", contact: "p10", opp: "o8", title: "Initial discovery", date: "9 Jul", text: "Leila described a small dispatch team managing exceptions in shared spreadsheets. She is comparing options and plans to revisit the budget next quarter." },
  { id: "i10", type: "meeting", contact: "p11", opp: "o9", title: "First-month review", date: "3 Jul", text: "Owen reported a smoother handoff for resident enquiries. The team asked for a follow-up on reporting before expanding to another office." },
  { id: "i11", type: "note", contact: "p12", opp: "o10", title: "Pilot closed", date: "20 Apr", text: "Mira confirmed the team paused the project after a budget review. No further evaluation is scheduled." },
];

/* Deal-mode tasks (kept for the shared contact record). */
export const tasks: Task[] = [
  { id: "t1", title: "Send DPA addendum to Eleanor Vance", contact: "p1", opp: "o1", due: "Today", bucket: "today", done: false },
  { id: "t2", title: "Follow up on Analytics pilot scope", contact: "p3", opp: "o2", due: "Today", bucket: "today", done: false },
  { id: "t3", title: "Prepare ROI one-pager for Tomas Weber", contact: "p4", opp: "o2", due: "Yesterday", bucket: "over", done: false },
  { id: "t4", title: "Draft pilot statement of work — Brackenfield", contact: "p5", opp: "o3", due: "2 days ago", bucket: "over", done: false },
  { id: "t5", title: "Book discovery call with Marcus Bell", contact: "p7", opp: null, due: "Thu 18 Jul", bucket: "up", done: false },
  { id: "t6", title: "Share onboarding plan with Sophie Laurent", contact: "p6", opp: "o4", due: "Fri 19 Jul", bucket: "up", done: true },
];

/* ---- outreach ---- */
export const sequences: Sequence[] = [
  { id: "s1", name: "UK Legal — COO / Ops", sector: "Legal", enrolled: 14, replyRate: 9.2, meetings: 2, active: true, steps: [
    { day: 1, ch: "email", label: "Intro — the DMS drag" }, { day: 3, ch: "linkedin", label: "Connection request" }, { day: 5, ch: "email", label: "Value — concept synthesis" }, { day: 8, ch: "call", label: "Discovery attempt" }, { day: 12, ch: "email", label: "Break-up" }] },
  { id: "s2", name: "Finance — CIO & CFO", sector: "Finance", enrolled: 11, replyRate: 7.8, meetings: 1, active: true, steps: [
    { day: 1, ch: "email", label: "Intro — research overload" }, { day: 2, ch: "linkedin", label: "Connection request" }, { day: 4, ch: "email", label: "ROI angle" }, { day: 7, ch: "call", label: "Discovery attempt" }, { day: 11, ch: "email", label: "Break-up" }] },
  { id: "s3", name: "Construction — Ops leaders", sector: "Construction", enrolled: 12, replyRate: 6.1, meetings: 1, active: false, steps: [
    { day: 1, ch: "email", label: "Intro — tender load" }, { day: 3, ch: "linkedin", label: "Connection request" }, { day: 6, ch: "email", label: "Case angle" }, { day: 9, ch: "call", label: "Discovery attempt" }] },
];

export const leads: Lead[] = [
  { contact: "p1", seq: "s1", step: 4, status: "Meeting booked", leadStatus: "Demo Booked", enrich: "Enriched", last: "2 days ago" },
  { contact: "p3", seq: "s2", step: 3, status: "Replied", leadStatus: "Working", enrich: "Enriched", last: "Yesterday" },
  { contact: "p7", seq: "s2", step: 5, status: "Replied", leadStatus: "Demo Booked", enrich: "Enriched", last: "5 days ago" },
  { contact: "p5", seq: "s3", step: 2, status: "In sequence", leadStatus: "Pending Qualification", enrich: "Enriched", last: "3 days ago" },
  { contact: "p2", seq: "s1", step: 1, status: "In sequence", leadStatus: "Working", enrich: "Enriched", last: "Today" },
  { contact: "p4", seq: "s2", step: 2, status: "In sequence", leadStatus: "Disqualified", enrich: "Enriching", last: "4 days ago" },
  { name: "Oliver Grant", role: "Operations Director", companyName: "Pennine Legal", seq: "s1", step: 0, status: "Not started", leadStatus: "Open", enrich: "Not enriched", last: "—" },
  { name: "Amara Singh", role: "Chief Information Officer", companyName: "Roundhouse Finance", seq: "s2", step: 0, status: "Not started", leadStatus: "Disqualified", enrich: "Failed", last: "—" },
];

export const otasks: Task[] = [
  { id: "ot1", title: "Call Priya Nair — she replied, book the demo", contact: "p3", seq: "s2", due: "Today", bucket: "today", done: false, auto: true },
  { id: "ot2", title: "Call James Okafor — step 4 discovery", contact: "p5", seq: "s3", due: "Today", bucket: "today", done: false, auto: true },
  { id: "ot3", title: "Enrich 6 new Pennine Legal leads via Prospeo", contact: null, due: "Today", bucket: "today", done: false },
  { id: "ot4", title: "Review break-up replies — Finance campaign", contact: "p4", seq: "s2", due: "Yesterday", bucket: "over", done: false },
  { id: "ot5", title: "Enroll enriched Construction leads in a sequence", contact: null, seq: "s3", due: "Thu 18 Jul", bucket: "up", done: false },
];

export const replies: Reply[] = [
  { contact: "p1", seq: "s1", kind: "meeting", when: "2 days ago", text: "Demo booked for Thursday 15:30 — calendar invite accepted." },
  { contact: "p3", seq: "s2", kind: "positive", when: "Yesterday", text: '"Happy to find 30 minutes next week — send me some times."' },
  { contact: "p7", seq: "s2", kind: "positive", when: "5 days ago", text: '"We are early but curious. Let\'s talk after the fortnight."' },
  { contact: "p4", seq: "s2", kind: "neutral", when: "4 days ago", text: '"Not right now — revisit next quarter please."' },
];

/* Enrichment vendors — Prospeo live to start; a second vendor to be named. */
export type EnrichVendor = {
  name: string;
  tag: string;
  status: string;
  tint: string;
  badge: string;
  resolves: { icon: string; lab: string }[];
  steps: string[];
};
export const enrichVendors: EnrichVendor[] = [
  { name: "Prospeo", tag: "Email & phone waterfall", status: "Connected", tint: "linear-gradient(135deg,#E24AF2,#F28B68)", badge: "bolt",
    resolves: [{ icon: "mail", lab: "Verified email" }, { icon: "phone", lab: "Direct / mobile" }, { icon: "linkedin", lab: "LinkedIn" }],
    steps: [
      "Look up the person by their work email",
      "Pull verified job title, LinkedIn, company and industry",
      "Bucket company size and save to the lead's custom fields",
    ] },
  { name: "Vendor 2", tag: "Second enrichment source — to be named", status: "Not connected", tint: "linear-gradient(135deg,#1A8AF6,#8B78F5)", badge: "layers",
    resolves: [{ icon: "building", lab: "Firmographics" }, { icon: "target", lab: "ICP signals" }], steps: [] },
];

/* ---- Deals: catalog + contracts (demo) ---- */
export type Product = {
  id: string; sku: string; name: string; line: string; unit: string; freq: string; price: number; active: boolean;
};
export const products: Product[] = [
  { id: "pr1", sku: "PRO-SEAT", name: "Pro — per seat", line: "Pro", unit: "per seat", freq: "annual", price: 1200, active: true },
  { id: "pr2", sku: "KIT-TEAM", name: "Kit — team workspace", line: "Kit", unit: "flat", freq: "annual", price: 9000, active: true },
  { id: "pr3", sku: "KIT-API", name: "Kit — API access", line: "Kit", unit: "flat", freq: "monthly", price: 750, active: true },
  { id: "pr4", sku: "INSIGHTS-TIER", name: "Insights — data tier", line: "Insights", unit: "per user", freq: "monthly", price: 40, active: true },
  { id: "pr5", sku: "SVC-ONBOARD", name: "Onboarding & rollout", line: "Services", unit: "flat", freq: "one-off", price: 6000, active: true },
  { id: "pr6", sku: "SVC-TRAINING", name: "Team training day", line: "Services", unit: "per day", freq: "one-off", price: 1800, active: false },
];

/* MSA — signed contract at the Opportunity level; separate from the money chain. */
export type Msa = {
  id: string; docNo: string; opp: string; company: string; status: string;
  effective: string; expiry: string; term: number; value: number; autoRenew: boolean;
};
export const msas: Msa[] = [
  { id: "m1", docNo: "MSA-0007", opp: "o4", company: "c4", status: "Active", effective: "1 Jul 2026", expiry: "30 Jun 2027", term: 12, value: 34000, autoRenew: true },
  { id: "m2", docNo: "MSA-0011", opp: "o1", company: "c1", status: "Sent", effective: "—", expiry: "—", term: 24, value: 96000, autoRenew: false },
];

/* Commercial documents surface — derived from the opps that carry a doc. */
export const documents = opps
  .filter((o) => o.doc && o.docNo)
  .map((o) => ({ opp: o.id, company: o.company, status: o.doc as string, docNo: o.docNo as string, value: o.value, opened: o.opened }));

/* ---- lookups ---- */
export const coById = (id: string) => companies.find((c) => c.id === id)!;
export const pById = (id: string) => contacts.find((c) => c.id === id)!;
export const oById = (id: string) => opps.find((o) => o.id === id)!;
export const seqById = (id: string) => sequences.find((s) => s.id === id)!;
export const leadPerson = (l: Lead) =>
  l.contact ? pById(l.contact) : { name: l.name!, role: l.role!, companyName: l.companyName! };

/* ---- meta / colour maps ---- */
export const senti = { happy: "#3DD680", watch: "#E6B800", concern: "#F28B68" };
export const typeMeta: Record<string, { c: string; icon: string }> = {
  email: { c: "#1A8AF6", icon: "mail" }, call: { c: "#3DD680", icon: "phone" }, meeting: { c: "#8B78F5", icon: "calendar" }, note: { c: "#E6B800", icon: "note" }, sms: { c: "#5FC4F0", icon: "message" },
};
export const chMeta: Record<string, { c: string; icon: string; lab: string }> = {
  email: { c: "#1A8AF6", icon: "mail", lab: "Email" }, linkedin: { c: "#5FC4F0", icon: "linkedin", lab: "LinkedIn" }, call: { c: "#3DD680", icon: "phone", lab: "Call" },
};
export const docMeta: Record<string, { c: string; icon: string }> = {
  Quote: { c: "#F28B68", icon: "file" }, Invoice: { c: "#1A8AF6", icon: "file" }, Receipt: { c: "#3DD680", icon: "receipt" },
};
export const statusMeta: Record<string, string> = { Customer: "#3DD680", Active: "#8B78F5", Lead: "#E6B800", Churned: "#EF4444" };
export const msaMeta: Record<string, string> = { Draft: "#969696", Sent: "#E6B800", Signed: "#1A8AF6", Active: "#3DD680", Expired: "#F28B68", Terminated: "#EF4444" };
export const prodLineMeta: Record<string, string> = {
  Kit: "#1A8AF6",
  Pro: "#E24AF2",
  Insights: "#3DD680",
  Enterprise: "#8B78F5",
  Services: "#F28B68",
};
export const outMeta: Record<string, string> = { "Meeting booked": "#3DD680", Replied: "#8B78F5", "In sequence": "#1A8AF6", "Not started": "#969696", Bounced: "#EF4444" };
export const enrMeta: Record<string, string> = { Enriched: "#3DD680", Enriching: "#E6B800", "Not enriched": "#969696", Failed: "#EF4444" };
export const replyMeta: Record<string, { c: string; lab: string }> = {
  meeting: { c: "#8B78F5", lab: "Meeting booked" }, positive: { c: "#3DD680", lab: "Positive" }, neutral: { c: "#E6B800", lab: "Not now" }, negative: { c: "#EF4444", lab: "Negative" },
};
/* Dialer call-outcome kinds (lib/dialer/ingest.ts's mapDialerOutcome) — colour for the Calls table. */
export const callKindMeta: Record<string, string> = {
  call_positive: "#3DD680", connected: "#1A8AF6", voicemail: "#8B78F5",
  not_interested: "#F28B68", do_not_contact: "#EF4444", no_answer: "#969696", bad_number: "#EF4444", call: "#969696",
};

/* ---- formatting helpers ----
   Currency-aware (replaces the old hardcoded-GBP gbp()/gbpShort()) — every call site now passes
   the currency to format in: the workspace's admin-configured default (lib/db/org-settings.ts's
   getDefaultCurrency) for figures with no currency of their own (KPI tiles, Opportunity values —
   Opportunity has no currency column), or a record's own `currency` column when it has one
   (Products/Quotes/MSAs). These helpers format a number in its provided currency. */
const CURRENCY_SYMBOLS: Record<string, string> = { GBP: "£", USD: "$", EUR: "€", CAD: "CA$", INR: "₹" };
const symbolFor = (currency: string) => CURRENCY_SYMBOLS[currency] ?? currency + " ";
/** For a form field label like "Estimated value (£)" that needs the symbol on its own, not
 *  attached to a number. */
export const currencySymbol = (currency: string) => CURRENCY_SYMBOLS[currency] ?? currency;

export const money = (n: number, currency: string) => symbolFor(currency) + n.toLocaleString("en-US");
/** Compact form for tight spaces (funnel ribbons, stat tiles) — 126,000 -> "126k", 3,000,000 ->
 *  "3M". Falls back to money() under 1,000, where abbreviating would lose real precision. */
export const moneyShort = (n: number, currency: string): string => {
  const s = symbolFor(currency);
  if (n >= 1_000_000) return s + (n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1) + "M";
  if (n >= 1_000) return s + (n / 1_000).toFixed(n % 1_000 === 0 ? 0 : 1) + "k";
  return money(n, currency);
};
export const avc = (i: number) => ["#8B78F5", "#E24AF2", "#1A8AF6", "#F28B68", "#3DD680", "#E6B800"][((i % 6) + 6) % 6];
export const ini = (n: string) => n.split(" ").map((w) => w[0]).slice(0, 2).join("");

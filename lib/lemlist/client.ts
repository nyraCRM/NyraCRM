/* Thin lemlist API client.
   Lemlist owns leads + sequences; this engine is the reply/call surface. This wrapper is the
   single place that talks to https://api.lemlist.com — used to hydrate reply bodies on inbound
   webhooks and (later) to push outbound replies / call activity back.

   Auth: HTTP Basic with the API key as the password and an empty username
   (`Authorization: Basic base64(":" + apiKey)`), per lemlist's API docs. */
import { normalizePhone } from "@/lib/leads/phone";

// LEMLIST_API_BASE exists only to point a local preview at a fake lemlist; production leaves it unset.
const BASE_URL = process.env.LEMLIST_API_BASE || "https://api.lemlist.com/api";

/** True when a lemlist API key is configured. Callers should degrade gracefully when false. */
export function lemlistConfigured(): boolean {
  return Boolean(process.env.LEMLIST_API_KEY);
}

function authHeader(): string {
  const key = process.env.LEMLIST_API_KEY ?? "";
  return "Basic " + Buffer.from(":" + key).toString("base64");
}

export class LemlistError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = "LemlistError";
  }
}

const MAX_ATTEMPTS = 3;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Low-level fetch against the lemlist API. `path` is relative to /api (e.g. "/activities").
 *  lemlist allows 20 requests per 2 s per key; a 429 is retried after its `Retry-After` (capped at
 *  5 s), up to MAX_ATTEMPTS, then surfaces as a LemlistError like any other failure. */
export async function lemlistFetch<T = unknown>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  if (!lemlistConfigured()) throw new LemlistError("LEMLIST_API_KEY is not set", 0);

  let res: Response;
  for (let attempt = 1; ; attempt++) {
    res = await fetch(`${BASE_URL}${path}`, {
      ...init,
      headers: {
        Authorization: authHeader(),
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });
    if (res.status !== 429 || attempt >= MAX_ATTEMPTS) break;
    const wait = Number(res.headers.get("retry-after"));
    await sleep(Math.min(Number.isFinite(wait) && wait > 0 ? wait : 2, 5) * 1000);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new LemlistError(`lemlist ${res.status}: ${text.slice(0, 300)}`, res.status);
  }
  // Some endpoints return empty bodies (204); guard the JSON parse.
  const raw = await res.text();
  return (raw ? JSON.parse(raw) : null) as T;
}

/** Like lemlistFetch, for the few routes that answer CSV instead of JSON (exports). */
export async function lemlistFetchText(path: string): Promise<string> {
  if (!lemlistConfigured()) throw new LemlistError("LEMLIST_API_KEY is not set", 0);
  const res = await fetch(`${BASE_URL}${path}`, { headers: { Authorization: authHeader() } });
  const text = await res.text().catch(() => "");
  if (!res.ok) throw new LemlistError(`lemlist ${res.status}: ${text.slice(0, 300)}`, res.status);
  return text;
}

/** List activities, newest-first-ish per lemlist's default ordering. Used by the reconciliation
 *  poll to backfill anything a missed/dropped webhook didn't deliver. `since` is an ISO
 *  timestamp — only activities at or after it are returned. */
export async function listActivities(params: {
  since?: string;
  type?: string;
  limit?: number;
}): Promise<Record<string, unknown>[]> {
  // version=v2 is mandatory per the spec, and the date filter is `minDate` (ISO or unix seconds) —
  // the old `createdAt[gte]` isn't a documented parameter. v2 still carries leadId/leadEmail flat
  // (plus a nested `lead` object), so ingestLemlistActivity reads it unchanged; leadId is filled
  // from the nested lead if a payload only has the object.
  const q = new URLSearchParams({ version: "v2" });
  if (params.since) q.set("minDate", params.since);
  if (params.type) q.set("type", params.type);
  q.set("limit", String(Math.min(params.limit ?? 100, 100)));
  const res = await lemlistFetch<Record<string, unknown>[] | { activities?: Record<string, unknown>[] }>(
    `/activities?${q.toString()}`
  );
  const list = Array.isArray(res) ? res : (res?.activities ?? []);
  return list.map((a) => {
    const lead = a.lead && typeof a.lead === "object" ? (a.lead as { _id?: string; variables?: { email?: string } }) : null;
    return lead ? { ...a, leadId: a.leadId ?? lead._id, leadEmail: a.leadEmail ?? lead.variables?.email } : a;
  });
}

/** Every campaign status lemlist reports (GET /campaigns?version=v2). */
export const CAMPAIGN_STATUSES = ["running", "paused", "draft", "ended", "archived", "errors"] as const;

export type LemlistCampaign = {
  id: string;
  name: string;
  status: string;
  emoji?: string | null;
  createdAt?: string | null;
  sequenceId?: string | null;
  scheduleIds?: string[];
  timezone?: string | null;
  hasError?: boolean;
  errors?: string[];
  labels?: string[];
};

type RawCampaign = {
  _id: string;
  name: string;
  status: string;
  emoji?: string;
  createdAt?: string;
  sequenceId?: string;
  scheduleIds?: string[];
  timezone?: string;
  hasError?: boolean;
  errors?: string[];
  labels?: string[];
};

export function toCampaign(c: RawCampaign): LemlistCampaign {
  return {
    id: c._id,
    name: c.name,
    status: c.status,
    emoji: c.emoji ?? null,
    createdAt: c.createdAt ?? null,
    sequenceId: c.sequenceId ?? null,
    scheduleIds: c.scheduleIds ?? [],
    timezone: c.timezone ?? null,
    hasError: c.hasError ?? false,
    errors: c.errors ?? [],
    labels: c.labels ?? [],
  };
}

/** List all campaigns on the team. Used to let a rep browse-then-pick which campaign's leads to
 *  import from. Response shape confirmed against lemlist's documented single-campaign schema
 *  (`GET /campaigns/{id}`, same fields) — the plain list variant (`GET /campaigns`, no id) itself
 *  was not separately confirmed against fetched docs in this session; verify it returns an array
 *  of that same shape against a live account before relying on it. */
export async function listCampaigns(): Promise<LemlistCampaign[]> {
  // version=v2 is what the docs require; it pages by offset at most 100 at a time, so a team with
  // more than 100 campaigns used to be silently truncated.
  const PAGE = 100;
  const out: LemlistCampaign[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const res = await lemlistFetch<RawCampaign[] | { campaigns?: RawCampaign[] } | null>(
      `/campaigns?version=v2&limit=${PAGE}&offset=${offset}`
    );
    const page = Array.isArray(res) ? res : (res?.campaigns ?? []);
    out.push(...page.map(toCampaign));
    if (page.length < PAGE) return out;
  }
}

/** Sparse lead entries enrolled in a campaign — lemlist only returns id/contactId/state here, not
 *  a usable profile (name/email/company); hydrate each via getLeadById() before displaying. */
export async function getCampaignLeads(
  campaignId: string,
  opts: { state?: string; limit?: number } = {}
): Promise<{ id: string; contactId: string; state: string }[]> {
  const q = new URLSearchParams();
  if (opts.state) q.set("state", opts.state);
  q.set("limit", String(opts.limit ?? 100));
  const res = await lemlistFetch<{ _id: string; contactId: string; state: string }[]>(
    `/campaigns/${encodeURIComponent(campaignId)}/leads/?${q.toString()}`
  );
  return (res ?? []).map((l) => ({ id: l._id, contactId: l.contactId, state: l.state }));
}

export type LemlistLeadProfile = {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  jobTitle: string | null;
  companyDomain: string | null;
  campaignId: string | null;
  isPaused: boolean;
  /** E.164 (+14155551234) — normalized on the way in, since Twilio dialing/SMS require it and
   *  lemlist's own phone field is free-text (whatever the source list had). Null when lemlist has
   *  nothing on file or the value couldn't be parsed into a real number. */
  phone: string | null;
  /** Everything else lemlist had for this lead that we don't have a named slot for above — custom
   *  CSV columns, enrichment fields (industry, company size, location, LinkedIn URL, whatever the
   *  team's list happens to carry). Previously silently dropped: the raw response has far more
   *  keys than the ~7 this client named, since every custom lemlist variable rides along on the
   *  same object. Keyed by lemlist's own variable name, unprefixed — flows into the Lead's
   *  customFields on import so nothing is lost, though a key only *displays* on the record page
   *  once it (or an equivalent) is assigned as a field in Admin → Fields, same as any other
   *  custom field. */
  extra: Record<string, string>;
};

/** Confirmed LIVE this session (2026-08-02, via curl against a real account) for both
 *  `GET /leads?id=...&version=v2` and `GET /leads/{email}?version=v2`: lemlist returns an ARRAY
 *  (one entry per campaign the lead/email is enrolled in — for the `?id=` form this is always
 *  length 0 or 1, since a lemlist lead id is itself scoped to a single campaign enrollment) with
 *  the actual profile fields nested under `variables`, never flat on the item itself. Shared by
 *  getLeadById and getLeadByEmail below — they only differ in which endpoint they call and how
 *  they pick an item out of the array. */
type RawLeadItem = {
  _id: string;
  isPaused?: boolean;
  variables?: {
    firstName?: string; lastName?: string; companyName?: string;
    jobTitle?: string; companyDomain?: string; email?: string; phone?: string;
    [key: string]: unknown; // lemlist returns more than the named fields above — see `extra`
  };
  campaign?: { id?: string; name?: string; status?: string };
};

const KNOWN_VARIABLE_KEYS = new Set(["firstName", "lastName", "companyName", "jobTitle", "companyDomain", "email", "phone"]);

/** Flattens whatever's left in `variables` after the named fields are pulled out into a
 *  string-only bag — skips nested objects/arrays (lemlist's activity history, etc.) since those
 *  aren't a displayable custom-field value, but keeps any plain string/number/boolean variable. */
function extractExtraFields(raw: Record<string, unknown>, knownKeys: Set<string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (knownKeys.has(k) || v == null) continue;
    if (typeof v === "string") {
      if (v.trim()) out[k] = v.trim();
    } else if (typeof v === "number" || typeof v === "boolean") {
      out[k] = String(v);
    }
  }
  return out;
}

function parseLeadItem(item: RawLeadItem): LemlistLeadProfile {
  const v = item.variables ?? {};
  return {
    id: item._id,
    email: v.email ?? null,
    firstName: v.firstName ?? null,
    lastName: v.lastName ?? null,
    companyName: v.companyName ?? null,
    jobTitle: v.jobTitle ?? null,
    companyDomain: v.companyDomain ?? null,
    campaignId: item.campaign?.id ?? null,
    isPaused: item.isPaused ?? false,
    phone: normalizePhone(v.phone ?? null),
    extra: extractExtraFields(v, KNOWN_VARIABLE_KEYS),
  };
}

/** Full profile for one lead by lemlist id — this is what actually has name/email/company, unlike
 *  the sparse campaign-leads listing. `GET /leads?id=...&version=v2`. Previously assumed a flat
 *  response shape (fields read directly off the top-level object), which meant every field came
 *  back null against the real API — see RawLeadItem's doc comment above; fixed this session after
 *  confirming the real shape live. */
export async function getLeadById(id: string): Promise<LemlistLeadProfile | null> {
  const res = await lemlistFetch<RawLeadItem[] | RawLeadItem | null>(`/leads?id=${encodeURIComponent(id)}&version=v2`);
  const items = Array.isArray(res) ? res : res ? [res] : []; // v2 answers an array; tolerate the flat form too
  if (items.length === 0) return null;
  return parseLeadItem(items[0]);
}

/** Full profile for one lead by email — `GET /leads/{email}?version=v2`. Returns an array (one
 *  entry per campaign the email is enrolled in); when enrolled in several, prefers a `running`
 *  one (most likely what someone's after) over a paused/draft/done one, else takes the first. */
export async function getLeadByEmail(email: string): Promise<LemlistLeadProfile | null> {
  const res = await lemlistFetch<RawLeadItem[] | null>(`/leads/${encodeURIComponent(email)}?version=v2`);
  if (!res || res.length === 0) return null;
  const pick = res.find((r) => r.campaign?.status?.toLowerCase() === "running") ?? res[0];
  return parseLeadItem(pick);
}

/** Fallback search for findLemlistLeadByEmail: crawl every campaign's enrolled leads looking for
 *  a matching email. getLeadByEmail above is the confirmed-correct primary path now (its request
 *  shape was verified against lemlist's published OpenAPI spec) — this only exists as a safety
 *  net for whatever that route doesn't cover. Slower (one rate-limited hydrate pass per campaign
 *  in the worst case, stopping at the first match) — only reaches a Lead who's actually enrolled
 *  in some campaign; someone lemlist only knows about via Unibox/a reply, but never added to a
 *  campaign, won't be found by this either, since lemlist's whole /leads data model is scoped to
 *  campaign enrollment. */
export async function findLeadAcrossCampaigns(email: string): Promise<LemlistLeadProfile | null> {
  const target = email.trim().toLowerCase();
  if (!target) return null;
  const campaigns = await listCampaigns();
  // Running campaigns first — a lead being searched for is more likely enrolled in one of
  // those than in an old paused/archived campaign, so this finds most matches faster on
  // average without needing a hard cap that could miss a genuine hit.
  const isRunning = (s: string) => s?.toLowerCase() === "running";
  campaigns.sort((a, b) => Number(isRunning(b.status)) - Number(isRunning(a.status)));
  for (const c of campaigns) {
    const sparse = await getCampaignLeads(c.id, { limit: 100 });
    if (!sparse.length) continue;
    const profiles = await hydrateLeads(sparse.map((l) => l.id));
    const match = profiles.find((p) => p.email?.toLowerCase() === target);
    if (match) return match;
  }
  return null;
}

/** Hydrate a batch of sparse campaign-lead ids into full profiles, respecting lemlist's
 *  20-requests-per-2-seconds rate limit (chunks of 15, one chunk per 2s). Skips ids that fail to
 *  hydrate (logged, not thrown) rather than failing the whole batch over one bad lead. */
export async function hydrateLeads(ids: string[]): Promise<LemlistLeadProfile[]> {
  const CHUNK = 15;
  const profiles: LemlistLeadProfile[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const results = await Promise.all(
      chunk.map((id) =>
        getLeadById(id).catch((e) => {
          console.error(`lemlist: failed to hydrate lead ${id}`, e);
          return null;
        })
      )
    );
    profiles.push(...results.filter((p): p is LemlistLeadProfile => p !== null));
    if (i + CHUNK < ids.length) await new Promise((r) => setTimeout(r, 2100));
  }
  return profiles;
}

export type LemlistCampaignStepStat = {
  index: number;
  sequenceStep: number;
  taskType: string | null;
  label: string | null;
  invited: number;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  replied: number;
  bounced: number;
  unsubscribed: number;
};

export type LemlistCampaignStats = {
  nbLeads: number;
  nbLeadsLaunched: number;
  nbLeadsReached: number;
  nbLeadsOpened: number;
  nbLeadsInteracted: number;
  nbLeadsAnswered: number;
  nbLeadsInterested: number;
  nbLeadsNotInterested: number;
  nbLeadsUnsubscribed: number;
  nbLeadsInterrupted: number;
  messagesSent: number;
  messagesNotSent: number;
  messagesBounced: number;
  delivered: number;
  opened: number;
  clicked: number;
  replied: number;
  invitationAccepted: number;
  meetingBooked: number;
  /** Per-step breakdown (email/LinkedIn/call steps in the sequence) — not summable across
   *  campaigns, so sumCampaignStats() always returns this empty on the aggregate. */
  steps: LemlistCampaignStepStat[];
  /** Per-channel counts (email / linkedin / sms / whatsapp / others) — single campaign only, not
   *  summed either, so it's left out of ZERO_STATS. */
  perChannel?: Record<string, Record<string, number>>;
};

const ZERO_STATS: LemlistCampaignStats = {
  nbLeads: 0,
  nbLeadsLaunched: 0,
  nbLeadsReached: 0,
  nbLeadsOpened: 0,
  nbLeadsInteracted: 0,
  nbLeadsAnswered: 0,
  nbLeadsInterested: 0,
  nbLeadsNotInterested: 0,
  nbLeadsUnsubscribed: 0,
  nbLeadsInterrupted: 0,
  messagesSent: 0,
  messagesNotSent: 0,
  messagesBounced: 0,
  delivered: 0,
  opened: 0,
  clicked: 0,
  replied: 0,
  invitationAccepted: 0,
  meetingBooked: 0,
  steps: [],
};

/** Raw shape of one entry in the stats response's `steps` array — see the OpenAPI schema for
 *  `GET /v2/campaigns/{id}/stats`. */
type RawCampaignStep = {
  index?: number;
  sequenceStep?: number;
  taskType?: string;
  conditionLabel?: string;
  invited?: number;
  sent?: number;
  delivered?: number;
  opened?: number;
  clicked?: number;
  replied?: number;
  bounced?: number;
  unsubscribed?: number;
};

const STEP_LABELS: Record<string, string> = {
  email: "Email",
  linkedinVisit: "LinkedIn visit",
  linkedinInvite: "LinkedIn invite",
  linkedinSend: "LinkedIn message",
  phone: "Call",
  manual: "Manual task",
  conditional: "Condition",
};

function normalizeStep(s: RawCampaignStep): LemlistCampaignStepStat {
  return {
    index: s.index ?? 0,
    sequenceStep: s.sequenceStep ?? 0,
    taskType: s.taskType ?? null,
    label: s.conditionLabel ?? (s.taskType ? (STEP_LABELS[s.taskType] ?? s.taskType) : null),
    invited: s.invited ?? 0,
    sent: s.sent ?? 0,
    delivered: s.delivered ?? 0,
    opened: s.opened ?? 0,
    clicked: s.clicked ?? 0,
    replied: s.replied ?? 0,
    bounced: s.bounced ?? 0,
    unsubscribed: s.unsubscribed ?? 0,
  };
}

/** Maps a step's lemlist `taskType` to one of the channel keys `chMeta` (lib/crm-data.ts) already
 *  has icons for — lemlist has more granular types than the three channels this app visualizes. */
export function stepChannel(taskType: string | null): "email" | "linkedin" | "call" {
  if (taskType?.startsWith("linkedin")) return "linkedin";
  if (taskType === "phone") return "call";
  return "email";
}

/** Stats for one campaign over a date range. Note the path starts with `/v2/` — lemlist's stats
 *  route lives on a different version than the rest of this client; the base URL is still
 *  `https://api.lemlist.com/api`, so the full path is `/api/v2/campaigns/{id}/stats`. */
export async function getCampaignStats(
  campaignId: string,
  startDate: string,
  endDate: string
): Promise<LemlistCampaignStats> {
  const q = new URLSearchParams({ startDate, endDate });
  const res = await lemlistFetch<(Partial<LemlistCampaignStats> & { steps?: RawCampaignStep[] }) | null>(
    `/v2/campaigns/${encodeURIComponent(campaignId)}/stats?${q.toString()}`
  );
  return {
    ...ZERO_STATS,
    ...res,
    steps: (res?.steps ?? []).map(normalizeStep).sort((a, b) => a.index - b.index),
  };
}

/** Stats for many campaigns in one call per 100 ids (POST /v2/campaigns/stats/batch), instead of
 *  one GET per campaign. A campaign lemlist couldn't compute is logged and left out of the map.
 *  If the batch route itself fails (not yet verified on every lemlist plan), falls back to the
 *  previous per-campaign GETs, paced at 15 per 2.1 s for the rate limit. */
export async function getBatchCampaignStats(
  campaignIds: string[],
  startDate: string,
  endDate: string
): Promise<Record<string, LemlistCampaignStats>> {
  try {
    return await batchStats(campaignIds, startDate, endDate);
  } catch (e) {
    console.error("lemlist: batch stats failed, falling back to per-campaign stats", e);
  }
  const out: Record<string, LemlistCampaignStats> = {};
  for (let i = 0; i < campaignIds.length; i += 15) {
    const chunk = campaignIds.slice(i, i + 15);
    const results = await Promise.all(chunk.map((id) => getCampaignStats(id, startDate, endDate).catch(() => null)));
    chunk.forEach((id, k) => {
      if (results[k]) out[id] = results[k];
    });
    if (i + 15 < campaignIds.length) await sleep(2100);
  }
  return out;
}

async function batchStats(campaignIds: string[], startDate: string, endDate: string): Promise<Record<string, LemlistCampaignStats>> {
  const out: Record<string, LemlistCampaignStats> = {};
  for (let i = 0; i < campaignIds.length; i += 100) {
    const res = await lemlistFetch<{
      results?: (Partial<LemlistCampaignStats> & { campaignId: string; steps?: RawCampaignStep[] })[];
      errors?: { campaignId: string; error: string }[];
    } | null>("/v2/campaigns/stats/batch", {
      method: "POST",
      body: JSON.stringify({ campaignIds: campaignIds.slice(i, i + 100), startDate, endDate }),
    });
    for (const { campaignId, ...r } of res?.results ?? []) {
      out[campaignId] = { ...ZERO_STATS, ...r, steps: (r.steps ?? []).map(normalizeStep).sort((a, b) => a.index - b.index) };
    }
    for (const e of res?.errors ?? []) console.error(`lemlist: no stats for campaign ${e.campaignId}: ${e.error}`);
  }
  return out;
}

/** Sums stats across campaigns — used to build the dashboard's "overall" (all-campaigns) view.
 *  `steps` is intentionally left empty on the result: a per-step breakdown only means something
 *  for a single campaign's own sequence, not a sum across unrelated campaigns' sequences. */
type NumericStatKey = Exclude<keyof LemlistCampaignStats, "steps" | "perChannel">;

export function sumCampaignStats(stats: LemlistCampaignStats[]): LemlistCampaignStats {
  const NUMERIC_KEYS = (Object.keys(ZERO_STATS) as (keyof LemlistCampaignStats)[]).filter(
    (k): k is NumericStatKey => k !== "steps" && k !== "perChannel"
  );
  return stats.reduce<LemlistCampaignStats>(
    (acc, s) => {
      const out = { ...acc };
      for (const key of NUMERIC_KEYS) {
        out[key] = acc[key] + s[key];
      }
      return out;
    },
    { ...ZERO_STATS }
  );
}

export type AddLeadFields = {
  firstName: string;
  lastName?: string | null;
  companyName?: string | null;
  jobTitle?: string | null;
  linkedinUrl?: string | null;
  phone: string;
  companyDomain?: string | null;
};

function parseCreatedLeadId(res: unknown): string | null {
  if (!res) return null;
  if (Array.isArray(res) && res[0]) return parseCreatedLeadId(res[0]);
  if (typeof res !== "object") return null;
  const o = res as Record<string, unknown>;
  if (typeof o._id === "string" && o._id) return o._id;
  if (typeof o.id === "string" && o.id) return o.id;
  if (o.lead) return parseCreatedLeadId(o.lead);
  return null;
}

/** Create/enroll a lead in a Lemlist campaign. `POST /campaigns/{id}/leads/{email}?deduplicate=true`
 *  — email in the path, profile (including phone) in the body. We send a number we already have;
 *  do not pass `findPhone`. Response id shape is not confirmed live here; `_id` / `id` / nested
 *  `lead` are all accepted. */
export async function addLeadToCampaign(
  campaignId: string,
  email: string,
  fields: AddLeadFields
): Promise<{ id: string; campaignId: string }> {
  const body: Record<string, string> = { email, firstName: fields.firstName, phone: fields.phone };
  if (fields.lastName) body.lastName = fields.lastName;
  if (fields.companyName) body.companyName = fields.companyName;
  if (fields.jobTitle) body.jobTitle = fields.jobTitle;
  if (fields.linkedinUrl) body.linkedinUrl = fields.linkedinUrl;
  if (fields.companyDomain) body.companyDomain = fields.companyDomain;

  // Documented route (2026-10-24 spec): email in the body, not the path. It never updates an
  // existing lead — a lead already in this campaign answers 400 LEAD_ALREADY_IN_CAMPAIGN, and
  // deduplicate=true refuses one already in another campaign (409) — both surface as enroll
  // failures, after lib/lemlist/enroll.ts's own local "already in a sequence" checks.
  const res = await lemlistFetch<unknown>(`/campaigns/${encodeURIComponent(campaignId)}/leads/?deduplicate=true`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  const id = parseCreatedLeadId(res);
  if (!id) throw new LemlistError("lemlist create-lead response missing id", 0);
  return { id, campaignId };
}

/** Pause a lead in a specific campaign — used after converting a lead to an opportunity, so
 *  lemlist stops emailing someone who's now being worked as a live deal.
 *
 *  Best-effort by design: callers should swallow errors so a lemlist hiccup (or an API shape
 *  lemlist has since changed) never blocks the local action that triggered it. The endpoint
 *  below is lemlist's documented "pause a lead by email in a campaign" shape; if it ever starts
 *  404ing, check developer.lemlist.com/api-reference — this call was NOT verified against a
 *  live account in this session (no lemlist credentials were available). */
export async function pauseLead(campaignId: string, email: string): Promise<void> {
  // The documented pause route is by lead id (POST /leads/pause/{leadId}?campaignId=); the old
  // /campaigns/{id}/leads/{email}/pause shape isn't in lemlist's spec. Resolve this email's lead in
  // that campaign first.
  const res = await lemlistFetch<RawLeadItem[] | null>(`/leads/${encodeURIComponent(email)}?version=v2`);
  const lead = (Array.isArray(res) ? res : []).find((l) => l.campaign?.id === campaignId);
  if (!lead) throw new LemlistError(`no lemlist lead for ${email} in campaign ${campaignId}`, 404);
  await lemlistFetch(`/leads/pause/${encodeURIComponent(lead._id)}?campaignId=${encodeURIComponent(campaignId)}`, { method: "POST" });
}

/** Pause a lead by lemlist lead id, not scoped to any one campaign — a different, lead-level
 *  endpoint than `pauseLead()` above. Confirmed against the real, actively-maintained S9N Power
 *  Dialer's own `update.js` (read access granted directly by the user, M52 follow-up) rather than
 *  guessed: its lemlist push-back flow calls exactly this shape for every "stop contacting them"
 *  disposition (wrong number, not in service, do not contact), keyed by `lemlistLeadId` — not
 *  email, and not `pauseLead()`'s `/campaigns/{id}/leads/{email}/pause`. This is the one to use
 *  for call-disposition-driven pausing (`lib/lemlist/pushback.ts`); `pauseLead()` stays as-is for
 *  its own unrelated call site (post-conversion, `app/o/replies/actions.ts`). */
export async function pauseLeadById(leadId: string): Promise<void> {
  await lemlistFetch(`/leads/pause/${encodeURIComponent(leadId)}`, { method: "POST" });
}

/** Mark a lead interested / not interested in a campaign, keyed by lemlist lead id — mirrors the
 *  thumbs up/down lemlist's own inbox UI shows. Two distinct endpoints (not one endpoint with a
 *  boolean body), confirmed the same way as `pauseLeadById()` above against S9N's real
 *  `update.js`: `POST .../interested` and `POST .../notInterested`, both body-less. Replaces an
 *  earlier guessed single-endpoint-plus-body shape from when this was first built without source
 *  access — that guess was wrong on both the key (email vs. lead id) and the body. */
export async function markLeadInterested(campaignId: string, leadId: string): Promise<void> {
  await lemlistFetch(`/campaigns/${encodeURIComponent(campaignId)}/leads/${encodeURIComponent(leadId)}/interested`, { method: "POST" });
}

export async function markLeadNotInterested(campaignId: string, leadId: string): Promise<void> {
  // Documented spelling is lowercase "notinterested".
  await lemlistFetch(`/campaigns/${encodeURIComponent(campaignId)}/leads/${encodeURIComponent(leadId)}/notinterested`, { method: "POST" });
}

/** Unsubscribe a lead from a campaign — stronger than pause (pause is resumable, this is meant to
 *  be a durable "stop contacting this person" signal). Used *in addition to* `pauseLeadById()`
 *  specifically for a Do Not Contact disposition, alongside this app's own `phone_blacklist`, so a
 *  DNC lead stops getting lemlist's automated email/LinkedIn touches too, not just phone calls.
 *
 *  Deliberate divergence from S9N's real behavior: reading its actual `update.js` (M52 follow-up)
 *  confirmed it only pauses, even for DNC-tier outcomes — it never unsubscribes. Kept anyway,
 *  because the decision to go stronger for DNC specifically was already made with the user in M52
 *  given the legal weight of a Do Not Contact request, and S9N being less strict there isn't a
 *  reason to walk that back. Unlike `pauseLead()`/`pauseLeadById()`/`markLeadInterested()`/
 *  `markLeadNotInterested()` above, this endpoint itself was NOT independently confirmed against
 *  S9N's source (it has no equivalent call) — still this session's best-understanding guess, check
 *  developer.lemlist.com/api-reference if it 404s. */
export async function unsubscribeLead(campaignId: string, email: string): Promise<void> {
  // Documented as "Unsubscribe Lead from Campaign": DELETE /campaigns/{id}/leads/{email}. The old
  // POST …/{email}/unsubscribe isn't in lemlist's spec.
  await lemlistFetch(`/campaigns/${encodeURIComponent(campaignId)}/leads/${encodeURIComponent(email)}`, { method: "DELETE" });
}

export type LemlistPhoneTask = { id: string; leadId: string; contactId: string | null };

/** Pending "phone" (call) tasks for a campaign — `GET /tasks?filters=[{campaignId},{type:"phone"}]`.
 *  Confirmed against S9N-Dialer-CompanyAcct's real, working `lemlist_contacts.js` (the user handed
 *  over the full repo's source directly this session, not guessed) — that's how S9N's own queue
 *  build got a `lemlistTaskId` per contact in the first place. Used by
 *  app/o/leads/lemlist-actions.ts's `fetchLemlistCampaignLeads()` to attach a task id onto each
 *  queueable lead, purely for `markTaskDone()` below to close out later — a lead with no matching
 *  task here (already called, or not yet due) is still queueable, it just has nothing to mark
 *  done afterward. */
export async function listPhoneTasks(campaignId: string): Promise<LemlistPhoneTask[]> {
  const filters = JSON.stringify([
    { filterId: "campaignId", in: [campaignId] },
    { filterId: "type", in: ["phone"] },
  ]);
  const res = await lemlistFetch<{ results?: { _id: string; leadId: string; contactId?: string }[] }>(
    `/tasks?filters=${encodeURIComponent(filters)}&page=0`
  );
  return (res?.results ?? []).map((t) => ({ id: t._id, leadId: t.leadId, contactId: t.contactId ?? null }));
}

/** Marks a lemlist task done — `PATCH /tasks {id, done:true}`. Confirmed against S9N's real,
 *  actively-maintained `update.js` (same source access as above) — the "mark task done" feature
 *  flagged as a real, simple fast-follow since M53 (needed a `lemlistTaskId` this app didn't fetch
 *  or store anywhere until now). Fired for every call logged from the native power-dial queue
 *  (`components/crm/PowerDialQueue.tsx`), any disposition — see that component's own comment for
 *  why this is deliberately not gated by outcome the way `pushCallOutcomeToLemlist()` is. */
export async function markTaskDone(taskId: string): Promise<void> {
  await lemlistFetch("/tasks", { method: "PATCH", body: JSON.stringify({ id: taskId, done: true }) });
}

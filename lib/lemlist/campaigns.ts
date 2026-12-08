/* lemlist campaign management — the write side of Campaigns (Phase 2 of docs/lemlist-parity.md):
   one campaign, its health, its schedules and its sender pool. Read-only roster/stats calls stay in
   ./client.ts (listCampaigns, getCampaignStats, getBatchCampaignStats).

   Shapes come from the OpenAPI specs on developer.lemlist.com (crawled 2026-10-24). Campaign
   settings (stop-on-reply, tracking, auto-review…) are deliberately absent: no GET endpoint returns
   them, so an editor here could only show guesses, not the campaign's real state. */
import { lemlistFetch, toCampaign, LemlistError, type LemlistCampaign } from "./client";

const enc = encodeURIComponent;

export async function getCampaign(id: string): Promise<LemlistCampaign> {
  return toCampaign(await lemlistFetch(`/campaigns/${enc(id)}`));
}

export type CampaignStatute = { type: "issue" | "information"; level: number; message: string; category?: string };

/** lemlist's own health checks for a campaign ("no sender", "step has no content", …). */
export async function getCampaignStatutes(id: string): Promise<CampaignStatute[]> {
  const res = await lemlistFetch<{ statutes?: CampaignStatute[] } | null>(`/campaigns/${enc(id)}/statutes`);
  return res?.statutes ?? [];
}

export async function createCampaign(input: { name: string; timezone?: string }): Promise<{ id: string }> {
  const res = await lemlistFetch<{ _id: string }>("/campaigns", { method: "POST", body: JSON.stringify(input) });
  return { id: res._id };
}

/** Copies the sequence, schedules and templates (not CRM settings) into a new draft. */
export async function duplicateCampaign(id: string, name?: string): Promise<{ id: string }> {
  const res = await lemlistFetch<{ _id: string }>(`/campaigns/${enc(id)}/duplicate`, {
    method: "POST",
    body: JSON.stringify(name ? { name } : {}),
  });
  return { id: res._id };
}

export async function renameCampaign(id: string, name: string): Promise<void> {
  await lemlistFetch(`/campaigns/${enc(id)}`, { method: "PATCH", body: JSON.stringify({ name }) });
}

/** Both are no-ops on lemlist's side when the campaign is already in that state. */
export async function startCampaign(id: string): Promise<void> {
  await lemlistFetch(`/campaigns/${enc(id)}/start`, { method: "POST" });
}
export async function pauseCampaign(id: string): Promise<void> {
  await lemlistFetch(`/campaigns/${enc(id)}/pause`, { method: "POST" });
}

/* ---------------------------------------------------------------- schedules */

export type Schedule = {
  id: string;
  name: string;
  timezone: string;
  start: string; // "HH:MM"
  end: string;
  weekdays: number[]; // lemlist numbering: 1 = Monday … 7 = Sunday
  secondsToWait: number; // delay between two sends
  public: boolean;
};
export type ScheduleInput = Omit<Schedule, "id">;

export { WEEKDAYS } from "./constants";

type RawSchedule = Partial<Omit<Schedule, "id">> & { _id: string };
const toSchedule = (s: RawSchedule): Schedule => ({
  id: s._id,
  name: s.name ?? "Untitled schedule",
  timezone: s.timezone ?? "Europe/Paris",
  start: s.start ?? "09:00",
  end: s.end ?? "18:00",
  weekdays: s.weekdays ?? [],
  secondsToWait: s.secondsToWait ?? 0,
  public: s.public ?? false,
});

export async function listCampaignSchedules(campaignId: string): Promise<Schedule[]> {
  return ((await lemlistFetch<RawSchedule[] | null>(`/campaigns/${enc(campaignId)}/schedules/`)) ?? []).map(toSchedule);
}

/** Every schedule on the team, so one can be reused on another campaign. */
export async function listSchedules(): Promise<Schedule[]> {
  const out: Schedule[] = [];
  for (let page = 1; ; page++) {
    const res = await lemlistFetch<{ schedules?: RawSchedule[]; pagination?: { totalPage?: number } } | null>(
      `/schedules?limit=100&page=${page}`
    );
    const got = res?.schedules ?? [];
    out.push(...got.map(toSchedule));
    if (got.length < 100 || !res?.pagination?.totalPage || page >= res.pagination.totalPage) return out;
  }
}

export async function createSchedule(input: ScheduleInput): Promise<Schedule> {
  return toSchedule(await lemlistFetch("/schedules", { method: "POST", body: JSON.stringify(input) }));
}

export async function updateSchedule(id: string, input: Partial<ScheduleInput>): Promise<Schedule> {
  return toSchedule(await lemlistFetch(`/schedules/${enc(id)}`, { method: "PATCH", body: JSON.stringify(input) }));
}

export async function attachSchedule(campaignId: string, scheduleId: string): Promise<void> {
  await lemlistFetch(`/campaigns/${enc(campaignId)}/schedules/${enc(scheduleId)}`, { method: "POST" });
}

/* ---------------------------------------------------------------- senders */

export type SenderDiagnostic = { scope: string; type: "error" | "warning" | "info"; code: string; message?: string; channelType?: string };
export type SenderChannel = {
  type: "email" | "linkedin" | "whatsapp" | "phone";
  id: string;
  label?: string;
  alias?: string;
  inPool?: boolean;
  diagnostics?: SenderDiagnostic[];
};
export type Sender = { userId: string; name: string; email: string; inPool: boolean; channels: SenderChannel[]; diagnostics: SenderDiagnostic[] };

export type SenderPool =
  | {
      state: "ok";
      strategy: string;
      /** A dynamic strategy (contact owner, lead importer, custom field) picks senders per lead, so
       *  lemlist refuses pool edits with 409 — the UI shows the pool read-only instead. */
      readOnly: boolean;
      requiredChannelTypes: string[];
      senders: Sender[];
    }
  | { state: "plan" }; // 402: the sender pool needs lemlist's Email Pro plan or above

const DYNAMIC = /^(contactOwner|leadImporter|customField:)/;

/** All team senders, each flagged in or out of this campaign's pool (GET /senders?campaignId). */
export async function getSenderPool(campaignId: string): Promise<SenderPool> {
  try {
    const res = await lemlistFetch<{
      data?: { senderStrategy?: string; requiredChannelTypes?: string[]; senders?: Partial<Sender>[] };
    } | null>(`/senders?campaignId=${enc(campaignId)}`);
    const d = res?.data ?? {};
    const strategy = d.senderStrategy ?? "random";
    return {
      state: "ok",
      strategy,
      readOnly: DYNAMIC.test(strategy),
      requiredChannelTypes: d.requiredChannelTypes ?? [],
      senders: (d.senders ?? []).map((s) => ({
        userId: s.userId ?? "",
        name: s.name ?? s.email ?? "Unknown sender",
        email: s.email ?? "",
        inPool: Boolean(s.inPool),
        channels: s.channels ?? [],
        diagnostics: s.diagnostics ?? [],
      })),
    };
  } catch (e) {
    if (e instanceof LemlistError && e.status === 402) return { state: "plan" };
    throw e;
  }
}

export async function addSender(campaignId: string, userId: string): Promise<void> {
  await lemlistFetch(`/campaigns/${enc(campaignId)}/senders`, { method: "POST", body: JSON.stringify({ senders: [{ userId }] }) });
}

export async function removeSender(campaignId: string, userId: string): Promise<void> {
  await lemlistFetch(`/campaigns/${enc(campaignId)}/senders/${enc(userId)}`, { method: "DELETE" });
}

/** Turns one of a sender's channels on or off in this campaign's pool. A partial update: channels
 *  not named keep their state. `alias` is never sent — lemlist rejects it alongside
 *  `enabled: false`. LinkedIn can't be switched off alone (removeSender instead). */
export async function setSenderChannel(
  campaignId: string,
  userId: string,
  channel: Pick<SenderChannel, "type" | "id">,
  enabled: boolean
): Promise<void> {
  if (channel.type === "linkedin" && !enabled) {
    throw new LemlistError("LinkedIn can't be switched off on its own — remove the sender from the pool instead.", 400);
  }
  await lemlistFetch(`/campaigns/${enc(campaignId)}/senders/${enc(userId)}`, {
    method: "PATCH",
    body: JSON.stringify({ channels: [{ type: channel.type, id: channel.id, enabled }] }),
  });
}

/** lemlist's own error text from a LemlistError ("lemlist 409: {\"error\":\"…\"}"), if any. */
function detail(e: LemlistError): string | null {
  const m = e.message.match(/^lemlist \d+: ([\s\S]*)$/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[1]);
    return typeof j?.error === "string" ? j.error : typeof j?.message === "string" ? j.message : null;
  } catch {
    return m[1].trim() || null;
  }
}

/** Turns a lemlist failure into a sentence a rep can act on. */
export function lemlistMessage(e: unknown): string {
  if (!(e instanceof LemlistError)) return e instanceof Error ? e.message : "Lemlist request failed.";
  const d = detail(e);
  if (e.status === 0) return "Lemlist isn't connected — set LEMLIST_API_KEY.";
  if (e.status === 402) return `Your Lemlist plan doesn't include this${d ? ` (${d})` : ""} — sender pools, sequences and A/B tests need Email Pro or above.`;
  if (e.status === 403 && /BETA_REQUIRED/.test(e.message)) return "Editing condition branches is in Lemlist's closed beta and isn't enabled for this workspace — ask Lemlist to turn it on.";
  if (e.status === 403) return `The Lemlist API key's user isn't allowed to do this${d ? ` (${d})` : ""}.`;
  if (e.status === 422) return d ? `Lemlist: ${d}` : "Lemlist refused this — condition steps can't be skipped.";
  if (e.status === 404) return d ? `Lemlist: ${d}` : "Lemlist couldn't find that record.";
  if (e.status === 409) {
    if (d && /too many webhooks/i.test(d)) return "Lemlist's limit of 200 webhooks (disabled ones included) is reached — delete unused ones first.";
    if (d && /already exists/i.test(d)) return "That's already registered in Lemlist.";
    if (!d || /sender|strateg/i.test(d)) return "This campaign picks senders automatically (contact owner, importer or a field), so its sender pool can't be edited here.";
    return `Lemlist: ${d}`;
  }
  if (e.status === 429) return "Lemlist is rate-limiting requests — try again in a few seconds.";
  if (!/^lemlist \d+:/.test(e.message)) return e.message; // our own pre-flight checks
  return d ? `Lemlist: ${d}` : e.message;
}

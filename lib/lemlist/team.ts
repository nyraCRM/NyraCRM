/* lemlist workspace: team, credits, senders, users and webhooks (Phase 1 of docs/lemlist-parity.md).
   Shapes from the OpenAPI specs on developer.lemlist.com (crawled 2026-10-24). */
import { lemlistFetch, LemlistError } from "./client";
import { LINKEDIN_LIMIT_KEYS, OUR_HOOK_PATH } from "./constants";
export { LINKEDIN_LIMIT_KEYS, WEBHOOK_CAP, OUR_HOOK_PATH } from "./constants";

const enc = encodeURIComponent;

export type Team = { id: string; name: string; userIds: string[]; createdAt: string | null };

export async function getTeam(): Promise<Team> {
  const t = await lemlistFetch<{ _id: string; name?: string; userIds?: string[]; createdAt?: string }>("/team?version=v2");
  return { id: t._id, name: t.name ?? "lemlist team", userIds: t.userIds ?? [], createdAt: t.createdAt ?? null };
}

export type Credits = { total: number; freemium: number; subscription: number; gifted: number; paid: number };

/** Remaining lemlist credits (spent by enrichment, phone finding, contact sourcing…). */
export async function getCredits(): Promise<Credits> {
  const c = await lemlistFetch<{ credits?: number; details?: { remaining?: Partial<Credits> } }>("/team/credits");
  const r = c.details?.remaining ?? {};
  return { total: r.total ?? c.credits ?? 0, freemium: r.freemium ?? 0, subscription: r.subscription ?? 0, gifted: r.gifted ?? 0, paid: r.paid ?? 0 };
}

export type TeamSender = { userId: string; campaigns: { id: string; name: string; status: string; channels: string[] }[] };

/** Which team member sends in which campaign, on which channels. */
export async function getTeamSenders(): Promise<TeamSender[]> {
  const res = await lemlistFetch<{ userId: string; campaigns?: { _id: string; name: string; status: string; sendingChannels?: string[] }[] }[]>("/team/senders");
  return (res ?? []).map((s) => ({
    userId: s.userId,
    campaigns: (s.campaigns ?? []).map((c) => ({ id: c._id, name: c.name, status: c.status, channels: c.sendingChannels ?? [] })),
  }));
}


export type LinkedinLimitKey = (typeof LINKEDIN_LIMIT_KEYS)[number];
export type LinkedinLimits = Partial<Record<LinkedinLimitKey, number>>;

export type Mailbox = { id: string; email: string; provider: string; status: "CONNECTED" | "ERROR" | "DISCONNECTED" | string; dailyLimit: number | null; lemwarm: boolean };
export type LemlistUser = { id: string; email: string; role: string; linkedin: { url: string | null; connected: boolean; limits: LinkedinLimits }; mailboxes: Mailbox[] };

export async function getUser(userId: string): Promise<LemlistUser> {
  const u = await lemlistFetch<{
    _id: string;
    email?: string;
    role?: string;
    linkedIn?: { linkedinUrl?: string; status?: boolean } & LinkedinLimits;
    mailboxes?: { _id: string; email?: string; provider?: string; status?: string; lemlist?: { emailLimit?: number }; lemwarm?: { active?: boolean } }[];
  }>(`/users/${enc(userId)}`);
  const li = u.linkedIn ?? {};
  const limits: LinkedinLimits = {};
  for (const k of LINKEDIN_LIMIT_KEYS) if (typeof li[k] === "number") limits[k] = li[k];
  return {
    id: u._id,
    email: u.email ?? "",
    role: u.role ?? "",
    linkedin: { url: li.linkedinUrl ?? null, connected: Boolean(li.status), limits },
    mailboxes: (u.mailboxes ?? []).map((m) => ({
      id: m._id,
      email: m.email ?? "",
      provider: m.provider ?? "",
      status: m.status ?? "",
      dailyLimit: m.lemlist?.emailLimit ?? null,
      lemwarm: Boolean(m.lemwarm?.active),
    })),
  };
}

export type UserChannels = {
  plan: string;
  email: { connected: boolean; accounts: { id: string; email: string; provider: string }[] };
  linkedin: { connected: boolean };
  whatsapp: { connected: boolean; addonActive: boolean; accounts: { id: string; phoneNumber: string; label: string }[] };
};

/** Channels of the user the API key belongs to. */
export async function getUserChannels(): Promise<UserChannels> {
  const c = await lemlistFetch<Partial<UserChannels> & { email?: { accounts?: UserChannels["email"]["accounts"] } }>("/user/channels");
  return {
    plan: c.plan ?? "",
    email: { connected: Boolean(c.email?.connected), accounts: c.email?.accounts ?? [] },
    linkedin: { connected: Boolean(c.linkedin?.connected) },
    whatsapp: { connected: Boolean(c.whatsapp?.connected), addonActive: Boolean(c.whatsapp?.addonActive), accounts: c.whatsapp?.accounts ?? [] },
  };
}

/** Partial update — only the limits passed change. Lemlist rejects non-positive or non-integer
 *  values and an empty body (400), and refuses on a trial/free plan (402). Returns lemlist's
 *  warning (e.g. "above recommended") when it gives one. */
export async function updateLinkedinLimits(userId: string, limits: LinkedinLimits): Promise<{ warning: string | null }> {
  const body: LinkedinLimits = {};
  for (const k of LINKEDIN_LIMIT_KEYS) {
    const v = limits[k];
    if (v === undefined) continue;
    if (!Number.isInteger(v) || v <= 0) throw new LemlistError(`${k} must be a whole number above 0.`, 400);
    body[k] = v;
  }
  if (!Object.keys(body).length) throw new LemlistError("Nothing to update.", 400);
  const res = await lemlistFetch<{ data?: { warning?: string } }>(`/users/${enc(userId)}/linkedin-limits`, { method: "PATCH", body: JSON.stringify(body) });
  return { warning: res?.data?.warning ?? null };
}

/* ---------------------------------------------------------------- webhooks */

export type Hook = {
  id: string;
  /** Query string stripped — our own hook carries the shared secret as ?token=. */
  url: string;
  type: string | null;
  campaignId: string | null;
  createdAt: string | null;
  disabled: boolean;
  disabledReason: string | null;
  lastErrorStatus: number | null;
  ours: boolean;
};

export async function listHooks(): Promise<Hook[]> {
  const res = await lemlistFetch<
    { _id: string; targetUrl: string; type?: string; campaignId?: string; createdAt?: string; disabled?: boolean; disabledReason?: string; lastErrorStatus?: number }[] | null
  >("/hooks");
  return (res ?? []).map((h) => {
    let url = h.targetUrl;
    try {
      const u = new URL(h.targetUrl);
      url = u.origin + u.pathname;
    } catch {
      /* keep as-is */
    }
    return {
      id: h._id,
      url,
      type: h.type ?? null,
      campaignId: h.campaignId ?? null,
      createdAt: h.createdAt ?? null,
      disabled: Boolean(h.disabled),
      disabledReason: h.disabledReason ?? null,
      lastErrorStatus: h.lastErrorStatus ?? null,
      ours: url.endsWith(OUR_HOOK_PATH),
    };
  });
}

/** Registers `targetUrl` for every event (no `type`) — lemlist allows a URL only once, so one hook
 *  for everything is the only way to receive all event types at one endpoint. */
export async function addHook(targetUrl: string): Promise<{ id: string; alreadyExisted: boolean }> {
  try {
    const h = await lemlistFetch<{ _id: string }>("/hooks", { method: "POST", body: JSON.stringify({ targetUrl }) });
    return { id: h._id, alreadyExisted: false };
  } catch (e) {
    if (e instanceof LemlistError && e.status === 409 && /already exists/i.test(e.message)) return { id: "", alreadyExisted: true };
    throw e;
  }
}

export async function deleteHook(id: string): Promise<void> {
  await lemlistFetch(`/hooks/${enc(id)}`, { method: "DELETE" });
}

export type TeamSenderChannel = { type: "email" | "linkedin" | "whatsapp" | "phone" | string; id: string; label: string; aliases: string[]; healthy: boolean };
export type SendingMember = { userId: string; name: string; email: string; channels: TeamSenderChannel[] };

/** Everyone on the team who can send, with names and channels — one call (GET /senders without a
 *  campaign). Channel ids are what the inbox send routes need: a mailbox id for email, a WhatsApp
 *  account id, the E.164 number for SMS, the user id for LinkedIn. */
export async function listTeamSenders(): Promise<SendingMember[]> {
  const res = await lemlistFetch<{
    data?: { senders?: { userId: string; name?: string; email?: string; channels?: { type: string; id: string; label?: string; aliases?: string[]; diagnostics?: { type: string }[] }[] }[] };
  }>("/senders");
  return (res?.data?.senders ?? []).map((s) => ({
    userId: s.userId,
    name: s.name ?? s.email ?? s.userId,
    email: s.email ?? "",
    channels: (s.channels ?? []).map((c) => ({
      type: c.type,
      id: c.id,
      label: c.label ?? c.id,
      aliases: c.aliases ?? [],
      healthy: !(c.diagnostics ?? []).some((d) => d.type === "error"),
    })),
  }));
}

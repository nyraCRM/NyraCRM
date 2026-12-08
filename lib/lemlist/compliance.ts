/* lemlist compliance and deliverability (Phase 6 of docs/lemlist-parity.md): the team unsubscribe
   list, contact-level do-not-contact, lemwarm, deliverability alerts and incidents, and sender
   pictures. From the specs on developer.lemlist.com (crawled 2026-10-24):
   - An unsubscribed "variable" is an email, a domain, a LinkedIn URL or a phone number; adding one
     is idempotent; bulk takes up to 10,000. Re-subscribing a variable whose source is `lead` (they
     asked) or `abuse` is refused by lemlist.
   - lemwarm settings: warmEmailMax and warmEmailRampup 1–40, the two percentages 0–100, at least
     one field per update.
   - Alerts: warmup metrics are inboxRate/spamRate/score, outreach ones deliveryRate/bounceRate;
     `global` scope is warmup-only; an enabled email channel needs at least one address.
   - The legacy /unsubscribes and /unsubs routes are superseded by /v2/unsubscribes and unused here. */
import { lemlistFetch, LemlistError } from "./client";

const enc = encodeURIComponent;

/* ---------------------------------------------------------------- unsubscribe list */

export type UnsubSource = "api" | "bounced" | "lead" | "user" | "abuse";
export type UnsubVariable = { id: string; value: string; source: UnsubSource | string; createdAt: string | null; variable?: string | null };
/** Sources lemlist won't let anyone re-subscribe. */
export const PROTECTED_SOURCES = new Set(["lead", "abuse"]);

export async function listUnsubscribed(offset = 0, limit = 100): Promise<UnsubVariable[]> {
  const res = await lemlistFetch<{ _id: string; value: string; source?: string; createdAt?: string }[] | null>(`/v2/unsubscribes/variables?offset=${offset}&limit=${Math.min(limit, 100)}`);
  return (res ?? []).map((u) => ({ id: u._id, value: u.value, source: u.source ?? "api", createdAt: u.createdAt ?? null }));
}

/** One value's unsubscribe record, or null when it isn't on the list. */
export async function lookupUnsubscribed(value: string): Promise<UnsubVariable | null> {
  try {
    const u = await lemlistFetch<{ _id: string; value: string; variable?: string; source?: string }>(`/v2/unsubscribes/variables/${enc(value)}`);
    return { id: u._id, value: u.value, variable: u.variable ?? null, source: u.source ?? "api", createdAt: null };
  } catch (e) {
    if (e instanceof LemlistError && e.status === 404) return null;
    throw e;
  }
}

const cleanValue = (v: string) => v.trim();

export async function unsubscribeValue(value: string): Promise<UnsubVariable> {
  const v = cleanValue(value);
  if (!v) throw new LemlistError("Give an email, domain, LinkedIn URL or phone number.", 400);
  const u = await lemlistFetch<{ _id: string; value: string; variable?: string; source?: string }>(`/v2/unsubscribes/variables/${enc(v)}`, { method: "POST" });
  return { id: u._id, value: u.value, variable: u.variable ?? null, source: u.source ?? "api", createdAt: null };
}

export async function unsubscribeMany(values: string[]): Promise<number> {
  const list = [...new Set(values.map(cleanValue).filter(Boolean))];
  if (!list.length) throw new LemlistError("Nothing to unsubscribe.", 400);
  if (list.length > 10000) throw new LemlistError("Up to 10,000 values at a time.", 400);
  await lemlistFetch("/v2/unsubscribes/variables", { method: "POST", body: JSON.stringify({ values: list }) });
  return list.length;
}

export async function resubscribeValue(value: string): Promise<void> {
  await lemlistFetch(`/v2/unsubscribes/variables/${enc(cleanValue(value))}`, { method: "DELETE" });
}

/** CSV of the whole list, straight from lemlist (variables or contacts). */
export async function exportUnsubscribes(kind: "variables" | "contacts"): Promise<string> {
  const res = await lemlistFetch<unknown>(`/v2/unsubscribes/exports/${kind}?format=json`);
  const rows = (Array.isArray(res) ? res : []) as Record<string, unknown>[];
  const cols = kind === "variables" ? ["value", "source", "createdAt", "_id"] : ["_id", "doNotContact"];
  const esc = (v: unknown) => {
    const s = v == null ? "" : String(v);
    // Leading =,+,-,@ would be read as a formula by spreadsheet apps.
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
}

/* ---------------------------------------------------------------- contact do-not-contact */

export async function contactDoNotContact(contactId: string): Promise<boolean> {
  const r = await lemlistFetch<{ doNotContact?: boolean }>(`/v2/unsubscribes/contacts/${enc(contactId)}`);
  return Boolean(r?.doNotContact);
}

export async function setContactDoNotContact(contactId: string, dnc: boolean): Promise<void> {
  await lemlistFetch(`/v2/unsubscribes/contacts/${enc(contactId)}`, { method: dnc ? "POST" : "DELETE" });
}

/* ---------------------------------------------------------------- lemwarm */

export type LemwarmSettings = { active: boolean; dailyLimit: number | null; template: string | null; varianceEnabled: boolean; score: number | null; scoreAt: string | null };

export async function getLemwarm(mailboxId: string): Promise<LemwarmSettings> {
  const r = await lemlistFetch<{ active?: boolean; dailyLimit?: number; warmupTemplate?: string; warmDailyVarianceEnabled?: boolean; deliverability?: { score?: number; lastAt?: string } }>(
    `/lemwarm/${enc(mailboxId)}/settings`
  );
  return {
    active: Boolean(r?.active),
    dailyLimit: r?.dailyLimit ?? null,
    template: r?.warmupTemplate ?? null,
    varianceEnabled: Boolean(r?.warmDailyVarianceEnabled),
    score: r?.deliverability?.score ?? null,
    scoreAt: r?.deliverability?.lastAt ?? null,
  };
}

export type LemwarmPatch = { warmEmailMax?: number; warmEmailRampup?: number; internalCommunicationPercent?: number; answerPercentage?: number; warmUsePlaintext?: boolean; warmDailyVarianceEnabled?: boolean };

export function lemwarmPatchError(p: LemwarmPatch): string | null {
  if (!Object.values(p).some((v) => v !== undefined)) return "Change at least one setting.";
  for (const k of ["warmEmailMax", "warmEmailRampup"] as const) {
    const v = p[k];
    if (v !== undefined && (!Number.isInteger(v) || v < 1 || v > 40)) return `${k === "warmEmailMax" ? "Daily warmup emails" : "Daily ramp-up"} must be 1–40.`;
  }
  for (const k of ["internalCommunicationPercent", "answerPercentage"] as const) {
    const v = p[k];
    if (v !== undefined && (!Number.isInteger(v) || v < 0 || v > 100)) return "Percentages must be 0–100.";
  }
  return null;
}

export async function updateLemwarm(mailboxId: string, p: LemwarmPatch): Promise<void> {
  const err = lemwarmPatchError(p);
  if (err) throw new LemlistError(err, 400);
  const body = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined));
  await lemlistFetch(`/lemwarm/${enc(mailboxId)}/settings`, { method: "PATCH", body: JSON.stringify(body) });
}

export async function setLemwarmRunning(mailboxId: string, running: boolean): Promise<void> {
  await lemlistFetch(`/lemwarm/${enc(mailboxId)}/${running ? "start" : "pause"}`, { method: "POST" });
}

export type WarmupError = { mailboxId: string; userId: string; email: string; state: string; since: string | null; title: string; whatHappened: string; whatToCheck: string };

export async function listWarmupErrors(): Promise<WarmupError[]> {
  const r = await lemlistFetch<{ data?: { errors?: (Partial<WarmupError> & { mailboxId: string })[] } }>("/lemwarm/errors");
  return (r?.data?.errors ?? []).map((e) => ({
    mailboxId: e.mailboxId,
    userId: e.userId ?? "",
    email: e.email ?? "",
    state: e.state ?? "",
    since: e.since ?? null,
    title: e.title ?? "Warmup problem",
    whatHappened: e.whatHappened ?? "",
    whatToCheck: e.whatToCheck ?? "",
  }));
}

/* ---------------------------------------------------------------- deliverability */

export type Incident = { id: string; type: string; state: string; email: string; message: string; openedAt: string | null; resolvedAt: string | null };

export async function listIncidents(state: "active" | "resolved" = "active"): Promise<Incident[]> {
  const r = await lemlistFetch<{ data?: { incidents?: { _id: string; type?: string; state?: string; mailboxEmail?: string; message?: string; openedAt?: string; resolvedAt?: string }[] } }>(
    `/deliverability/incidents?state=${state}&limit=100`
  );
  return (r?.data?.incidents ?? []).map((i) => ({
    id: i._id,
    type: i.type ?? "",
    state: i.state ?? state,
    email: i.mailboxEmail ?? "",
    message: i.message ?? "",
    openedAt: i.openedAt ?? null,
    resolvedAt: i.resolvedAt ?? null,
  }));
}

export const ALERT_METRICS = { warmup: ["inboxRate", "spamRate", "score"], outreach: ["deliveryRate", "bounceRate"] } as const;
export type AlertWidget = keyof typeof ALERT_METRICS;

export type Alert = {
  id: string;
  widget: AlertWidget;
  metric: string;
  severity: "warning" | "critical";
  scope: "global" | "mailbox" | "domain";
  threshold: number;
  comparisonOperator: "equal" | "below" | "above";
  periodDays: number;
  periodMode: "rolling" | "consecutive";
  enabled: boolean;
  emails: string[];
  lastTriggeredAt: string | null;
};

type RawAlert = Omit<Alert, "id" | "emails"> & { _id: string; channelConfig?: { email?: { enabled?: boolean; addresses?: string[] } }; lastTriggeredAt?: string };
const toAlert = (a: RawAlert): Alert => ({
  id: a._id,
  widget: a.widget,
  metric: a.metric,
  severity: a.severity,
  scope: a.scope,
  threshold: a.threshold,
  comparisonOperator: a.comparisonOperator,
  periodDays: a.periodDays,
  periodMode: a.periodMode,
  enabled: Boolean(a.enabled),
  emails: a.channelConfig?.email?.enabled ? (a.channelConfig.email.addresses ?? []) : [],
  lastTriggeredAt: a.lastTriggeredAt ?? null,
});

export async function listAlerts(): Promise<Alert[]> {
  const r = await lemlistFetch<{ alerts?: RawAlert[] }>("/deliverability/alerts");
  return (r?.alerts ?? []).map(toAlert);
}

export async function getAlert(id: string): Promise<Alert> {
  return toAlert(await lemlistFetch<RawAlert>(`/deliverability/alerts/${enc(id)}`));
}

export type NewAlert = Omit<Alert, "id" | "enabled" | "lastTriggeredAt">;

export function alertError(a: Partial<NewAlert>): string | null {
  if (a.widget && a.metric && !(ALERT_METRICS[a.widget] as readonly string[]).includes(a.metric)) return `${a.widget} alerts can watch ${ALERT_METRICS[a.widget].join(", ")}.`;
  if (a.scope === "global" && a.widget === "outreach") return "Team-wide (global) alerts only exist for warmup.";
  if (a.threshold !== undefined && !Number.isFinite(a.threshold)) return "Give a threshold.";
  if (a.periodDays !== undefined && (!Number.isInteger(a.periodDays) || a.periodDays < 1)) return "The period is a whole number of days.";
  if (a.emails?.some((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))) return "One of the alert emails isn't valid.";
  return null;
}

const channelConfig = (emails: string[]) => ({ inapp: { enabled: true }, ...(emails.length ? { email: { enabled: true, addresses: emails } } : {}) });

export async function createAlert(a: NewAlert): Promise<Alert> {
  const err = alertError(a);
  if (err) throw new LemlistError(err, 400);
  const body = {
    widget: a.widget,
    metric: a.metric,
    severity: a.severity,
    scope: a.scope,
    threshold: a.threshold,
    comparisonOperator: a.comparisonOperator,
    periodDays: a.periodDays,
    periodMode: a.periodMode,
    channelConfig: channelConfig(a.emails),
  };
  return toAlert(await lemlistFetch<RawAlert>("/deliverability/alerts", { method: "POST", body: JSON.stringify(body) }));
}

export async function updateAlert(id: string, p: { threshold?: number; comparisonOperator?: Alert["comparisonOperator"]; periodDays?: number; periodMode?: Alert["periodMode"]; enabled?: boolean; emails?: string[] }): Promise<void> {
  const err = alertError(p);
  if (err) throw new LemlistError(err, 400);
  const { emails, ...rest } = p;
  const body = { ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)), ...(emails ? { channelConfig: channelConfig(emails) } : {}) };
  await lemlistFetch(`/deliverability/alerts/${enc(id)}`, { method: "PATCH", body: JSON.stringify(body) });
}

export async function deleteAlert(id: string): Promise<void> {
  await lemlistFetch(`/deliverability/alerts/${enc(id)}`, { method: "DELETE" });
}

/* ---------------------------------------------------------------- sender pictures */

export type PictureStatus = { userId: string; hasPicture: boolean; mailboxes: { mailboxId: string; email: string; status: string; lastError: string | null }[]; counts: Record<string, number> };

export async function getSenderPictures(userId?: string): Promise<PictureStatus> {
  const r = await lemlistFetch<{ data?: { userId?: string; hasPicture?: boolean; mailboxes?: { mailboxId: string; email?: string; status?: string; lastError?: string }[]; counts?: Record<string, number> } }>(
    `/sender-picture/mailboxes${userId ? `?userId=${enc(userId)}` : ""}`
  );
  const d = r?.data ?? {};
  return {
    userId: d.userId ?? userId ?? "",
    hasPicture: Boolean(d.hasPicture),
    mailboxes: (d.mailboxes ?? []).map((m) => ({ mailboxId: m.mailboxId, email: m.email ?? "", status: m.status ?? "", lastError: m.lastError ?? null })),
    counts: d.counts ?? {},
  };
}

/** Pushes the owner's lemlist picture to their mailboxes (Google/Microsoft profile photo). */
export async function syncSenderPictures(opts: { userId?: string; mailboxId?: string; all?: boolean }): Promise<number> {
  const body = opts.mailboxId ? { scope: "mailbox", mailboxId: opts.mailboxId } : { scope: opts.all ? "all" : "not_synced", ...(opts.userId ? { userId: opts.userId } : {}) };
  const r = await lemlistFetch<{ data?: { enqueued?: number } }>("/sender-picture/sync", { method: "POST", body: JSON.stringify(body) });
  return r?.data?.enqueued ?? 0;
}

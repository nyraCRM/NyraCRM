/* lemlist leads inside campaigns, and lemlist tasks (Phase 4 of docs/lemlist-parity.md). Rules from
   the specs and prose on developer.lemlist.com (crawled 2026-10-24):
   - A lemlist lead is one person's enrolment in one campaign; GET /leads/{email}?version=v2 lists
     every enrolment of an email.
   - PATCH /campaigns/{id}/leads/{leadId} writes through to the contact and company; only the
     fields sent change.
   - Lead variables travel as query parameters (?jobTitle=…), not a body.
   - Skipping a step for leads can't be undone; condition steps can't be skipped (422).
   - Per-step personalisation replaces the step's content for that lead and takes it out of A/B;
     LinkedIn notes max 300 characters.
   - Tasks: create needs type, assignedTo (a user id) and dueDate; recordId must start lea_/ctc_/cpn_. */
import { lemlistFetch, LemlistError } from "./client";

const enc = encodeURIComponent;

export type Membership = {
  leadId: string;
  /** lemlist contact (ctc_…) — the key for the inbox conversation. */
  contactId: string | null;
  campaignId: string | null;
  campaignName: string | null;
  campaignStatus: string | null;
  state: string | null;
  isPaused: boolean;
  emailStatus: string | null;
  variables: Record<string, string>;
  createdAt: string | null;
};

/** Every campaign enrolment of an email (one lemlist lead per campaign). */
export async function getMemberships(email: string): Promise<Membership[]> {
  const res = await lemlistFetch<
    | {
        _id: string;
        contactId?: string;
        isPaused?: boolean;
        state?: string;
        createdAt?: string;
        variables?: Record<string, unknown>;
        enrichment?: { emailStatus?: string };
        campaign?: { id?: string; name?: string; status?: string };
      }[]
    | null
  >(`/leads/${enc(email)}?version=v2`);
  return (Array.isArray(res) ? res : []).map((l) => ({
    leadId: l._id,
    contactId: l.contactId ?? null,
    campaignId: l.campaign?.id ?? null,
    campaignName: l.campaign?.name ?? null,
    campaignStatus: l.campaign?.status ?? null,
    state: l.state ?? null,
    isPaused: Boolean(l.isPaused),
    emailStatus: l.enrichment?.emailStatus ?? null,
    variables: Object.fromEntries(
      Object.entries(l.variables ?? {}).filter(([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean").map(([k, v]) => [k, String(v)])
    ),
    createdAt: l.createdAt ?? null,
  }));
}

/** Pauses one enrolment (campaignId given) or every enrolment of the lead (omitted). */
export async function pauseLead(leadId: string, campaignId?: string): Promise<void> {
  await lemlistFetch(`/leads/pause/${enc(leadId)}${campaignId ? `?campaignId=${enc(campaignId)}` : ""}`, { method: "POST" });
}

export async function resumeLead(leadId: string): Promise<void> {
  await lemlistFetch(`/leads/start/${enc(leadId)}`, { method: "POST" });
}

/** Launches a lead waiting for review (Email Pro+). A lead already launched answers 400. */
export async function launchLead(leadId: string): Promise<{ launched: number }> {
  const r = await lemlistFetch<{ launched?: number }>(`/leads/review/${enc(leadId)}`, { method: "POST" });
  return { launched: r?.launched ?? 0 };
}

export async function setInterest(campaignId: string, leadIdOrEmail: string, interested: boolean): Promise<void> {
  await lemlistFetch(`/campaigns/${enc(campaignId)}/leads/${enc(leadIdOrEmail)}/${interested ? "interested" : "notinterested"}`, { method: "POST" });
}

/** Without `hardDelete` lemlist unsubscribes the lead from the campaign; with it, deletes the lead. */
export async function removeFromCampaign(campaignId: string, leadId: string, hardDelete = false): Promise<void> {
  await lemlistFetch(`/campaigns/${enc(campaignId)}/leads/${enc(leadId)}${hardDelete ? "?action=remove" : ""}`, { method: "DELETE" });
}

export type LeadFields = { firstName?: string; lastName?: string; companyName?: string; jobTitle?: string };

export async function updateLeadInCampaign(campaignId: string, leadId: string, fields: LeadFields): Promise<void> {
  const body = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  if (!Object.keys(body).length) throw new LemlistError("Nothing to update.", 400);
  await lemlistFetch(`/campaigns/${enc(campaignId)}/leads/${enc(leadId)}`, { method: "PATCH", body: JSON.stringify(body) });
}

const VAR_NAME = /^[A-Za-z0-9_ .-]{1,80}$/;

/** Sets custom variables on a lead (POST adds new ones, PATCH changes existing ones — lemlist
 *  splits the two). Values travel as query parameters. */
export async function setLeadVariables(leadId: string, vars: Record<string, string>, mode: "add" | "update"): Promise<{ warnings: string[] }> {
  const entries = Object.entries(vars).filter(([k]) => k.trim());
  if (!entries.length) throw new LemlistError("Give at least one variable.", 400);
  for (const [k] of entries) if (!VAR_NAME.test(k)) throw new LemlistError(`"${k}" isn't a usable variable name.`, 400);
  const q = new URLSearchParams(entries);
  const r = await lemlistFetch<{ warnings?: { message?: string }[] }>(`/leads/${enc(leadId)}/variables?${q}`, { method: mode === "add" ? "POST" : "PATCH" });
  return { warnings: (r?.warnings ?? []).map((w) => w.message ?? "").filter(Boolean) };
}

export async function eraseLeadVariables(leadId: string, names: string[]): Promise<void> {
  const q = new URLSearchParams(names.filter((n) => VAR_NAME.test(n)).map((n) => [n, ""]));
  if (![...q.keys()].length) throw new LemlistError("Name the variables to erase.", 400);
  await lemlistFetch(`/leads/${enc(leadId)}/variables?${q}`, { method: "DELETE" });
}

export type Personalization = { variant?: "A" | "B"; subject?: string; message?: string; altMessage?: string };

export async function personalizeStep(campaignId: string, leadIdOrEmail: string, stepId: string, p: Personalization): Promise<void> {
  if (p.altMessage !== undefined && p.altMessage.length > 300) throw new LemlistError("A LinkedIn note can be at most 300 characters.", 400);
  if (p.message !== undefined && !p.message.trim()) throw new LemlistError("The message can't be empty.", 400);
  const body = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined));
  await lemlistFetch(`/campaigns/${enc(campaignId)}/leads/${enc(leadIdOrEmail)}/steps/${enc(stepId)}/personalization`, { method: "PUT", body: JSON.stringify(body) });
}

export async function resetPersonalization(campaignId: string, leadIdOrEmail: string, stepId: string): Promise<void> {
  await lemlistFetch(`/campaigns/${enc(campaignId)}/leads/${enc(leadIdOrEmail)}/steps/${enc(stepId)}/personalization`, { method: "DELETE" });
}

/** Skips one step for 1–100 leads (ids or emails). Irreversible. */
export async function skipStepForLeads(campaignId: string, stepId: string, leads: string[]): Promise<{ skipped: number; notFound: string[] }> {
  if (leads.length < 1 || leads.length > 100) throw new LemlistError("Skip a step for 1 to 100 leads at a time.", 400);
  const r = await lemlistFetch<{ skipped?: number; notFound?: string[] }>(`/campaigns/${enc(campaignId)}/steps/${enc(stepId)}/skip-for-leads`, {
    method: "POST",
    body: JSON.stringify({ leads }),
  });
  return { skipped: r?.skipped ?? 0, notFound: r?.notFound ?? [] };
}

/** One page of a campaign's leads (ids and state only; lemlist doesn't return profiles here). */
export async function listCampaignLeadPage(campaignId: string, opts: { state?: string; limit?: number; offset?: number } = {}): Promise<{ id: string; contactId: string | null; state: string; createdAt: string | null }[]> {
  const q = new URLSearchParams({ limit: String(Math.min(opts.limit ?? 100, 100)), offset: String(opts.offset ?? 0) });
  if (opts.state) q.set("state", opts.state);
  const res = await lemlistFetch<{ _id: string; contactId?: string; state?: string; createdAt?: string }[] | null>(`/campaigns/${enc(campaignId)}/leads/?${q}`);
  return (res ?? []).map((l) => ({ id: l._id, contactId: l.contactId ?? null, state: l.state ?? "unknown", createdAt: l.createdAt ?? null }));
}

/* ---------------------------------------------------------------- tasks */

export const TASK_STATUSES = ["due", "upcoming", "paused", "done", "ignored", "pending"] as const;
export type LemlistTask = {
  id: string;
  type: string;
  channel: string | null;
  status: string;
  title: string | null;
  message: string | null;
  priority: number | null;
  dueDate: string | null;
  completedAt: string | null;
  assignedTo: string | null;
  ownerName: string | null;
  leadId: string | null;
  contactId: string | null;
  campaign: { id: string; name: string } | null;
  leadName: string | null;
  company: string | null;
};

export async function searchTasks(f: {
  leadId?: string;
  campaignId?: string;
  assignedTo?: string;
  status?: (typeof TASK_STATUSES)[number];
  channel?: "aircall" | "email" | "linkedin" | "whatsapp" | "sms" | "manual";
  page?: number;
  limit?: number;
}): Promise<{ tasks: LemlistTask[]; total: number }> {
  const q = new URLSearchParams({ page: String(f.page ?? 1), limit: String(Math.min(f.limit ?? 50, 100)), sortBy: "dueDate", sortOrder: "asc" });
  for (const k of ["leadId", "campaignId", "assignedTo", "status", "channel"] as const) if (f[k]) q.set(k, f[k]!);
  const res = await lemlistFetch<{
    results?: {
      _id: string;
      type?: string;
      channel?: string;
      status?: string;
      title?: string;
      message?: string;
      text?: string;
      priority?: number;
      dueDate?: string;
      completedAt?: string;
      assignedTo?: string;
      ownerName?: string;
      leadId?: string;
      contactId?: string;
      campaign?: { id: string; name: string };
      leadFirstName?: string;
      leadLastName?: string;
      leadCompanyName?: string;
    }[];
    total?: number;
  }>(`/v2/tasks?${q}`);
  return {
    total: res?.total ?? 0,
    tasks: (res?.results ?? []).map((t) => ({
      id: t._id,
      type: t.type ?? "manual",
      channel: t.channel ?? null,
      status: t.status ?? "due",
      title: t.title ?? null,
      message: t.message ?? t.text ?? null,
      priority: typeof t.priority === "number" ? t.priority : null,
      dueDate: t.dueDate ?? null,
      completedAt: t.completedAt ?? null,
      assignedTo: t.assignedTo ?? null,
      ownerName: t.ownerName ?? null,
      leadId: t.leadId ?? null,
      contactId: t.contactId ?? null,
      campaign: t.campaign ? { id: t.campaign.id, name: t.campaign.name } : null,
      leadName: [t.leadFirstName, t.leadLastName].filter(Boolean).join(" ") || null,
      company: t.leadCompanyName ?? null,
    })),
  };
}

export type NewTask = {
  type: "email" | "manual" | "phone" | "linkedin" | "whatsapp";
  recordId: string; // lea_… / ctc_… / cpn_… (a company task must be manual)
  assignedTo: string; // lemlist user id
  dueDate: string; // ISO
  title?: string;
  message?: string;
  priority?: "" | "0" | "1" | "2";
  subject?: string; // email draft subject
  content?: string; // email / linkedin / whatsapp draft body
};

export function newTaskError(t: NewTask): string | null {
  if (!/^(lea|ctc|cpn)_/.test(t.recordId)) return "Tasks attach to a lemlist lead, contact or company id.";
  if (t.recordId.startsWith("cpn_") && t.type !== "manual") return "A company task has to be a manual task.";
  if (!t.assignedTo) return "Pick who the task is for.";
  if (Number.isNaN(Date.parse(t.dueDate))) return "Give the task a due date.";
  if ((t.title ?? "").length > 400) return "The title can be at most 400 characters.";
  if ((t.message ?? "").length > 32000) return "The instructions are too long.";
  if ((t.subject ?? "").length > 400) return "The email subject can be at most 400 characters.";
  return null;
}

export async function createTask(t: NewTask): Promise<{ id: string }> {
  const err = newTaskError(t);
  if (err) throw new LemlistError(err, 400);
  const taskData = t.type === "phone" || t.type === "manual" ? undefined : { ...(t.type === "email" && t.subject ? { subject: t.subject } : {}), ...(t.content ? { content: t.content } : {}) };
  const body = {
    type: t.type,
    recordId: t.recordId,
    assignedTo: t.assignedTo,
    dueDate: new Date(t.dueDate).toISOString(),
    ...(t.title ? { title: t.title } : {}),
    ...(t.message ? { message: t.message } : {}),
    ...(t.priority !== undefined ? { priority: t.priority } : {}),
    ...(taskData && Object.keys(taskData).length ? { taskData } : {}),
  };
  const r = await lemlistFetch<{ _id: string }>("/tasks", { method: "POST", body: JSON.stringify(body) });
  return { id: r._id };
}

export async function updateTask(id: string, patch: { dueDate?: string; title?: string; message?: string; priority?: "" | "0" | "1" | "2"; done?: boolean; assignedTo?: string }): Promise<void> {
  const body: Record<string, unknown> = { id };
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) body[k] = k === "dueDate" ? new Date(v as string).toISOString() : v;
  await lemlistFetch("/tasks", { method: "PATCH", body: JSON.stringify(body) });
}

export async function ignoreTasks(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await lemlistFetch("/tasks/ignore", { method: "POST", body: JSON.stringify({ ids }) });
}

export type TaskFilter = { field: string; label: string; type: string; values: string[] };

/** The filters lemlist's Tasks page offers (owners, campaigns, types…), for building pickers. */
export async function listTaskFilters(): Promise<TaskFilter[]> {
  const r = await lemlistFetch<{ results?: { field: string; label: string; type: string; values?: string[] }[] }>("/v2/tasks/filters?scope=task");
  return (r?.results ?? []).map((f) => ({ field: f.field, label: f.label, type: f.type, values: f.values ?? [] }));
}

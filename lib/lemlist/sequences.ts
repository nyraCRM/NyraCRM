/* lemlist sequences: steps, A/B variants, condition branches, per-step senders, and the message
   templates and snippets used to write them (Phase 3 of docs/lemlist-parity.md). Shapes and rules
   from the OpenAPI specs and prose on developer.lemlist.com (crawled 2026-10-24):
   - `delay` is in days, 0–1500; PATCH is partial (only fields sent change) but `type` is required.
   - Editing a step on a running campaign applies to later sends only.
   - Skipping a step for everyone can't be undone, and condition steps can't be skipped (422).
   - Branch writes are a closed beta (403 SEQUENCE_BRANCH_BETA_REQUIRED); reads are open.
   - Every sequence route needs the Email Pro plan (402). */
import { lemlistFetch, LemlistError } from "./client";
import { STEP_TYPES, CONDITION_KEYS } from "./constants";
export { STEP_TYPES, CONDITION_KEYS, STEP_LABEL } from "./constants";

const enc = encodeURIComponent;

export type StepType = (typeof STEP_TYPES)[number];

export type Step = {
  id: string;
  sequenceId: string;
  index: number;
  type: string;
  delay: number;
  subject: string | null;
  message: string | null;
  title: string | null;
  conditionKey: string | null;
  /** Condition steps: the branch sequences hanging off this step. */
  conditions: { sequenceId: string; label: string | null; fallback: boolean }[];
};
export type Sequence = { id: string; steps: Step[] };

type RawStep = {
  _id: string;
  sequenceId?: string;
  index?: number;
  type?: string;
  delay?: number;
  subject?: string;
  message?: string;
  title?: string;
  conditionKey?: string;
  conditions?: { sequenceId: string; label?: string; fallback?: boolean }[];
};

const toStep = (s: RawStep, sequenceId: string): Step => ({
  id: s._id,
  sequenceId: s.sequenceId ?? sequenceId,
  index: s.index ?? 0,
  type: s.type ?? "email",
  delay: s.delay ?? 0,
  subject: s.subject ?? null,
  message: s.message ?? null,
  title: s.title ?? null,
  conditionKey: s.conditionKey ?? null,
  conditions: (s.conditions ?? []).map((c) => ({ sequenceId: c.sequenceId, label: c.label ?? null, fallback: Boolean(c.fallback) })),
});

/** Every sequence of a campaign — the main one plus each condition branch — keyed by id. */
export async function getCampaignSequences(campaignId: string): Promise<Record<string, Sequence>> {
  const res = await lemlistFetch<Record<string, { _id: string; steps?: RawStep[] }> | null>(`/campaigns/${enc(campaignId)}/sequences`);
  const out: Record<string, Sequence> = {};
  for (const [id, seq] of Object.entries(res ?? {})) {
    out[id] = { id, steps: (seq.steps ?? []).map((s) => toStep(s, id)).sort((a, b) => a.index - b.index) };
  }
  return out;
}

export type StepInput = {
  type: StepType;
  delay?: number;
  subject?: string;
  message?: string;
  altMessage?: string;
  title?: string;
  method?: "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
  url?: string;
  conditionKey?: (typeof CONDITION_KEYS)[number];
  delayType?: "within" | "waitUntil";
  customField?: string;
  customOperator?: "equal" | "contains" | "empty" | "notEmpty";
  customValue?: string;
  campaignId?: string;
  leadAction?: "continue" | "pause" | "stop";
  skillName?: string;
  index?: number;
};

/** Pre-flight checks lemlist documents but answers with an opaque 400 for. */
export function stepInputError(s: Partial<StepInput>): string | null {
  if (s.delay !== undefined && (!Number.isInteger(s.delay) || s.delay < 0 || s.delay > 1500)) return "The delay must be a whole number of days between 0 and 1500.";
  if (s.subject !== undefined && s.subject.length > 400) return "The subject can be at most 400 characters.";
  if (s.title !== undefined && s.title.length > 400) return "The title can be at most 400 characters.";
  if (s.type === "conditional" && !s.conditionKey) return "Pick what the condition checks.";
  if (s.conditionKey === "customLeadInfo") {
    if (!s.customField?.trim()) return "Name the lead field the condition tests.";
    if (!s.customOperator) return "Pick how the field is compared.";
    const needsValue = s.customOperator === "equal" || s.customOperator === "contains";
    if (needsValue && !s.customValue?.trim()) return "Give the value the field is compared to.";
    if (!needsValue && s.customValue) return "Leave the value empty for “is empty” / “is not empty”.";
  }
  if (s.type === "api" && s.url !== undefined && !/^https?:\/\//.test(s.url)) return "The API step needs an http(s) URL.";
  if (s.type === "sendToAnotherCampaign" && s.campaignId !== undefined && !s.campaignId) return "Pick the campaign to send leads to.";
  return null;
}

const clean = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

export async function addStep(sequenceId: string, input: StepInput): Promise<{ id: string }> {
  const err = stepInputError(input);
  if (err) throw new LemlistError(err, 400);
  const res = await lemlistFetch<{ _id: string }>(`/sequences/${enc(sequenceId)}/steps`, { method: "POST", body: JSON.stringify(clean(input)) });
  return { id: res._id };
}

/** Partial update; lemlist still requires `type`. */
export async function updateStep(sequenceId: string, stepId: string, input: StepInput): Promise<void> {
  const err = stepInputError(input);
  if (err) throw new LemlistError(err, 400);
  const { index: _ignored, ...body } = input; // index isn't part of the update body
  void _ignored;
  await lemlistFetch(`/sequences/${enc(sequenceId)}/steps/${enc(stepId)}`, { method: "PATCH", body: JSON.stringify(clean(body)) });
}

export async function deleteStep(sequenceId: string, stepId: string): Promise<void> {
  await lemlistFetch(`/sequences/${enc(sequenceId)}/steps/${enc(stepId)}`, { method: "DELETE" });
}

/** Marks a step skipped for every lead still to reach it, and for leads added later. Irreversible. */
export async function skipStepForEveryone(campaignId: string, stepId: string): Promise<void> {
  await lemlistFetch(`/campaigns/${enc(campaignId)}/steps/${enc(stepId)}/skip`, { method: "POST" });
}

/* ---------------------------------------------------------------- A/B variants */

export type Variant = { abTest: boolean | "A" | "B"; subject: string | null; message: string | null };

/** Variant B of an email step, or null when the step has no A/B test. */
export async function getVariantB(sequenceId: string, stepId: string): Promise<Variant | null> {
  try {
    const v = await lemlistFetch<{ abTest?: boolean | "A" | "B"; subject?: string; message?: string; emailTemplateBId?: string }>(
      `/sequences/${enc(sequenceId)}/steps/${enc(stepId)}/ab-test`
    );
    if (!v || (!v.emailTemplateBId && !v.abTest)) return null;
    return { abTest: v.abTest ?? true, subject: v.subject ?? null, message: v.message ?? null };
  } catch (e) {
    if (e instanceof LemlistError && e.status === 404) return null;
    throw e;
  }
}

export async function createVariantB(sequenceId: string, stepId: string): Promise<void> {
  await lemlistFetch(`/sequences/${enc(sequenceId)}/steps/${enc(stepId)}/ab-test`, { method: "POST" });
}

export async function updateVariantB(sequenceId: string, stepId: string, input: { subject?: string; message?: string }): Promise<void> {
  await lemlistFetch(`/sequences/${enc(sequenceId)}/steps/${enc(stepId)}/ab-test`, { method: "PATCH", body: JSON.stringify(clean(input)) });
}

/** Removes one variant; the other stays as the step's only version. */
export async function deleteVariant(sequenceId: string, stepId: string, variant: "A" | "B"): Promise<void> {
  await lemlistFetch(`/sequences/${enc(sequenceId)}/steps/${enc(stepId)}/ab-test?variant=${variant}`, { method: "DELETE" });
}

export async function pickWinner(sequenceId: string, stepId: string, variant: "A" | "B"): Promise<void> {
  await lemlistFetch(`/sequences/${enc(sequenceId)}/steps/${enc(stepId)}/ab-test/winner`, { method: "POST", body: JSON.stringify({ variant }) });
}

/* ---------------------------------------------------------------- per-step sender */

export type StepSender = { userId: string; channel: { type: string; id?: string; alias?: string } } | null;

export async function getStepSender(sequenceId: string, stepId: string): Promise<StepSender> {
  const res = await lemlistFetch<{ data?: { sender?: StepSender } }>(`/sequences/${enc(sequenceId)}/steps/${enc(stepId)}/sender`);
  return res?.data?.sender ?? null;
}

/** Pins one sender (and optionally one of their channels) to a step, outside the pool. */
export async function setStepSender(sequenceId: string, stepId: string, userId: string, channel?: { type: "email" | "linkedin" | "whatsapp" | "phone"; id?: string }): Promise<void> {
  await lemlistFetch(`/sequences/${enc(sequenceId)}/steps/${enc(stepId)}/sender`, {
    method: "PUT",
    body: JSON.stringify({ userId, ...(channel && { channel: clean(channel) }) }),
  });
}

export async function clearStepSender(sequenceId: string, stepId: string): Promise<void> {
  await lemlistFetch(`/sequences/${enc(sequenceId)}/steps/${enc(stepId)}/sender`, { method: "DELETE" });
}

/* ---------------------------------------------------------------- condition branches */

export type Branch = { sequenceId: string; index: number; name: string | null; fallback: boolean; key: string | null; delay: number | null; delayType: string | null };

export async function listBranches(sequenceId: string, stepId: string): Promise<Branch[]> {
  const res = await lemlistFetch<{ sequenceId: string; index?: number; name?: string; fallback?: boolean; key?: string; delay?: number; delayType?: string }[] | null>(
    `/sequences/${enc(sequenceId)}/steps/${enc(stepId)}/branches`
  );
  return (res ?? [])
    .map((b) => ({ sequenceId: b.sequenceId, index: b.index ?? 0, name: b.name ?? null, fallback: Boolean(b.fallback), key: b.key ?? null, delay: b.delay ?? null, delayType: b.delayType ?? null }))
    .sort((a, b) => a.index - b.index);
}

/** Renaming stays allowed after leads have entered the campaign; structural changes don't. */
export async function renameBranch(sequenceId: string, stepId: string, branchSequenceId: string, name: string): Promise<void> {
  await lemlistFetch(`/sequences/${enc(sequenceId)}/steps/${enc(stepId)}/branches/${enc(branchSequenceId)}`, { method: "PATCH", body: JSON.stringify({ name }) });
}

/** Removes a branch and every step under it. The Else branch and a step's last branch can't go. */
export async function deleteBranch(sequenceId: string, stepId: string, branchSequenceId: string): Promise<void> {
  await lemlistFetch(`/sequences/${enc(sequenceId)}/steps/${enc(stepId)}/branches/${enc(branchSequenceId)}`, { method: "DELETE" });
}

/* ---------------------------------------------------------------- templates & snippets */

export type Template = { id: string; name: string; subject: string | null; message: string; tags: string[] };
export type Snippet = { id: string; name: string; content: string };

export async function listTemplates(search?: string): Promise<Template[]> {
  const q = new URLSearchParams({ limit: "100" });
  if (search) q.set("search", search);
  const res = await lemlistFetch<{ data?: { _id: string; name: string; subject?: string; message?: string; tags?: string[] }[] }>(`/message-templates?${q}`);
  return (res?.data ?? []).map((t) => ({ id: t._id, name: t.name, subject: t.subject ?? null, message: t.message ?? "", tags: t.tags ?? [] }));
}

export async function listSnippets(search?: string): Promise<Snippet[]> {
  const q = new URLSearchParams({ limit: "100" });
  if (search) q.set("search", search);
  const res = await lemlistFetch<{ data?: { _id: string; name: string; content?: string }[] }>(`/snippets?${q}`);
  return (res?.data ?? []).map((s) => ({ id: s._id, name: s.name, content: s.content ?? "" }));
}

export async function getTemplate(id: string): Promise<Template> {
  const t = await lemlistFetch<{ _id: string; name: string; subject?: string; message?: string; tags?: string[] }>(`/message-templates/${enc(id)}`);
  return { id: t._id, name: t.name, subject: t.subject ?? null, message: t.message ?? "", tags: t.tags ?? [] };
}

export async function getSnippet(id: string): Promise<Snippet> {
  const s = await lemlistFetch<{ _id: string; name: string; content?: string }>(`/snippets/${enc(id)}`);
  return { id: s._id, name: s.name, content: s.content ?? "" };
}

export async function listTemplateTags(): Promise<string[]> {
  const res = await lemlistFetch<{ data?: { name: string }[] }>("/message-templates/tags?limit=100");
  return (res?.data ?? []).map((t) => t.name);
}

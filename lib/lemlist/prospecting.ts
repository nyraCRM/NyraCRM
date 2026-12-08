/* lemlist prospecting: the People and Companies database, enrichment (single, bulk, per lead) with
   its providers and waterfalls, AI contact sourcing, and Signal Agents (watch lists) with campaign
   triggers (Phase 8 of docs/lemlist-parity.md). From the specs on developer.lemlist.com
   (crawled 2026-10-24):
   - Database search: filters `[{filterId, in, out}]` from GET /database/filters (usage=api);
     size 1–100 per page. Exports are CSV, max 1000 rows, filters as URL-encoded JSON.
   - Enrichment spends credits, is asynchronous (poll GET /enrich/{id}: 202 while running), bulk is
     max 500 requests; find_phone needs a LinkedIn URL.
   - Contact sourcing spends credits, runs per account asynchronously (200 done / 202 running),
     and needs the team's AI Context (422 otherwise). Adding a sourced contact with findEmail spends
     credits; someone already filed elsewhere answers 409.
   - Provider connections take a third-party API key — not built here on purpose (see the plan). */
import { lemlistFetch, lemlistFetchText, LemlistError } from "./client";

const enc = encodeURIComponent;

/* ---------------------------------------------------------------- database */

export type DbMode = "leads" | "companies";
export type DbFilter = { filterId: string; in?: string[]; out?: string[] };
export type DbFilterDef = { filterId: string; description: string; type: string; values: string[]; modes: string[] };

export async function listDbFilters(mode: DbMode, usage: "api" | "ui" = "api"): Promise<DbFilterDef[]> {
  const r = await lemlistFetch<{ filterId: string; description?: string; type?: string; values?: string[]; mode?: string[] }[] | null>(`/database/filters?usage=${usage}&mode=${mode}`);
  return (r ?? []).map((f) => ({ filterId: f.filterId, description: f.description ?? f.filterId, type: f.type ?? "text", values: f.values ?? [], modes: f.mode ?? [] }));
}

const cleanFilters = (fs: DbFilter[]) =>
  fs
    .map((f) => ({ filterId: f.filterId, in: (f.in ?? []).map((v) => v.trim()).filter(Boolean), out: (f.out ?? []).map((v) => v.trim()).filter(Boolean) }))
    .filter((f) => f.filterId && (f.in.length || f.out.length));

export type Person = { id: string; name: string; title: string | null; company: string | null; companyDomain: string | null; location: string | null; linkedinUrl: string | null; industry: string | null };

export async function searchPeople(filters: DbFilter[], page = 1, size = 25, search?: string): Promise<{ people: Person[]; total: number }> {
  const body = { filters: cleanFilters(filters), page, size: Math.min(Math.max(size, 1), 100), ...(search?.trim() ? { search: search.trim() } : {}) };
  const r = await lemlistFetch<{ results?: Record<string, unknown>[]; total?: number }>("/database/people", { method: "POST", body: JSON.stringify(body) });
  return {
    total: r?.total ?? (r?.results ?? []).length,
    people: (r?.results ?? []).map((p) => {
      const exp = Array.isArray(p.experiences) ? (p.experiences[0] as Record<string, unknown> | undefined) : undefined;
      return {
        id: String(p.lead_id ?? ""),
        name: String(p.full_name ?? ""),
        title: (p.title as string) ?? null,
        company: ((exp?.company_name ?? p.current_exp_company_name) as string) ?? null,
        companyDomain: ((exp?.company_domain ?? p.current_exp_company_domain) as string) ?? null,
        location: (p.location as string) ?? null,
        linkedinUrl: (p.lead_linkedin_url as string) ?? null,
        industry: (p.lead_industry as string) ?? null,
      };
    }),
  };
}

export type DbCompany = { id: string; name: string; domain: string | null; linkedinUrl: string | null; size: string | null; country: string | null; industry: string | null };

export async function searchDbCompanies(filters: DbFilter[], page = 1, size = 25): Promise<{ companies: DbCompany[]; total: number }> {
  const r = await lemlistFetch<{ results?: Record<string, unknown>[]; total?: number }>("/database/companies", { method: "POST", body: JSON.stringify({ filters: cleanFilters(filters), page, size: Math.min(Math.max(size, 1), 100) }) });
  return {
    total: r?.total ?? (r?.results ?? []).length,
    companies: (r?.results ?? []).map((c) => ({
      id: String(c.company_id ?? ""),
      name: String(c.company_name ?? ""),
      domain: (c.company_domain as string) ?? null,
      linkedinUrl: (c.company_linkedin_url as string) ?? null,
      size: (c.company_size as string) ?? (c.company_employee_count as string) ?? null,
      country: (c.company_headquarters_country as string) ?? null,
      industry: (c.company_industry as string) ?? null,
    })),
  };
}

export async function exportDb(mode: DbMode, filters: DbFilter[], limit = 1000): Promise<string> {
  const f = cleanFilters(filters);
  if (!f.length) throw new LemlistError("Add at least one filter before exporting.", 400);
  return lemlistFetchText(`/database/${mode === "leads" ? "people" : "companies"}/export?filters=${enc(JSON.stringify(f))}&limit=${Math.min(Math.max(limit, 1), 1000)}`);
}

export type Saved = { id: string; name: string; mode: DbMode; filters: DbFilter[]; lastResultsCount: number | null };
type RawSaved = { _id: string; name: string; mode: DbMode; filters?: DbFilter[]; lastResultsCount?: number };
const toSaved = (s: RawSaved): Saved => ({ id: s._id, name: s.name, mode: s.mode, filters: s.filters ?? [], lastResultsCount: s.lastResultsCount ?? null });

export async function listSavedSearches(mode?: DbMode): Promise<Saved[]> {
  const r = await lemlistFetch<{ data?: RawSaved[] }>(`/database/saved-searches${mode ? `?mode=${mode}` : ""}`);
  return (r?.data ?? []).map(toSaved);
}

export async function getSavedSearch(id: string): Promise<Saved> {
  const r = await lemlistFetch<{ data: RawSaved }>(`/database/saved-searches/${enc(id)}`);
  return toSaved(r.data);
}

export async function saveSearch(s: { id?: string; name: string; mode: DbMode; filters: DbFilter[] }): Promise<{ id: string }> {
  if (!s.name.trim()) throw new LemlistError("Name the search.", 400);
  const filters = cleanFilters(s.filters);
  if (!filters.length) throw new LemlistError("A saved search needs at least one filter.", 400);
  if (s.id) {
    await lemlistFetch(`/database/saved-searches/${enc(s.id)}`, { method: "PATCH", body: JSON.stringify({ name: s.name.trim(), filters, mode: s.mode }) });
    return { id: s.id };
  }
  const r = await lemlistFetch<{ data?: { _id: string } }>("/database/saved-searches", { method: "POST", body: JSON.stringify({ name: s.name.trim(), filters, mode: s.mode }) });
  return { id: r?.data?._id ?? "" };
}

export async function deleteSavedSearch(id: string): Promise<void> {
  await lemlistFetch(`/database/saved-searches/${enc(id)}`, { method: "DELETE" });
}

export type Persona = { id: string; name: string; mode: DbMode; filters: DbFilter[] };

export async function listPersonas(mode?: DbMode): Promise<Persona[]> {
  const r = await lemlistFetch<{ data?: { _id: string; name: string; mode: DbMode; filters?: DbFilter[] }[] }>(`/database/personas${mode ? `?mode=${mode}` : ""}`);
  return (r?.data ?? []).map((p) => ({ id: p._id, name: p.name, mode: p.mode, filters: p.filters ?? [] }));
}

export async function createPersona(p: { name: string; mode: DbMode; filters: DbFilter[] }): Promise<{ id: string }> {
  if (!p.name.trim()) throw new LemlistError("Name the persona.", 400);
  const filters = cleanFilters(p.filters);
  if (!filters.length) throw new LemlistError("A persona needs at least one filter.", 400);
  const r = await lemlistFetch<{ data?: { _id: string } }>("/database/personas", { method: "POST", body: JSON.stringify({ name: p.name.trim(), mode: p.mode, filters }) });
  return { id: r?.data?._id ?? "" };
}

export async function deletePersona(id: string): Promise<void> {
  await lemlistFetch(`/database/personas/${enc(id)}`, { method: "DELETE" });
}

/* ---------------------------------------------------------------- enrichment */

export type EnrichKind = "find_email" | "find_phone" | "verify" | "linkedin_enrichment";
export type EnrichInput = { email?: string; linkedinUrl?: string; firstName?: string; lastName?: string; companyName?: string; companyDomain?: string; jobTitle?: string };

/** Mirrors lemlist's documented input requirements, so a request that can't run isn't paid for. */
export function enrichInputError(input: EnrichInput, kinds: EnrichKind[]): string | null {
  if (!kinds.length) return "Pick what to find.";
  const name = Boolean(input.firstName && input.lastName);
  for (const k of kinds) {
    if (k === "find_phone" && !input.linkedinUrl) return "Finding a phone needs a LinkedIn URL.";
    if (k === "verify" && !input.email) return "Verifying needs an email.";
    if (k === "find_email" && !input.linkedinUrl && !(name && input.companyName && input.companyDomain)) return "Finding an email needs a LinkedIn URL, or first and last name plus company name and domain.";
    if (k === "linkedin_enrichment" && !input.linkedinUrl && !input.email && !(name && (input.companyName || input.companyDomain))) return "LinkedIn enrichment needs a LinkedIn URL, an email, or a name plus company.";
  }
  return null;
}

const flags = (kinds: EnrichKind[]) => ({
  ...(kinds.includes("find_email") ? { findEmail: "true" } : {}),
  ...(kinds.includes("verify") ? { verifyEmail: "true" } : {}),
  ...(kinds.includes("linkedin_enrichment") ? { linkedinEnrichment: "true" } : {}),
  ...(kinds.includes("find_phone") ? { findPhone: "true" } : {}),
});

/** Starts one enrichment; returns its id to poll with getEnrichment. Spends credits. */
export async function enrich(input: EnrichInput, kinds: EnrichKind[]): Promise<{ id: string }> {
  const err = enrichInputError(input, kinds);
  if (err) throw new LemlistError(err, 400);
  const q = new URLSearchParams({ ...flags(kinds), ...(Object.fromEntries(Object.entries(input).filter(([, v]) => v)) as Record<string, string>) });
  const r = await lemlistFetch<{ id?: string; _id?: string }>(`/enrich?${q}`, { method: "POST" });
  return { id: r?.id ?? r?._id ?? "" };
}

/** Enriches a lemlist lead already in a campaign. Spends credits. */
export async function enrichLead(leadId: string, kinds: EnrichKind[], force = false): Promise<{ id: string }> {
  if (!kinds.length) throw new LemlistError("Pick what to find.", 400);
  const q = new URLSearchParams({ ...flags(kinds), ...(force ? { force: "true" } : {}) });
  const r = await lemlistFetch<{ id: string }>(`/leads/${enc(leadId)}/enrich?${q}`, { method: "POST" });
  return { id: r.id };
}

export async function enrichBulk(items: { input: EnrichInput; kinds: EnrichKind[]; metadata?: string }[]): Promise<{ id: string | null; error: string | null; metadata: unknown }[]> {
  if (!items.length) throw new LemlistError("Nothing to enrich.", 400);
  if (items.length > 500) throw new LemlistError("Up to 500 enrichments per batch.", 400);
  for (const it of items) {
    const err = enrichInputError(it.input, it.kinds);
    if (err) throw new LemlistError(err, 400);
  }
  const body = items.map((it) => ({ input: Object.fromEntries(Object.entries(it.input).filter(([, v]) => v)), enrichmentRequests: it.kinds, ...(it.metadata ? { metadata: it.metadata } : {}) }));
  const r = await lemlistFetch<({ id?: string; error?: string; metadata?: unknown })[]>("/v2/enrichments/bulk", { method: "POST", body: JSON.stringify(body) });
  return (r ?? []).map((x) => ({ id: x.id ?? null, error: x.error ?? null, metadata: x.metadata ?? null }));
}

export type EnrichResult = { done: boolean; email: string | null; emailStatus: string | null; phone: string | null; linkedin: Record<string, unknown> | null; raw: unknown };

const PENDING: EnrichResult = { done: false, email: null, emailStatus: null, phone: null, linkedin: null, raw: null };

/** A finished enrichment's findings; `done: false` while lemlist is still working (it answers 202
 *  with a plain-text body then, which isn't JSON). Results sit under `data.email` / `data.phone` /
 *  `data.linkedin`, per the spec's example. */
export async function getEnrichment(id: string): Promise<EnrichResult> {
  let r: Record<string, unknown> | null;
  try {
    r = await lemlistFetch<Record<string, unknown> | null>(`/enrich/${enc(id)}`);
  } catch (e) {
    if (e instanceof SyntaxError) return PENDING;
    throw e;
  }
  if (!r || r.enrichmentStatus === "pending" || r.enrichmentStatus === "running") return PENDING;
  const data = (r.data ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const email = data.email ?? data.find_email ?? {};
  const phone = data.phone ?? data.find_phone ?? {};
  return {
    done: true,
    email: (email.email as string) ?? null,
    emailStatus: ((email.status ?? (email.notFound ? "not found" : null)) as string) ?? null,
    phone: (phone.phone as string) ?? (phone.number as string) ?? null,
    linkedin: (data.linkedin ?? data.linkedin_enrichment ?? null) as Record<string, unknown> | null,
    raw: r,
  };
}

export type Provider = { id: string; name: string; types: string[]; source: string; connected: boolean };

export async function listProviders(type: "email" | "phone"): Promise<Provider[]> {
  const r = await lemlistFetch<{ data?: { id: string; displayName: string; types: string[]; source: string; connected?: boolean }[] }>(`/v2/enrichments/providers?type=${type}`);
  return (r?.data ?? []).map((p) => ({ id: p.id, name: p.displayName, types: p.types, source: p.source, connected: Boolean(p.connected) }));
}

export async function disconnectProvider(id: string): Promise<void> {
  await lemlistFetch(`/v2/enrichments/providers/${enc(id)}/connection`, { method: "DELETE" });
}

export type Waterfall = { id: string; type: "email" | "phone"; name: string; isDefault: boolean; countries: { in: string[]; out: string[] } | null; providers: { id: string; order: number; enabled: boolean; source: string | null }[] };
type RawWaterfall = { id: string; type: "email" | "phone"; name: string; isDefault: boolean; conditions?: { country?: { in?: string[]; out?: string[] } }; providers: { id: string; order?: number; enabled: boolean; source?: string }[] };
const toWaterfall = (w: RawWaterfall): Waterfall => ({
  id: w.id,
  type: w.type,
  name: w.name,
  isDefault: w.isDefault,
  countries: w.conditions?.country ? { in: w.conditions.country.in ?? [], out: w.conditions.country.out ?? [] } : null,
  providers: [...w.providers].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((p, i) => ({ id: p.id, order: p.order ?? i, enabled: p.enabled, source: p.source ?? null })),
});

export async function listWaterfalls(type?: "email" | "phone"): Promise<Waterfall[]> {
  const r = await lemlistFetch<{ data?: RawWaterfall[] }>(`/v2/enrichments/waterfalls${type ? `?type=${type}` : ""}`);
  return (r?.data ?? []).map(toWaterfall);
}

export async function getWaterfall(id: string): Promise<Waterfall> {
  return toWaterfall((await lemlistFetch<{ data: RawWaterfall }>(`/v2/enrichments/waterfalls/${enc(id)}`)).data);
}

/** Saves provider order (array position) and which providers run. */
export async function updateWaterfall(id: string, providers: { id: string; enabled: boolean }[], name?: string): Promise<void> {
  // `order` is 1-based per the spec (minimum 1).
  const body = { ...(name ? { name } : {}), providers: providers.map((p, i) => ({ id: p.id, enabled: p.enabled, order: i + 1 })) };
  await lemlistFetch(`/v2/enrichments/waterfalls/${enc(id)}`, { method: "PATCH", body: JSON.stringify(body) });
}

export async function resetWaterfall(id: "default_email" | "default_phone"): Promise<void> {
  await lemlistFetch(`/v2/enrichments/waterfalls/${id}/reset`, { method: "PUT" });
}

/* ---------------------------------------------------------------- contact sourcing */

export type SourcingRun = {
  runId: string;
  companyId: string;
  status: "pending" | "running" | "completed" | "failed";
  reasoning: string | null;
  error: string | null;
  contacts: { leadId: string; role: string; fitScore: number | null; reasoning: string | null; name: string; title: string | null; linkedinUrl: string | null; country: string | null }[];
};

export async function startSourcing(companyIds: string[], overwrite = false): Promise<{ started: { companyId: string; runId: string; status: string }[]; errors: { companyId: string; message: string }[] }> {
  if (!companyIds.length) throw new LemlistError("Pick at least one account.", 400);
  const r = await lemlistFetch<{ results?: { companyId: string; runId: string; status: string }[]; errors?: { companyId: string; message: string }[] }>("/contact-sourcing", {
    method: "POST",
    body: JSON.stringify({ companyIds, ...(overwrite ? { overwrite: true } : {}) }),
  });
  return { started: r?.results ?? [], errors: r?.errors ?? [] };
}

export async function getSourcing(opts: { runId?: string; companyId?: string }): Promise<SourcingRun | null> {
  const q = opts.runId ? `runId=${enc(opts.runId)}` : `companyId=${enc(opts.companyId ?? "")}`;
  try {
    const r = await lemlistFetch<{
      runId: string;
      companyId: string;
      status: SourcingRun["status"];
      reasoning?: string;
      error?: string;
      contacts?: { leadId: string; role: string; fitScore?: number; reasoning?: string; fullName?: string; jobTitle?: string; linkedinUrl?: string; country?: string }[];
    }>(`/contact-sourcing?${q}`);
    return {
      runId: r.runId,
      companyId: r.companyId,
      status: r.status,
      reasoning: r.reasoning ?? null,
      error: r.error ?? null,
      contacts: (r.contacts ?? []).map((c) => ({ leadId: c.leadId, role: c.role, fitScore: c.fitScore ?? null, reasoning: c.reasoning ?? null, name: c.fullName ?? "", title: c.jobTitle ?? null, linkedinUrl: c.linkedinUrl ?? null, country: c.country ?? null })),
    };
  } catch (e) {
    if (e instanceof LemlistError && e.status === 404) return null;
    throw e;
  }
}

/** Turns one sourcing recommendation into a lemlist contact on that account. */
export async function addSourcedContact(leadId: string, companyId: string, opts: { listId?: string; findEmail?: boolean } = {}): Promise<void> {
  await lemlistFetch("/contact-sourcing/contacts", { method: "POST", body: JSON.stringify({ leadId, companyId, ...(opts.listId ? { listId: opts.listId } : {}), ...(opts.findEmail ? { findEmail: true } : {}) }) });
}

/* ---------------------------------------------------------------- signal agents */

export type SignalAgent = { id: string; name: string; type: string; status: string | null; emoji: string | null; processing: string | null; campaignId: string | null; signalsCount: number | null };
type RawAgent = { _id: string; name: string; type: string; status?: string; emoji?: string; signalProcessingType?: string; campaignId?: string; signalsCount?: number };
const toAgent = (a: RawAgent): SignalAgent => ({ id: a._id, name: a.name, type: a.type, status: a.status ?? null, emoji: a.emoji ?? null, processing: a.signalProcessingType ?? null, campaignId: a.campaignId ?? null, signalsCount: a.signalsCount ?? null });

export async function listAgents(page = 1): Promise<SignalAgent[]> {
  const r = await lemlistFetch<{ data?: RawAgent[] }>(`/watchlist?page=${page}&limit=100`);
  return (r?.data ?? []).map(toAgent);
}

export async function listSignalTypes(): Promise<{ type: string; name: string; description: string | null }[]> {
  const r = await lemlistFetch<{ data?: { type: string; title?: string; description?: string }[] }>("/watchlist/library");
  return (r?.data ?? []).map((t) => ({ type: t.type, name: t.title ?? t.type, description: t.description ?? null }));
}

export async function getAgentFilters(type: string): Promise<Record<string, unknown>> {
  const r = await lemlistFetch<{ data?: Record<string, unknown> }>(`/watchlist/filters?type=${enc(type)}`);
  return r?.data ?? {};
}

export async function filterValues(filterId: string, search?: string): Promise<string[]> {
  const r = await lemlistFetch<{ data?: { results?: string[] } }>(`/watchlist/filter-values?filterId=${enc(filterId)}${search ? `&query=${enc(search)}` : ""}`);
  return r?.data?.results ?? [];
}

export type AgentInput = { name: string; type: string; filters?: DbFilter[]; processing?: "manual" | "create_opportunity" | "push_to_campaign"; campaignId?: string; personaId?: string; activate?: boolean; emoji?: string };

export async function createAgent(a: AgentInput): Promise<SignalAgent> {
  if (!a.name.trim()) throw new LemlistError("Name the signal agent.", 400);
  if (a.processing === "push_to_campaign" && !a.campaignId) throw new LemlistError("Pick the campaign signals are pushed to.", 400);
  const body = {
    name: a.name.trim(),
    type: a.type,
    ...(a.filters?.length ? { filters: cleanFilters(a.filters) } : {}),
    ...(a.processing ? { signalProcessingType: a.processing } : {}),
    ...(a.campaignId ? { campaignId: a.campaignId } : {}),
    ...(a.personaId ? { personaId: a.personaId } : {}),
    ...(a.emoji ? { emoji: a.emoji } : {}),
    ...(a.activate !== undefined ? { activate: a.activate } : {}),
  };
  const r = await lemlistFetch<{ data?: RawAgent } & Partial<RawAgent>>("/watchlist", { method: "POST", body: JSON.stringify(body) });
  const raw = r?.data ?? (r?._id ? (r as RawAgent) : null);
  return raw ? toAgent(raw) : { id: "", name: a.name.trim(), type: a.type, status: null, emoji: null, processing: a.processing ?? null, campaignId: a.campaignId ?? null, signalsCount: null };
}

export async function updateAgent(id: string, p: { name?: string; filters?: DbFilter[]; processing?: AgentInput["processing"]; activate?: boolean }): Promise<void> {
  const body = {
    watchListId: id,
    ...(p.name ? { name: p.name.trim() } : {}),
    ...(p.filters ? { filters: cleanFilters(p.filters) } : {}),
    ...(p.processing ? { signalProcessingType: p.processing } : {}),
    ...(p.activate !== undefined ? { activate: p.activate } : {}),
  };
  await lemlistFetch("/watchlist", { method: "PATCH", body: JSON.stringify(body) });
}

export async function deleteAgent(id: string): Promise<void> {
  await lemlistFetch(`/watchlist?watchListId=${enc(id)}`, { method: "DELETE" });
}

export async function agentHistory(id: string): Promise<{ id: string; name: string; startDate: string | null; endDate: string | null }[]> {
  const r = await lemlistFetch<{ data?: { _id: string; name: string; startDate?: string; endDate?: string }[] }>(`/watchlist/history?watchListId=${enc(id)}&limit=20`);
  return (r?.data ?? []).map((h) => ({ id: h._id, name: h.name, startDate: h.startDate ?? null, endDate: h.endDate ?? null }));
}

export type Signal = { id: string; agentId: string; agentName: string | null; type: string; status: string | null; receivedAt: string | null; title: string | null; who: string | null; company: string | null; url: string | null };

export async function listSignals(f: { agentId?: string; status?: string; page?: number } = {}): Promise<Signal[]> {
  const q = new URLSearchParams({ page: String(f.page ?? 1), limit: "50", sortBy: "receivedAt", sortOrder: "desc" });
  if (f.agentId) q.set("watchListId", f.agentId);
  if (f.status) q.set("status", f.status);
  type Raw = {
    _id: string;
    watchListId?: string;
    watchListName?: string;
    type?: string;
    status?: string;
    receivedAt?: string;
    createdAt?: string;
    contact?: { firstName?: string; lastName?: string; jobTitle?: string; linkedinUrl?: string };
    company?: { name?: string; domain?: string };
    signalData?: Record<string, unknown>;
  };
  const r = await lemlistFetch<{ data?: Raw[] }>(`/watchlist/signals?${q}`);
  const pick = (d: Record<string, unknown> | undefined, keys: string[]) => keys.map((k) => d?.[k]).find((v) => typeof v === "string" && v) as string | undefined;
  return (r?.data ?? []).map((s) => ({
    id: s._id,
    agentId: s.watchListId ?? "",
    agentName: s.watchListName ?? null,
    type: s.type ?? "",
    status: s.status ?? null,
    receivedAt: s.receivedAt ?? s.createdAt ?? null,
    // signalData carries type-specific fields; show the most telling one available.
    title: pick(s.signalData, ["customSignalTitle", "jobTitle", "websiteVisited", "linkedinKeywordsMentionContent", "linkedinPeopleProfilePostContent", "linkedinCompanyProfilePostContent", "previousCompany"]) ?? null,
    who: [s.contact?.firstName, s.contact?.lastName].filter(Boolean).join(" ") || null,
    company: s.company?.name ?? s.company?.domain ?? null,
    url: pick(s.signalData, ["jobUrl", "linkedinPeopleProfilePostUrl", "linkedinCompanyProfilePostUrl", "linkedinKeywordsPostUrl"]) ?? s.contact?.linkedinUrl ?? null,
  }));
}

export async function markSignals(ids: string[], status: "handled" | "ignored", reason?: string): Promise<number> {
  if (!ids.length) throw new LemlistError("Pick at least one signal.", 400);
  const r = await lemlistFetch<{ data?: { updatedCount?: number } }>("/watchlist/signals", { method: "PUT", body: JSON.stringify({ signalIds: ids, status, ...(reason ? { reason } : {}) }) });
  return r?.data?.updatedCount ?? 0;
}

/** Feeds a signal from another tool into an external-signal agent. May spend credits. */
export async function pushExternalSignal(agentId: string, s: { contact: { linkedinUrl: string; email?: string; firstName?: string; lastName?: string }; company: { domain: string; name: string; linkedinUrl?: string } }): Promise<{ status: string; reason: string | null; creditsConsumed: number }> {
  if (!s.contact.linkedinUrl || !s.company.domain || !s.company.name) throw new LemlistError("A signal needs the person's LinkedIn URL and the company's name and domain.", 400);
  const r = await lemlistFetch<{ status: string; reason?: string; creditsConsumed?: number }>(`/watchlist/${enc(agentId)}/external-signals`, { method: "POST", body: JSON.stringify(s) });
  return { status: r.status, reason: r.reason ?? null, creditsConsumed: r.creditsConsumed ?? 0 };
}

/** Points an agent at CRM lists to monitor. */
export async function monitorCrmLists(agentId: string, crmListIds: string[]): Promise<void> {
  await lemlistFetch("/watchlist/crm-lists", { method: "POST", body: JSON.stringify({ watchListId: agentId, crmListIds }) });
}

/** Adds or removes an agent as a campaign trigger; returns the campaign's full trigger list after
 *  the change (no endpoint reads it otherwise). */
export async function setCampaignTrigger(campaignId: string, agentId: string, on: boolean): Promise<string[]> {
  const r = on
    ? await lemlistFetch<{ data?: { watchListIds?: string[] } }>(`/campaigns/${enc(campaignId)}/triggers/watch-lists`, { method: "POST", body: JSON.stringify({ watchListId: agentId }) })
    : await lemlistFetch<{ data?: { watchListIds?: string[] } }>(`/campaigns/${enc(campaignId)}/triggers/watch-lists/${enc(agentId)}`, { method: "DELETE" });
  return r?.data?.watchListIds ?? [];
}

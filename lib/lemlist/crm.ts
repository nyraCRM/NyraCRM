/* lemlist's own CRM: contacts, companies, lists, notes, custom fields, CRM-sync logs and filters
   (Phase 7 of docs/lemlist-parity.md). No automatic sync with this app's leads/accounts — records
   are read here and copied across only on an explicit action (see docs/lemlist-parity.md,
   "Phase 7 default"). From the specs on developer.lemlist.com (crawled 2026-10-24):
   - POST /contacts and POST /companies upsert (match on email/LinkedIn, or domain); default
     strategy overwriteIgnoreEmpty; creating needs the key user's "Create contacts" permission.
   - Deleting cascades to leads, conversations and activities in lemlist (not the external CRM).
   - Merge folds up to 10 records into the survivor and stops at the first failure.
   - crm/create and crm/search-and-connect push to the team's connected HubSpot/Salesforce/
     Pipedrive asynchronously; outcomes land on each record's crmSync block.
   - Custom field names are what POST /contacts|/companies take as keys. */
import { lemlistFetch, lemlistFetchText, LemlistError } from "./client";

const enc = encodeURIComponent;

export type CrmSync = { provider: string; recordId: string | null; state: string | null; error: string | null } | null;
const toSync = (c: { provider?: string; crmRecordId?: string; searching?: boolean; notFoundAt?: string; errors?: { reason?: string; type?: string }[] } | undefined): CrmSync =>
  c?.provider
    ? {
        provider: c.provider,
        recordId: c.crmRecordId ?? null,
        state: c.searching ? "searching" : c.crmRecordId ? "synced" : c.notFoundAt ? "not found" : (c.errors ?? []).length ? "error" : "not synced",
        error: (c.errors ?? [])[0]?.reason ?? (c.errors ?? [])[0]?.type ?? null,
      }
    : null;

/* ---------------------------------------------------------------- contacts */

export type LContact = {
  id: string;
  name: string | null;
  email: string | null;
  linkedinUrl: string | null;
  fields: Record<string, string>;
  ownerId: string | null;
  companyId: string | null;
  unsubscribed: boolean;
  campaigns: { campaignId: string; leadId: string; leadState: string | null }[];
  crm: CrmSync;
  createdAt: string | null;
};

type RawContact = {
  _id: string;
  fullName?: string;
  email?: string;
  linkedinUrl?: string;
  fields?: Record<string, unknown>;
  ownerId?: string;
  companyId?: string;
  unsubscribed?: boolean;
  campaigns?: { campaignId: string; leadId: string; leadState?: string }[];
  crmSync?: Parameters<typeof toSync>[0];
  createdAt?: string;
};

const flat = (o: Record<string, unknown> | undefined) =>
  Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => ["string", "number", "boolean"].includes(typeof v)).map(([k, v]) => [k, String(v)]));

const toContact = (c: RawContact): LContact => ({
  id: c._id,
  name: c.fullName ?? ([c.fields?.firstName, c.fields?.lastName].filter(Boolean).join(" ") || null),
  email: c.email ?? null,
  linkedinUrl: c.linkedinUrl ?? null,
  fields: flat(c.fields),
  ownerId: c.ownerId ?? null,
  companyId: c.companyId ?? (typeof c.fields?.companyId === "string" ? (c.fields.companyId as string) : null),
  unsubscribed: Boolean(c.unsubscribed),
  campaigns: (c.campaigns ?? []).map((x) => ({ campaignId: x.campaignId, leadId: x.leadId, leadState: x.leadState ?? null })),
  crm: toSync(c.crmSync),
  createdAt: c.createdAt ?? null,
});

export async function searchContacts(f: { search?: string; listId?: string; companyId?: string; notInAnyCampaign?: boolean; offset?: number; limit?: number }): Promise<{ contacts: LContact[]; total: number }> {
  const q = new URLSearchParams({ limit: String(Math.min(f.limit ?? 50, 500)), offset: String(f.offset ?? 0) });
  if (f.search && f.search.trim().length >= 2) q.set("search", f.search.trim());
  if (f.listId) q.set("listId", f.listId);
  if (f.companyId) q.set("companyId", f.companyId);
  if (f.notInAnyCampaign) q.set("notInAnyCampaign", "true");
  const res = await lemlistFetch<{ data?: RawContact[]; total?: number } | RawContact[]>(`/contacts?${q}`);
  const rows = Array.isArray(res) ? res : (res?.data ?? []);
  return { contacts: rows.map(toContact), total: Array.isArray(res) ? rows.length : (res?.total ?? rows.length) };
}

export async function getContact(idOrEmail: string): Promise<LContact> {
  return toContact(await lemlistFetch<RawContact>(`/contacts/${enc(idOrEmail)}`));
}

export async function getContactsByIds(idsOrEmails: string[]): Promise<LContact[]> {
  if (!idsOrEmails.length) return [];
  const res = await lemlistFetch<RawContact[] | { data?: RawContact[] }>(`/contacts?idsOrEmails=${enc(idsOrEmails.slice(0, 100).join(","))}`);
  return (Array.isArray(res) ? res : (res?.data ?? [])).map(toContact);
}

export type ContactInput = { email?: string; firstName?: string; lastName?: string; jobTitle?: string; phone?: string; linkedinUrl?: string; companyName?: string; companyDomain?: string; contactId?: string; [field: string]: string | undefined };

/** Creates or updates a lemlist contact. `fillEmptyOnly` never overwrites what lemlist holds. */
export async function upsertContact(input: ContactInput, strategy: "overwriteIgnoreEmpty" | "overwrite" | "fillEmptyOnly" = "fillEmptyOnly"): Promise<{ id: string; created: boolean }> {
  const body = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v !== ""));
  if (!body.email && !body.linkedinUrl && !body.contactId) throw new LemlistError("A lemlist contact needs an email or a LinkedIn URL.", 400);
  const r = await lemlistFetch<{ data?: { _id?: string; created?: boolean } }>(`/contacts?updateStrategy=${strategy}`, { method: "POST", body: JSON.stringify(body) });
  return { id: r?.data?._id ?? "", created: Boolean(r?.data?.created) };
}

export async function deleteContact(idOrEmail: string): Promise<void> {
  await lemlistFetch(`/contacts/${enc(idOrEmail)}`, { method: "DELETE" });
}

export async function mergeContacts(primaryId: string, secondaryIds: string[]): Promise<{ mergedIds: string[]; remainingIds: string[] }> {
  const others = secondaryIds.filter((id) => id !== primaryId);
  if (!others.length) throw new LemlistError("Pick at least one other contact to merge in.", 400);
  if (others.length > 9) throw new LemlistError("Merge up to 10 contacts at a time.", 400);
  const r = await lemlistFetch<{ mergedIds?: string[]; remainingIds?: string[] }>("/contacts/merge", { method: "POST", body: JSON.stringify({ primaryId, secondaryIds: others }) });
  return { mergedIds: r?.mergedIds ?? [], remainingIds: r?.remainingIds ?? [] };
}

export type Note = { id: string; text: string; userId: string | null; createdAt: string | null };
const toNote = (n: { _id: string; note?: string; userId?: string; createdAt?: string }): Note => ({ id: n._id, text: n.note ?? "", userId: n.userId ?? null, createdAt: n.createdAt ?? null });

export async function listContactNotes(idOrEmail: string): Promise<Note[]> {
  const r = await lemlistFetch<{ data?: { _id: string; note?: string; userId?: string; createdAt?: string }[] }>(`/contacts/${enc(idOrEmail)}/notes?limit=50&sortBy=createdAt&sortOrder=desc`);
  return (r?.data ?? []).map(toNote);
}

export async function addContactNote(idOrEmail: string, note: string): Promise<void> {
  if (!note.trim()) throw new LemlistError("Write the note first.", 400);
  await lemlistFetch(`/contacts/${enc(idOrEmail)}/notes`, { method: "POST", body: JSON.stringify({ note: note.trim() }) });
}

/* ---------------------------------------------------------------- companies */

export type LCompany = { id: string; name: string | null; domain: string | null; linkedinUrl: string | null; fields: Record<string, string>; ownerId: string | null; crm: CrmSync; createdAt: string | null };
type RawCompany = { _id: string; domain?: string; linkedinUrl?: string; fields?: Record<string, unknown>; ownerId?: string; crmSync?: Parameters<typeof toSync>[0]; createdAt?: string };
const toCompany = (c: RawCompany): LCompany => ({
  id: c._id,
  name: (c.fields?.name as string) ?? null,
  domain: c.domain ?? null,
  linkedinUrl: c.linkedinUrl ?? null,
  fields: flat(c.fields),
  ownerId: c.ownerId ?? null,
  crm: toSync(c.crmSync),
  createdAt: c.createdAt ?? null,
});

export async function searchCompanies(f: { search?: string; listId?: string; offset?: number; limit?: number }): Promise<{ companies: LCompany[]; total: number }> {
  const q = new URLSearchParams({ limit: String(Math.min(f.limit ?? 50, 500)), offset: String(f.offset ?? 0) });
  if (f.search?.trim()) q.set("search", f.search.trim());
  if (f.listId) q.set("listId", f.listId);
  const r = await lemlistFetch<{ data?: RawCompany[]; total?: number }>(`/companies?${q}`);
  return { companies: (r?.data ?? []).map(toCompany), total: r?.total ?? 0 };
}

export async function getCompany(id: string): Promise<LCompany> {
  return toCompany(await lemlistFetch<RawCompany>(`/companies/${enc(id)}`));
}

export type CompanyInput = { name?: string; domain?: string; linkedinUrl?: string; industry?: string; location?: string; size?: string; description?: string; companyId?: string };

export async function upsertCompany(input: CompanyInput, strategy: "overwriteIgnoreEmpty" | "overwrite" | "fillEmptyOnly" = "fillEmptyOnly"): Promise<{ id: string; created: boolean }> {
  const body = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v !== ""));
  if (!body.domain && !body.name && !body.linkedinUrl && !body.companyId) throw new LemlistError("A lemlist company needs a name, domain or LinkedIn URL.", 400);
  const r = await lemlistFetch<{ data?: { _id?: string; created?: boolean } }>(`/companies?updateStrategy=${strategy}`, { method: "POST", body: JSON.stringify(body) });
  return { id: r?.data?._id ?? "", created: Boolean(r?.data?.created) };
}

/** Refuses while contacts are attached unless `force` (which detaches them first). */
export async function deleteCompany(id: string, force = false): Promise<{ unlinkedContacts: number }> {
  const r = await lemlistFetch<{ unlinkedContacts?: number }>(`/companies/${enc(id)}${force ? "?force=true" : ""}`, { method: "DELETE" });
  return { unlinkedContacts: r?.unlinkedContacts ?? 0 };
}

export async function mergeCompanies(primaryId: string, secondaryIds: string[]): Promise<{ mergedIds: string[]; remainingIds: string[] }> {
  const others = secondaryIds.filter((id) => id !== primaryId);
  if (!others.length) throw new LemlistError("Pick at least one other company to merge in.", 400);
  if (others.length > 9) throw new LemlistError("Merge up to 10 companies at a time.", 400);
  const r = await lemlistFetch<{ mergedIds?: string[]; remainingIds?: string[] }>("/companies/merge", { method: "POST", body: JSON.stringify({ primaryId, secondaryIds: others }) });
  return { mergedIds: r?.mergedIds ?? [], remainingIds: r?.remainingIds ?? [] };
}

export async function listCompanyNotes(id: string): Promise<Note[]> {
  const r = await lemlistFetch<{ data?: { _id: string; note?: string; userId?: string; createdAt?: string }[] }>(`/companies/${enc(id)}/notes?limit=50&sortBy=createdAt&sortOrder=desc`);
  return (r?.data ?? []).map(toNote);
}

export async function addCompanyNote(id: string, note: string): Promise<void> {
  if (!note.trim()) throw new LemlistError("Write the note first.", 400);
  await lemlistFetch(`/companies/${enc(id)}/notes`, { method: "POST", body: JSON.stringify({ note: note.trim() }) });
}

/* ---------------------------------------------------------------- lists */

export type CrmList = { id: string; name: string; dynamic: boolean };
type Entity = "contacts" | "companies";

export async function listLists(entity: Entity): Promise<CrmList[]> {
  const r = await lemlistFetch<{ _id: string; name: string; dynamic?: boolean }[] | null>(`/${entity}/lists`);
  return (r ?? []).map((l) => ({ id: l._id, name: l.name, dynamic: Boolean(l.dynamic) }));
}

export async function createList(entity: Entity, name: string): Promise<CrmList> {
  if (!name.trim()) throw new LemlistError("Name the list.", 400);
  const r = await lemlistFetch<{ list?: { id: string; name: string } }>(`/${entity}/lists`, { method: "POST", body: JSON.stringify({ name: name.trim() }) });
  return { id: r?.list?.id ?? "", name: r?.list?.name ?? name.trim(), dynamic: false };
}

/** Adds (or with `remove`, removes) records on a static list. */
export async function setListMembers(entity: Entity, listId: string, ids: string[], remove = false): Promise<{ added: number; removed: number }> {
  if (!ids.length) throw new LemlistError("Pick at least one record.", 400);
  const key = entity === "contacts" ? "contactIds" : "companyIds";
  const r = await lemlistFetch<{ addedCount?: number; removedCount?: number }>(`/${entity}/lists/${enc(listId)}/entities${remove ? "?action=remove" : ""}`, {
    method: "POST",
    body: JSON.stringify({ [key]: ids }),
  });
  return { added: r?.addedCount ?? 0, removed: r?.removedCount ?? 0 };
}

/** CSV of a list's contacts or companies, as lemlist exports it. */
export async function exportList(listId: string, entity: "contact" | "company"): Promise<string> {
  return lemlistFetchText(`/contacts/export?listId=${enc(listId)}&entity=${entity}`);
}

/* ---------------------------------------------------------------- external CRM push */

export type PushResult = { linked: number; queued: number; notSearchable: number; inProgress: number; notFound: string[] };

/** Pushes contacts/companies to the team's connected HubSpot, Salesforce or Pipedrive: `create`
 *  links or creates; `connect` only links what it finds. Asynchronous on lemlist's side. */
export async function pushToExternalCrm(entity: Entity, mode: "create" | "connect", target: { ids?: string[]; listId?: string }, asLead = false): Promise<PushResult> {
  const idsKey = entity === "contacts" ? "idsOrEmails" : "idsOrDomains";
  if (!target.listId && !target.ids?.length) throw new LemlistError("Pick records or a list to push.", 400);
  const body = { ...(target.listId ? { listId: target.listId } : { [idsKey]: target.ids }), ...(entity === "contacts" && mode === "create" && asLead ? { asLead: true } : {}) };
  const r = await lemlistFetch<{ data?: { alreadyLinked?: number; toCreate?: number; toSearch?: number; notSearchable?: number; alreadyInProgress?: number; notFound?: string[] } }>(
    `/${entity}/crm/${mode === "create" ? "create" : "search-and-connect"}`,
    { method: "POST", body: JSON.stringify(body) }
  );
  const d = r?.data ?? {};
  return { linked: d.alreadyLinked ?? 0, queued: d.toCreate ?? d.toSearch ?? 0, notSearchable: d.notSearchable ?? 0, inProgress: d.alreadyInProgress ?? 0, notFound: d.notFound ?? [] };
}

export type CrmLog = { id: string; at: string | null; crm: string; direction: string; label: string; category: string | null; state: string; error: string | null };

export async function listCrmLogs(f: { contactId?: string; companyId?: string; page?: number } = {}): Promise<{ logs: CrmLog[]; hasMore: boolean }> {
  const q = new URLSearchParams({ page: String(f.page ?? 1), limit: "50" });
  if (f.contactId) q.set("contactId", f.contactId);
  if (f.companyId) q.set("companyId", f.companyId);
  const r = await lemlistFetch<{ data?: { _id: string; createdAt?: string; crm: string; direction: string; label: string; category?: string; state: string; error?: { message?: string } }[]; hasMore?: boolean }>(`/v2/crm/logs?${q}`);
  return {
    hasMore: Boolean(r?.hasMore),
    logs: (r?.data ?? []).map((l) => ({ id: l._id, at: l.createdAt ?? null, crm: l.crm, direction: l.direction, label: l.label, category: l.category ?? null, state: l.state, error: l.error?.message ?? null })),
  };
}

export async function listCrmFilters(type: "lead" | "contact" | "report" = "contact"): Promise<{ id: string; name: string }[]> {
  const r = await lemlistFetch<{ id: string | number; name: string }[] | null>(`/crm/filters?type=${type}`);
  return (r ?? []).map((f) => ({ id: String(f.id), name: f.name }));
}

export async function listCrmUsers(): Promise<{ userId: string; crm: string }[]> {
  return (await lemlistFetch<{ userId: string; crm: string }[] | null>("/team/crmUsers")) ?? [];
}

/** Links a campaign to a filter of the connected CRM and imports its records as leads, now and as
 *  the filter picks up more. A campaign can be linked once; changing it happens in lemlist. */
export async function importCrmFilterIntoCampaign(campaignId: string, filterId: string, filterType: "lead" | "contact" | "report" = "contact"): Promise<void> {
  await lemlistFetch(`/campaigns/${enc(campaignId)}/leads/import`, { method: "POST", body: JSON.stringify({ filterId, filterType, deduplicate: true }) });
}

/* ---------------------------------------------------------------- custom fields */

export const FIELD_TYPES = ["text", "multilineText", "number", "date", "select", "boolean", "phone", "user", "url"] as const;
export type LField = { name: string; label: string; type: string; source: string; crmField: string | null; options: string[] };

export async function listFields(entity?: "contact" | "company"): Promise<{ contact: LField[]; company: LField[] }> {
  const r = await lemlistFetch<{ data?: { contact?: Partial<LField>[]; company?: Partial<LField>[] } }>(`/fields${entity ? `?entity=${entity}` : ""}`);
  const map = (xs?: Partial<LField>[]) => (xs ?? []).map((f) => ({ name: f.name ?? "", label: f.label ?? f.name ?? "", type: f.type ?? "text", source: f.source ?? "custom", crmField: f.crmField ?? null, options: (f.options ?? []).map(String) }));
  return { contact: map(r?.data?.contact), company: map(r?.data?.company) };
}

const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

export async function saveField(f: { entity: "contact" | "company"; name: string; label?: string; type: (typeof FIELD_TYPES)[number]; options?: string[] }): Promise<{ created: boolean }> {
  if (!FIELD_NAME.test(f.name)) throw new LemlistError("Field names start with a letter and use letters, digits and underscores.", 400);
  const body = { entity: f.entity, name: f.name, type: f.type, ...(f.label ? { label: f.label } : {}), ...(f.type === "select" && f.options?.length ? { upsertOptions: f.options } : {}) };
  const r = await lemlistFetch<{ data?: { created?: boolean } }>("/fields", { method: "POST", body: JSON.stringify(body) });
  return { created: Boolean(r?.data?.created) };
}

export async function deleteField(entity: "contact" | "company", name: string): Promise<void> {
  await lemlistFetch(`/fields/${entity}/${enc(name)}`, { method: "DELETE" });
}

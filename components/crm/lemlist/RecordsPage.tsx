/* Server-rendered body of the Lemlist contacts and companies pages (Phase 7 of
   docs/lemlist-parity.md). Lemlist keeps its own people and companies; these pages read them and
   offer explicit actions (lists, notes, pushes to the connected CRM, copies into this CRM).
   Nothing syncs on its own. */
import Link from "next/link";
import { Icon, LemlistMark, LEMLIST_URL } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import { RecordsTable } from "@/components/crm/lemlist/CrmViews";
import { getCurrentUser } from "@/lib/auth/dal";
import { atLeast } from "@/lib/auth/rbac";
import { lemlistConfigured } from "@/lib/lemlist/client";
import { lemlistMessage } from "@/lib/lemlist/campaigns";
import { searchContacts, searchCompanies, listLists } from "@/lib/lemlist/crm";

export type SP = { q?: string; list?: string; offset?: string; orphans?: string };

export async function LemlistRecordsPage({ entity, sp }: { entity: "contacts" | "companies"; sp: SP }) {
  const tabs = (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      <Link href="/o/lemlist" className={"pillbtn" + (entity === "contacts" ? " dark" : "")}>Contacts</Link>
      <Link href="/o/lemlist/companies" className={"pillbtn" + (entity === "companies" ? " dark" : "")}>Companies</Link>
      <Link href="/o/lemlist/fields" className="pillbtn">Fields</Link>
    </div>
  );
  if (!lemlistConfigured()) return <Hero eyebrow={<>Lemlist <Sep /> CRM</>} lead="Lemlist CRM," res="not connected." />;
  const me = await getCurrentUser().catch(() => null);
  const roles = { canEdit: Boolean(me && atLeast(me.role, "Member")), canManage: Boolean(me && atLeast(me.role, "Manager")), isAdmin: Boolean(me && atLeast(me.role, "Admin")) };
  const offset = Math.max(0, Number(sp.offset) || 0);
  const [res, lists] = await Promise.all([
    (entity === "contacts"
      ? searchContacts({ search: sp.q, listId: sp.list, notInAnyCampaign: sp.orphans === "1", offset, limit: 50 }).then((r) => ({ rows: r.contacts, total: r.total }))
      : searchCompanies({ search: sp.q, listId: sp.list, offset, limit: 50 }).then((r) => ({ rows: r.companies, total: r.total }))
    ).then((v) => ({ ok: true as const, v })).catch((e: unknown) => ({ ok: false as const, error: lemlistMessage(e) })),
    listLists(entity).catch(() => []),
  ]);
  const qs = (patch: Partial<SP>) => {
    const q = new URLSearchParams(Object.entries({ q: sp.q ?? "", list: sp.list ?? "", orphans: sp.orphans ?? "", ...patch }).filter(([, v]) => v) as [string, string][]);
    return `?${q}`;
  };
  return (
    <>
      <Hero
        eyebrow={<>Lemlist <Sep /> {entity}</>}
        lead={entity === "contacts" ? "Lemlist's people," : "Lemlist's companies,"}
        res="side by side with yours."
        stats="Read from lemlist's own CRM. Copying into this CRM, pushing to HubSpot/Salesforce/Pipedrive and list changes only happen when you click."
        actions={<a className="pillbtn" href={LEMLIST_URL} target="_blank" rel="noopener"><LemlistMark size={14} />Open in Lemlist</a>}
      />
      <div style={{ height: 12 }} />
      {tabs}
      <div className="card" style={{ marginTop: 12 }}>
        <form style={{ padding: "12px 18px", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input name="q" defaultValue={sp.q} placeholder={entity === "contacts" ? "Search people (2+ letters)" : "Search companies"} aria-label="Search" style={{ flex: 1, minWidth: 200, padding: "8px 10px", border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--card)", color: "var(--text)" }} />
          {sp.list && <input type="hidden" name="list" value={sp.list} />}
          <button type="submit" className="pillbtn">Search</button>
          {entity === "contacts" && <Link href={qs({ orphans: sp.orphans === "1" ? "" : "1", offset: "" })} className={"pillbtn" + (sp.orphans === "1" ? " dark" : "")}>Not in any campaign</Link>}
        </form>
        {lists.length > 0 && (
          <div style={{ padding: "0 18px 10px", display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <Link href={qs({ list: "", offset: "" })} className={"pillbtn" + (!sp.list ? " dark" : "")}>All</Link>
            {lists.map((l) => <Link key={l.id} href={qs({ list: l.id, offset: "" })} className={"pillbtn" + (sp.list === l.id ? " dark" : "")}>{l.name}{l.dynamic ? " ⟳" : ""}</Link>)}
            {sp.list && roles.isAdmin && <a className="pillbtn" href={`/api/lemlist/lists?listId=${sp.list}&entity=${entity === "contacts" ? "contact" : "company"}`}><Icon name="download" />Export list</a>}
          </div>
        )}
        <div style={{ padding: "0 18px 14px" }}>
          {res.ok ? (
            <>
              <div style={{ fontSize: 12, color: "var(--t55)" }}>{res.v.total} {entity}</div>
              <RecordsTable entity={entity} rows={res.v.rows} lists={lists} roles={roles} />
              <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                {offset > 0 && <Link className="pillbtn" href={qs({ offset: String(Math.max(0, offset - 50)) })}>Previous</Link>}
                {offset + 50 < res.v.total && <Link className="pillbtn" href={qs({ offset: String(offset + 50) })}>Next</Link>}
              </div>
            </>
          ) : (
            <div className="note"><Icon name="sparkles" /><span>{res.error}</span></div>
          )}
        </div>
      </div>
      <div style={{ height: 24 }} />
    </>
  );
}


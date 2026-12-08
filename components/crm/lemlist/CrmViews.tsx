"use client";
/* Lemlist CRM screens (Phase 7 of docs/lemlist-parity.md): contacts and companies with selection
   for lists, external-CRM push and merge; a detail panel per record with notes, campaigns and the
   CRM sync log; custom fields; and the explicit copy buttons between this CRM and lemlist.
   Server actions: app/o/lemlist/actions.ts. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { Icon } from "../icons";
import { Badge } from "../primitives";
import { Select } from "../Select";
import { Modal, Err, useAction, ConfirmButton, Card, Muted } from "./ui";
import {
  loadContact,
  loadCompany,
  addNote,
  createLeadFromContact,
  copyLeadToLemlist,
  newList,
  changeListMembers,
  pushToCrm,
  removeRecord,
  mergeRecords,
  saveCustomField,
  removeCustomField,
  type ContactDetail,
  type CompanyDetail,
} from "@/app/o/lemlist/actions";
import type { LContact, LCompany, CrmList, LField, Note, CrmLog } from "@/lib/lemlist/crm";
import type { Roles } from "./ui";
import { SourcingPanel } from "./Prospecting";

const syncColor: Record<string, string> = { synced: "#3DD680", searching: "#1A8AF6", error: "#EF4444", "not found": "#E6B800" };

function Notes({ notes, onAdd, canEdit }: { notes: Note[]; onAdd: (t: string) => void; canEdit: boolean }) {
  const [t, setT] = useState("");
  return (
    <div style={{ marginTop: 12 }}>
      <b style={{ fontSize: 12.5 }}>Notes</b>
      {notes.length === 0 && <Muted>No notes.</Muted>}
      {notes.map((n) => (
        <div key={n.id} style={{ fontSize: 12.5, padding: "6px 0", borderBottom: "1px solid var(--hair)" }}>
          <div style={{ whiteSpace: "pre-wrap" }}>{n.text}</div>
          <div style={{ fontSize: 11, color: "var(--t55)" }}>{n.createdAt ? new Date(n.createdAt).toLocaleString() : ""}</div>
        </div>
      ))}
      {canEdit && (
        <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
          <input aria-label="New note" placeholder="Add a note" value={t} onChange={(e) => setT(e.target.value)} style={{ flex: 1, padding: "7px 9px", border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--card)", color: "var(--text)" }} />
          <button type="button" className="pillbtn" disabled={!t.trim()} onClick={() => (onAdd(t), setT(""))}>Add</button>
        </div>
      )}
    </div>
  );
}

function Logs({ logs }: { logs: CrmLog[] }) {
  if (!logs.length) return null;
  return (
    <div style={{ marginTop: 12 }}>
      <b style={{ fontSize: 12.5 }}>CRM sync log</b>
      {logs.slice(0, 15).map((l) => (
        <div key={l.id} style={{ fontSize: 12, padding: "4px 0", display: "flex", gap: 6, flexWrap: "wrap" }}>
          <Badge txt={l.state} c={l.state === "done" ? "#3DD680" : l.state === "error" ? "#EF4444" : "#969696"} />
          <span>{l.direction === "lemlist_to_crm" ? "→" : "←"} {l.crm} · {l.label}</span>
          {l.error && <span style={{ color: "#EF4444" }}>{l.error}</span>}
          <span style={{ marginLeft: "auto", color: "var(--t55)" }}>{l.at ? new Date(l.at).toLocaleString() : ""}</span>
        </div>
      ))}
    </div>
  );
}

function ContactPanel({ id, roles, onClose }: { id: string; roles: Roles; onClose: () => void }) {
  const [d, setD] = useState<ContactDetail | null>(null);
  const [tick, setTick] = useState(0);
  const { pending, error, go } = useAction();
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    go(() => loadContact(id), setD);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, tick]);
  const c = d?.contact;
  return (
    <Modal title={c?.name ?? c?.email ?? "Lemlist contact"} sub={c?.email ?? id} icon="users" onClose={onClose} wide>
      <Err msg={error} />
      {note && <Muted>{note}</Muted>}
      {!d && pending && <Muted>Loading…</Muted>}
      {c && d && (
        <>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
            {c.unsubscribed && <Badge txt="unsubscribed" c="#EF4444" />}
            {c.crm && <Badge txt={`${c.crm.provider}: ${c.crm.state}`} c={syncColor[c.crm.state ?? ""] ?? "#969696"} />}
            {d.localLeadId ? (
              <Link href={`/o/leads/${d.localLeadId}`} className="pillbtn">Open CRM lead</Link>
            ) : (
              roles.canEdit && (
                <button type="button" className="pillbtn dark" disabled={pending} onClick={() => go(() => createLeadFromContact(c.id), (r) => (setNote(r.existed ? "A CRM lead with this email already existed." : "CRM lead created."), setTick((t) => t + 1)))}>
                  Create CRM lead
                </button>
              )
            )}
          </div>
          <div className="tablewrap">
            <table style={{ fontSize: 12.5 }}>
              <tbody>
                {Object.entries(c.fields).slice(0, 30).map(([k, v]) => (
                  <tr key={k}><td style={{ color: "var(--t55)", width: "35%" }}>{k}</td><td style={{ wordBreak: "break-word" }}>{v}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {roles.isAdmin && (
            <div style={{ marginTop: 14 }}>
              <ConfirmButton label="Delete in lemlist" title="Delete this lemlist contact?" body={<>Also deletes its leads in campaigns, inbox conversations and activity in lemlist. Your connected CRM isn&apos;t touched.</>} confirmLabel="Delete contact" danger run={() => removeRecord("contact", c.id)} after={onClose} />
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

function CompanyPanel({ id, roles, onClose }: { id: string; roles: Roles; onClose: () => void }) {
  const [d, setD] = useState<CompanyDetail | null>(null);
  const [tick, setTick] = useState(0);
  const { pending, error, go } = useAction();
  useEffect(() => {
    go(() => loadCompany(id), setD);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, tick]);
  const c = d?.company;
  return (
    <Modal title={c?.name ?? c?.domain ?? "Lemlist company"} sub={c?.domain ?? id} icon="building" onClose={onClose} wide>
      <Err msg={error} />
      {!d && pending && <Muted>Loading…</Muted>}
      {c && d && (
        <>
          {c.crm && <Badge txt={`${c.crm.provider}: ${c.crm.state}`} c={syncColor[c.crm.state ?? ""] ?? "#969696"} />}
          <div className="tablewrap" style={{ marginTop: 8 }}>
            <table style={{ fontSize: 12.5 }}>
              <tbody>
                {Object.entries(c.fields).slice(0, 25).map(([k, v]) => (
                  <tr key={k}><td style={{ color: "var(--t55)", width: "35%" }}>{k}</td><td style={{ wordBreak: "break-word" }}>{v}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ marginTop: 10, fontSize: 12.5 }}>
            <b>People ({d.contacts.length}):</b> {d.contacts.slice(0, 20).map((p) => p.name ?? p.email).join(", ") || "none"}
          </div>
          <Notes notes={d.notes} canEdit={roles.canEdit} onAdd={(t) => go(() => addNote("company", c.id, t), () => setTick((x) => x + 1))} />
          <SourcingPanel companyId={c.id} roles={roles} />
          <Logs logs={d.logs} />
          {roles.isAdmin && (
            <div style={{ marginTop: 14 }}>
              <ConfirmButton
                label="Delete in lemlist"
                title="Delete this lemlist company?"
                body={<>{d.contacts.length ? `Its ${d.contacts.length} contact(s) are detached first. ` : ""}Your connected CRM isn&apos;t touched.</>}
                confirmLabel="Delete company"
                danger
                run={() => removeRecord("company", c.id, d.contacts.length > 0)}
                after={onClose}
              />
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

/** Contacts or companies with multi-select actions. */
export function RecordsTable({ entity, rows, lists, roles }: { entity: "contacts" | "companies"; rows: (LContact | LCompany)[]; lists: CrmList[]; roles: Roles }) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [listId, setListId] = useState("");
  const [listName, setListName] = useState("");
  const [primary, setPrimary] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const { pending, error, go } = useAction();
  const ids = [...sel];
  const toggle = (id: string) => setSel((s) => (s.has(id) ? (s.delete(id), new Set(s)) : new Set(s).add(id)));
  const statics = lists.filter((l) => !l.dynamic);
  return (
    <>
      <Err msg={error} />
      {note && <Muted>{note}</Muted>}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", margin: "8px 0" }}>
        <span className="chip">{ids.length} selected</span>
        {roles.canEdit && (
          <>
            <Select size="sm" ariaLabel="List" value={listId} onChange={setListId} options={[{ value: "", label: "List…" }, ...statics.map((l) => ({ value: l.id, label: l.name }))]} />
            <button type="button" className="pillbtn" disabled={!ids.length || !listId || pending} onClick={() => go(() => changeListMembers(entity, listId, ids, false), (r) => setNote(`Added ${r.added}.`))}>Add to list</button>
            <button type="button" className="pillbtn" disabled={!ids.length || !listId || pending} onClick={() => go(() => changeListMembers(entity, listId, ids, true), (r) => setNote(`Removed ${r.removed}.`))}>Remove from list</button>
            <input aria-label="New list name" placeholder="New list" value={listName} onChange={(e) => setListName(e.target.value)} style={{ fontSize: 12, padding: "5px 8px", border: "1px solid var(--border)", borderRadius: "var(--r-sm)", background: "var(--card)", color: "var(--text)", width: 120 }} />
            <button type="button" className="pillbtn" disabled={!listName.trim() || pending} onClick={() => go(() => newList(entity, listName), () => (setListName(""), setNote("List created.")))}>Create list</button>
          </>
        )}
        {roles.canManage && (
          <>
            <ConfirmButton label="Create in CRM" disabled={!ids.length} title={`Push ${ids.length} to your connected CRM?`} body={<>Each record is searched in HubSpot/Salesforce/Pipedrive and linked, or created there if missing. Runs in the background in lemlist.</>} confirmLabel="Push" run={() => pushToCrm(entity, "create", { ids })} />
            <ConfirmButton label="Search & connect" disabled={!ids.length} title="Link to existing CRM records?" body={<>Links each record to a matching CRM record if one exists; never creates. Linked records then sync their mapped fields.</>} confirmLabel="Connect" run={() => pushToCrm(entity, "connect", { ids })} />
          </>
        )}
        {roles.isAdmin && ids.length > 1 && (
          <>
            <Select size="sm" ariaLabel="Keep" value={primary} onChange={setPrimary} options={[{ value: "", label: "Keep…" }, ...ids.map((id) => ({ value: id, label: (rows.find((r) => r.id === id) as LContact)?.name ?? (rows.find((r) => r.id === id) as LContact)?.email ?? id }))]} />
            <ConfirmButton
              label="Merge"
              disabled={!primary || ids.length > 10}
              title={`Merge ${ids.length - 1} into the one you keep?`}
              body={<>The kept record keeps its values and fills its gaps from the others, which are deleted; their campaigns, tasks, lists and conversations move over. Stops at the first failure.</>}
              confirmLabel="Merge"
              danger
              run={() => mergeRecords(entity, primary, ids.filter((x) => x !== primary))}
              after={() => setSel(new Set())}
            />
          </>
        )}
      </div>
      <div className="tablewrap">
        <table style={{ fontSize: 12.5 }}>
          <thead>
            <tr><th style={{ width: 30 }} /><th>{entity === "contacts" ? "Name" : "Company"}</th><th>{entity === "contacts" ? "Email" : "Domain"}</th><th>{entity === "contacts" ? "Campaigns" : "Owner"}</th><th>CRM</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const isC = entity === "contacts";
              const c = r as LContact;
              const co = r as LCompany;
              return (
                <tr key={r.id}>
                  <td><input type="checkbox" aria-label="Select" checked={sel.has(r.id)} onChange={() => toggle(r.id)} /></td>
                  <td>
                    <button type="button" onClick={() => setOpen(r.id)} style={{ background: "none", border: 0, padding: 0, cursor: "pointer", color: "var(--p)", font: "inherit", textAlign: "left" }}>
                      {(isC ? c.name : co.name) ?? (isC ? c.email : co.domain) ?? r.id}
                    </button>
                    {isC && c.unsubscribed && <> <Badge txt="unsub" c="#EF4444" /></>}
                  </td>
                  <td>{isC ? c.email : co.domain}</td>
                  <td>{isC ? c.campaigns.length : co.ownerId ?? "—"}</td>
                  <td>{r.crm ? <Badge txt={r.crm.state ?? "?"} c={syncColor[r.crm.state ?? ""] ?? "#969696"} /> : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {open && (entity === "contacts" ? <ContactPanel id={open} roles={roles} onClose={() => setOpen(null)} /> : <CompanyPanel id={open} roles={roles} onClose={() => setOpen(null)} />)}
    </>
  );
}

/* ---------------------------------------------------------------- custom fields */

const FIELD_TYPES = ["text", "multilineText", "number", "date", "select", "boolean", "phone", "user", "url"] as const;

export function FieldsManager({ fields, roles }: { fields: { contact: LField[]; company: LField[] }; roles: Roles }) {
  const [open, setOpen] = useState<{ entity: "contact" | "company"; name: string; label: string; type: (typeof FIELD_TYPES)[number]; options: string; isNew: boolean } | null>(null);
  const { pending, error, go } = useAction();
  return (
    <>
      {(["contact", "company"] as const).map((entity) => (
        <div key={entity} style={{ marginBottom: 16 }}>
          <Card
            title={entity === "contact" ? "Contact fields" : "Company fields"}
            right={roles.isAdmin ? <button type="button" className="pillbtn" onClick={() => setOpen({ entity, name: "", label: "", type: "text", options: "", isNew: true })}><Icon name="plus" />Field</button> : undefined}
            pad={false}
          >
            <div className="tablewrap">
              <table style={{ fontSize: 12.5 }}>
                <thead><tr><th>Label</th><th>Name</th><th>Type</th><th>Source</th><th /></tr></thead>
                <tbody>
                  {fields[entity].map((f) => (
                    <tr key={f.name}>
                      <td>{f.label}</td>
                      <td style={{ fontFamily: "var(--mono)", fontSize: 11.5 }}>{f.name}</td>
                      <td>{f.type}{f.options.length ? ` (${f.options.length})` : ""}</td>
                      <td>{f.source}{f.crmField ? ` → ${f.crmField}` : ""}</td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        {roles.isAdmin && f.source === "custom" && (
                          <>
                            <button type="button" className="pillbtn" onClick={() => setOpen({ entity, name: f.name, label: f.label, type: f.type as (typeof FIELD_TYPES)[number], options: f.options.join("\n"), isNew: false })}>Edit</button>{" "}
                            <ConfirmButton label="Delete" title={`Delete ${f.label}?`} body={<>Removed from every {entity} and from your CRM field mapping. Lemlist refuses while a campaign picks its sender through it.</>} confirmLabel="Delete field" danger run={() => removeCustomField(entity, f.name)} />
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      ))}
      {open && (
        <Modal title={open.isNew ? "New field" : `Edit ${open.label}`} sub={`lemlist ${open.entity} field`} icon="hash" onClose={() => !pending && setOpen(null)}>
          <Err msg={error} />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              go(() => saveCustomField({ entity: open.entity, name: open.name, label: open.label, type: open.type, options: open.options.split("\n").map((x) => x.trim()).filter(Boolean) }), () => setOpen(null));
            }}
          >
            <div className="fgrid" style={{ marginBottom: 14 }}>
              <div className="field">
                <label htmlFor="lf-name">Name (API key)</label>
                <input id="lf-name" value={open.name} disabled={!open.isNew} onChange={(e) => setOpen({ ...open, name: e.target.value })} placeholder="eventSource" required />
              </div>
              <div className="field">
                <label htmlFor="lf-label">Label</label>
                <input id="lf-label" value={open.label} onChange={(e) => setOpen({ ...open, label: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="lf-type">Type</label>
                <Select id="lf-type" value={open.type} onChange={(v) => setOpen({ ...open, type: v as (typeof FIELD_TYPES)[number] })} options={FIELD_TYPES.map((t) => ({ value: t, label: t }))} />
              </div>
              {open.type === "select" && (
                <div className="field full">
                  <label htmlFor="lf-opts">Options (one per line; existing ones are kept)</label>
                  <textarea id="lf-opts" rows={4} value={open.options} onChange={(e) => setOpen({ ...open, options: e.target.value })} />
                </div>
              )}
            </div>
            <button type="submit" className="pillbtn dark" disabled={pending}>{pending ? "Saving…" : "Save field"}</button>
          </form>
        </Modal>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- copy + import buttons */

export function CopyLeadToLemlistButton({ leadId }: { leadId: string }) {
  const { pending, error, go } = useAction();
  const [note, setNote] = useState<string | null>(null);
  return (
    <span style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => copyLeadToLemlist(leadId), (r) => setNote(r.created ? "Copied to lemlist as a new contact." : "Filled the gaps on the existing lemlist contact."))}>
        Copy to lemlist contacts
      </button>
      {note && <span style={{ fontSize: 12, color: "var(--t55)" }}>{note}</span>}
      {error && <span style={{ fontSize: 12, color: "#EF4444" }}>{error}</span>}
    </span>
  );
}

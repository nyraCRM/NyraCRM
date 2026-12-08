"use client";
/* Prospecting UI (Phase 8 of docs/lemlist-parity.md): People/Companies database search with a
   filter builder, saved searches and personas; copying people into lemlist or this CRM; credit-
   spending enrichment and AI contact sourcing behind a confirmation that shows credits left;
   Signal Agents, their signals, and campaign triggers. Actions: app/o/prospect/actions.ts. */
import { useEffect, useState } from "react";
import { Icon } from "../icons";
import { Badge } from "../primitives";
import { Select } from "../Select";
import { Modal, Err, useAction, ConfirmButton, Card, Muted } from "./ui";
import {
  loadCredits,
  runPeopleSearch,
  loadFilterDefs,
  saveDbSearch,
  removeDbSearch,
  savePersona,
  removePersona,
  addPeopleToLemlist,
  createLeadsFromPeople,
  startEnrichment,
  startBulkEnrichment,
  readEnrichment,
  saveEnrichmentToLead,
  setWaterfall,
  resetWaterfallTo,
  dropProvider,
  sourceCommittee,
  readSourcing,
  addSourced,
  newAgent,
  toggleAgent,
  removeAgent,
  markSignalsAs,
} from "@/app/o/prospect/actions";
import type { DbFilter, DbFilterDef, DbMode, Person, DbCompany, Saved, Persona, EnrichKind, EnrichResult, Waterfall, Provider, SourcingRun, SignalAgent, Signal } from "@/lib/lemlist/prospecting";
import type { Roles } from "./ui";

const input = { padding: "7px 9px", border: "1px solid var(--border)", borderRadius: "var(--r-md)", background: "var(--card)", color: "var(--text)", fontSize: 12.5 } as const;
const splitList = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

/** A confirm button that shows the team's remaining lemlist credits before spending any. */
function CreditButton({ label, title, body, confirmLabel, run, disabled, after }: { label: string; title: string; body: React.ReactNode; confirmLabel: string; run: () => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>; disabled?: boolean; after?: () => void }) {
  const [credits, setCredits] = useState<number | null>(null);
  const load = useAction();
  return (
    <span onMouseEnter={() => credits === null && load.go(loadCredits, setCredits)} onFocus={() => credits === null && load.go(loadCredits, setCredits)}>
      <ConfirmButton
        label={label}
        disabled={disabled}
        title={title}
        body={<>{body}<div style={{ marginTop: 8 }}><b>Credits left:</b> {credits ?? "checking…"}</div></>}
        confirmLabel={confirmLabel}
        run={run}
        after={after}
      />
    </span>
  );
}

/* ---------------------------------------------------------------- database search */

export function ProspectSearch({ saved, personas, roles }: { saved: Saved[]; personas: Persona[]; roles: Roles }) {
  const [mode, setMode] = useState<DbMode>("leads");
  const [defs, setDefs] = useState<DbFilterDef[]>([]);
  const [rows, setRows] = useState<{ filterId: string; inText: string; outText: string }[]>([{ filterId: "", inText: "", outText: "" }]);
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [res, setRes] = useState<{ people?: Person[]; companies?: DbCompany[]; total: number } | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [name, setName] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const defsAct = useAction();
  const { pending, error, go } = useAction();

  useEffect(() => {
    defsAct.go(() => loadFilterDefs(mode), setDefs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const filters: DbFilter[] = rows.filter((r) => r.filterId).map((r) => ({ filterId: r.filterId, in: splitList(r.inText), out: splitList(r.outText) }));
  const search = (p = 1) => (setPage(p), setSel(new Set()), go(() => runPeopleSearch(mode, filters, p, keyword), setRes));
  const load = (s: { mode: DbMode; filters: DbFilter[] }) => {
    setMode(s.mode);
    setRows(s.filters.map((f) => ({ filterId: f.filterId, inText: (f.in ?? []).join(", "), outText: (f.out ?? []).join(", ") })).concat([{ filterId: "", inText: "", outText: "" }]));
  };
  const people = (res?.people ?? []).filter((p) => sel.has(p.id));

  return (
    <>
      <Card
        title="Search lemlist's database"
        right={
          <span style={{ display: "flex", gap: 6 }}>
            {(["leads", "companies"] as const).map((m) => (
              <button key={m} type="button" className={"pillbtn" + (mode === m ? " dark" : "")} onClick={() => (setMode(m), setRes(null))}>{m === "leads" ? "People" : "Companies"}</button>
            ))}
          </span>
        }
      >
        <Err msg={defsAct.error ?? error} />
        {note && <Muted>{note}</Muted>}
        {(saved.length > 0 || personas.length > 0) && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10, alignItems: "center" }}>
            <span style={{ fontSize: 12, color: "var(--t55)" }}>Start from:</span>
            {saved.filter((s) => s.mode === mode).map((s) => (
              <span key={s.id} className="chip" style={{ display: "inline-flex", gap: 6 }}>
                <button type="button" onClick={() => load(s)} style={{ background: "none", border: 0, padding: 0, cursor: "pointer", color: "var(--p)", font: "inherit" }}>{s.name}{s.lastResultsCount != null ? ` (${s.lastResultsCount})` : ""}</button>
                {roles.isAdmin && <button type="button" aria-label={`Delete ${s.name}`} onClick={() => go(() => removeDbSearch(s.id))} style={{ background: "none", border: 0, cursor: "pointer", color: "var(--t55)", padding: 0 }}>×</button>}
              </span>
            ))}
            {personas.filter((p) => p.mode === mode).map((p) => (
              <span key={p.id} className="chip" style={{ display: "inline-flex", gap: 6 }}>
                <button type="button" onClick={() => load(p)} style={{ background: "none", border: 0, padding: 0, cursor: "pointer", color: "#E24AF2", font: "inherit" }}>persona: {p.name}</button>
                {roles.isAdmin && <button type="button" aria-label={`Delete ${p.name}`} onClick={() => go(() => removePersona(p.id))} style={{ background: "none", border: 0, cursor: "pointer", color: "var(--t55)", padding: 0 }}>×</button>}
              </span>
            ))}
          </div>
        )}
        {rows.map((r, i) => {
          const def = defs.find((d) => d.filterId === r.filterId);
          return (
            <div key={i} style={{ display: "flex", gap: 6, marginBottom: 6, flexWrap: "wrap" }}>
              <Select
                size="sm"
                ariaLabel="Filter"
                value={r.filterId}
                onChange={(v) => setRows((x) => x.map((y, j) => (j === i ? { ...y, filterId: v } : y)).concat(i === rows.length - 1 && v ? [{ filterId: "", inText: "", outText: "" }] : []))}
                options={[{ value: "", label: "Add a filter…" }, ...defs.map((d) => ({ value: d.filterId, label: d.description }))]}
              />
              {r.filterId && (
                <>
                  <input aria-label="Include" placeholder={def?.values.length ? `e.g. ${def.values.slice(0, 2).join(", ")}` : "include (comma-separated)"} value={r.inText} onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, inText: e.target.value } : y)))} style={{ ...input, flex: 2, minWidth: 160 }} />
                  <input aria-label="Exclude" placeholder="exclude" value={r.outText} onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, outText: e.target.value } : y)))} style={{ ...input, flex: 1, minWidth: 110 }} />
                  <button type="button" className="pillbtn" aria-label="Remove filter" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>×</button>
                </>
              )}
            </div>
          );
        })}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
          {mode === "leads" && <input aria-label="Keyword" placeholder="Keyword (optional)" value={keyword} onChange={(e) => setKeyword(e.target.value)} style={{ ...input, minWidth: 180 }} />}
          <button type="button" className="pillbtn dark" disabled={pending || !filters.length} onClick={() => search(1)}>{pending ? "Searching…" : "Search"}</button>
          {roles.canEdit && filters.length > 0 && (
            <>
              <input aria-label="Name" placeholder="Name to save as" value={name} onChange={(e) => setName(e.target.value)} style={{ ...input, width: 160 }} />
              <button type="button" className="pillbtn" disabled={!name.trim() || pending} onClick={() => go(() => saveDbSearch({ name, mode, filters }), () => setNote("Search saved."))}>Save search</button>
              <button type="button" className="pillbtn" disabled={!name.trim() || pending} onClick={() => go(() => savePersona({ name, mode, filters }), () => setNote("Persona saved."))}>Save as persona</button>
            </>
          )}
          {roles.isAdmin && filters.length > 0 && (
            <a className="pillbtn" href={`/api/lemlist/database?mode=${mode}&filters=${encodeURIComponent(JSON.stringify(filters))}`}><Icon name="download" />Export (≤1000)</a>
          )}
        </div>
      </Card>

      {res && (
        <>
          <div style={{ height: 16 }} />
          <Card title={`${res.total.toLocaleString()} ${mode === "leads" ? "people" : "companies"}`} right={<span className="chip">page {page}</span>} pad={false}>
            {mode === "leads" && (
              <div style={{ padding: "10px 18px", display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <span className="chip">{people.length} selected</span>
                {roles.canEdit && (
                  <>
                    <button type="button" className="pillbtn" disabled={!people.length || pending} onClick={() => go(() => addPeopleToLemlist(people), (r) => setNote(`Added ${r.added} to lemlist contacts${r.skipped ? ` (${r.skipped} without a LinkedIn URL skipped)` : ""}.`))}>Add to lemlist contacts</button>
                    <button type="button" className="pillbtn" disabled={!people.length || pending} onClick={() => go(() => createLeadsFromPeople(people), (r) => setNote(`Created ${r.created} CRM leads.`))}>Create CRM leads</button>
                  </>
                )}
                {roles.canManage && (
                  <CreditButton
                    label="Find emails"
                    disabled={!people.length}
                    title={`Find emails for ${people.length} people?`}
                    body={<>Runs lemlist&apos;s email finder on each selected person&apos;s LinkedIn profile. Each lookup spends lemlist credits.</>}
                    confirmLabel="Spend credits"
                    run={() => startBulkEnrichment(people, ["find_email"])}
                  />
                )}
              </div>
            )}
            <div className="tablewrap">
              <table style={{ fontSize: 12.5 }}>
                <thead>
                  {mode === "leads" ? (
                    <tr><th style={{ width: 30 }} /><th>Name</th><th>Title</th><th>Company</th><th>Location</th></tr>
                  ) : (
                    <tr><th>Company</th><th>Domain</th><th>Size</th><th>Country</th><th>Industry</th></tr>
                  )}
                </thead>
                <tbody>
                  {mode === "leads"
                    ? (res.people ?? []).map((p) => (
                        <tr key={p.id}>
                          <td><input type="checkbox" aria-label="Select" checked={sel.has(p.id)} onChange={() => setSel((s) => (s.has(p.id) ? (s.delete(p.id), new Set(s)) : new Set(s).add(p.id)))} /></td>
                          <td>{p.linkedinUrl ? <a href={p.linkedinUrl} target="_blank" rel="noopener noreferrer">{p.name}</a> : p.name}</td>
                          <td>{p.title}</td>
                          <td>{p.company}</td>
                          <td>{p.location}</td>
                        </tr>
                      ))
                    : (res.companies ?? []).map((c) => (
                        <tr key={c.id}><td>{c.name}</td><td>{c.domain}</td><td>{c.size}</td><td>{c.country}</td><td>{c.industry}</td></tr>
                      ))}
                </tbody>
              </table>
            </div>
            <div style={{ padding: "10px 18px", display: "flex", gap: 8 }}>
              {page > 1 && <button type="button" className="pillbtn" onClick={() => search(page - 1)}>Previous</button>}
              {page * 25 < res.total && <button type="button" className="pillbtn" onClick={() => search(page + 1)}>Next</button>}
            </div>
          </Card>
        </>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- enrich one person */

export function EnrichPerson({ roles, defaults, leadId }: { roles: Roles; defaults?: { email?: string; linkedinUrl?: string; firstName?: string; lastName?: string; companyName?: string; companyDomain?: string }; leadId?: string }) {
  const [f, setF] = useState(defaults ?? {});
  const [kinds, setKinds] = useState<EnrichKind[]>(["find_email"]);
  const [jobId, setJobId] = useState<string | null>(null);
  const [result, setResult] = useState<EnrichResult | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const { pending, error, go } = useAction();
  useEffect(() => {
    if (!jobId || result?.done) return;
    const t = setTimeout(() => go(() => readEnrichment(jobId), setResult), 3000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, result]);
  if (!roles.canManage) return <Muted>Enrichment spends lemlist credits, so it needs the Manager role.</Muted>;
  return (
    <div>
      <Err msg={error} />
      {note && <Muted>{note}</Muted>}
      <div className="fgrid" style={{ marginBottom: 10 }}>
        {(["linkedinUrl", "email", "firstName", "lastName", "companyName", "companyDomain"] as const).map((k) => (
          <div className="field" key={k}>
            <label htmlFor={`en-${k}`}>{{ linkedinUrl: "LinkedIn URL", email: "Email", firstName: "First name", lastName: "Last name", companyName: "Company", companyDomain: "Company domain" }[k]}</label>
            <input id={`en-${k}`} value={f[k] ?? ""} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} />
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
        {(["find_email", "find_phone", "verify", "linkedin_enrichment"] as EnrichKind[]).map((k) => {
          const on = kinds.includes(k);
          return (
            <button key={k} type="button" className={"pillbtn" + (on ? " dark" : "")} aria-pressed={on} onClick={() => setKinds((x) => (on ? x.filter((y) => y !== k) : [...x, k]))}>
              {{ find_email: "Find email", find_phone: "Find phone", verify: "Verify email", linkedin_enrichment: "LinkedIn data" }[k]}
            </button>
          );
        })}
      </div>
      <CreditButton
        label="Enrich"
        disabled={!kinds.length || pending}
        title="Run this enrichment?"
        body={<>Lemlist looks this person up ({kinds.join(", ").replace(/_/g, " ")}). Each lookup spends credits, whether or not it finds anything.</>}
        confirmLabel="Spend credits"
        run={async () => {
          const r = await startEnrichment(f, kinds);
          if (r.ok) {
            setJobId(r.data.id);
            setResult(null);
          }
          return r;
        }}
      />
      {jobId && !result?.done && <Muted>Lemlist is working on it…</Muted>}
      {result?.done && (
        <div style={{ marginTop: 10, fontSize: 13 }}>
          <div><b>Email:</b> {result.email ?? "not found"}{result.emailStatus ? ` (${result.emailStatus})` : ""}</div>
          <div><b>Phone:</b> {result.phone ?? "not found"}</div>
          {leadId && (result.email || result.phone) && roles.canEdit && (
            <button type="button" className="pillbtn dark" style={{ marginTop: 8 }} disabled={pending} onClick={() => go(() => saveEnrichmentToLead(leadId, { email: result.email, phone: result.phone }), () => setNote("Saved to the lead."))}>Save to this lead</button>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- providers + waterfalls */

export function WaterfallsCard({ waterfalls, providers, roles }: { waterfalls: Waterfall[]; providers: Provider[]; roles: Roles }) {
  const { pending, error, go } = useAction();
  const name = (id: string) => providers.find((p) => p.id === id)?.name ?? id;
  return (
    <>
      <Card title="Enrichment providers">
        <Err msg={error} />
        {providers.map((p) => (
          <div key={p.id} style={{ display: "flex", gap: 8, alignItems: "center", padding: "6px 0", borderBottom: "1px solid var(--hair)", flexWrap: "wrap" }}>
            <span style={{ flex: 1, fontSize: 13 }}>{p.name}</span>
            <span className="chip">{p.types.join(" + ")}</span>
            <Badge txt={p.source === "internal" ? "lemlist credits" : p.connected ? "your key" : "not connected"} c={p.source === "internal" ? "#8B78F5" : p.connected ? "#3DD680" : "#969696"} />
            {roles.isAdmin && p.source === "external" && p.connected && (
              <ConfirmButton label="Disconnect" title={`Disconnect ${p.name}?`} body={<>Lemlist stops using your {p.name} key; waterfalls skip it.</>} confirmLabel="Disconnect" danger run={() => dropProvider(p.id)} />
            )}
          </div>
        ))}
        <Muted>Connecting a provider means pasting its API key — do that in lemlist, so the key never passes through this app.</Muted>
      </Card>
      <div style={{ height: 16 }} />
      {waterfalls.map((w) => (
        <div key={w.id} style={{ marginBottom: 16 }}>
          <Card
            title={`${w.name}${w.isDefault ? " (default)" : ""}`}
            right={
              <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span className="chip">{w.type}</span>
                {roles.isAdmin && w.isDefault && (w.id === "default_email" || w.id === "default_phone") && (
                  <ConfirmButton label="Reset" title="Reset to lemlist's default order?" body={<>Your provider order and on/off choices for this waterfall are replaced.</>} confirmLabel="Reset" run={() => resetWaterfallTo(w.id as "default_email" | "default_phone")} />
                )}
              </span>
            }
          >
            {w.countries && <Muted>Only for {w.countries.in.length ? w.countries.in.join(", ") : `everywhere except ${w.countries.out.join(", ")}`}</Muted>}
            {w.providers.map((p, i) => (
              <div key={p.id} style={{ display: "flex", gap: 8, alignItems: "center", padding: "5px 0" }}>
                <span className="chip">{i + 1}</span>
                <span style={{ flex: 1, fontSize: 13, opacity: p.enabled ? 1 : 0.5 }}>{name(p.id)}</span>
                {roles.isAdmin && (
                  <>
                    <button type="button" className="pillbtn" disabled={pending || i === 0} aria-label="Move up" onClick={() => { const next = [...w.providers]; [next[i - 1], next[i]] = [next[i], next[i - 1]]; go(() => setWaterfall(w.id, next)); }}>↑</button>
                    <button type="button" className="pillbtn" disabled={pending || i === w.providers.length - 1} aria-label="Move down" onClick={() => { const next = [...w.providers]; [next[i + 1], next[i]] = [next[i], next[i + 1]]; go(() => setWaterfall(w.id, next)); }}>↓</button>
                    <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => setWaterfall(w.id, w.providers.map((x) => (x.id === p.id ? { ...x, enabled: !x.enabled } : x))))}>{p.enabled ? "Turn off" : "Turn on"}</button>
                  </>
                )}
              </div>
            ))}
          </Card>
        </div>
      ))}
    </>
  );
}

/* ---------------------------------------------------------------- contact sourcing */

export function SourcingPanel({ companyId, roles }: { companyId: string; roles: Roles }) {
  const [run, setRun] = useState<SourcingRun | null | undefined>(undefined);
  const [tick, setTick] = useState(0);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const { pending, error, go } = useAction();
  useEffect(() => {
    go(() => readSourcing(companyId), setRun);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, tick]);
  useEffect(() => {
    if (run && (run.status === "pending" || run.status === "running")) {
      const t = setTimeout(() => setTick((x) => x + 1), 5000);
      return () => clearTimeout(t);
    }
  }, [run]);
  return (
    <div style={{ marginTop: 12 }}>
      <b style={{ fontSize: 12.5 }}>Buying committee (AI contact sourcing)</b>
      <Err msg={error} />
      {run === undefined && <Muted>Checking for a previous run…</Muted>}
      {run === null && <Muted>Never sourced.</Muted>}
      {run && (run.status === "pending" || run.status === "running") && <Muted>Lemlist is classifying this company&apos;s people…</Muted>}
      {run?.status === "failed" && <Muted>The last run failed: {run.error}</Muted>}
      {run?.reasoning && <Muted>{run.reasoning}</Muted>}
      {run?.contacts.map((c) => (
        <div key={c.leadId} style={{ display: "flex", gap: 8, alignItems: "center", padding: "6px 0", borderBottom: "1px solid var(--hair)", flexWrap: "wrap", fontSize: 12.5 }}>
          <Badge txt={c.role.replace("_", " ")} c={c.role === "decision_maker" ? "#E24AF2" : c.role === "user" ? "#1A8AF6" : "#8B78F5"} />
          <span style={{ flex: 1, minWidth: 160 }}>
            {c.linkedinUrl ? <a href={c.linkedinUrl} target="_blank" rel="noopener noreferrer">{c.name}</a> : c.name} {c.title ? `· ${c.title}` : ""}
            {c.fitScore != null && <span className="chip" style={{ marginLeft: 6 }}>fit {c.fitScore}</span>}
          </span>
          {roles.canEdit && !added.has(c.leadId) && (
            <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => addSourced(c.leadId, companyId, false), () => setAdded((s) => new Set(s).add(c.leadId)))}>Add as contact</button>
          )}
          {added.has(c.leadId) && <span style={{ color: "var(--t55)" }}>added</span>}
        </div>
      ))}
      {roles.canManage && (
        <div style={{ marginTop: 8 }}>
          <CreditButton
            label={run ? "Run again" : "Find the buying committee"}
            title="Run AI contact sourcing?"
            body={<>Lemlist pulls this company&apos;s employees from its database and ranks who decides, who uses, who influences, against your team&apos;s AI Context. It spends credits and takes up to a couple of minutes.</>}
            confirmLabel="Spend credits"
            run={async () => {
              const r = await sourceCommittee(companyId, Boolean(run));
              if (r.ok && r.data.error) return { ok: false as const, error: r.data.error };
              return r;
            }}
            after={() => setTick((x) => x + 1)}
          />
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- signal agents */

export function AgentsCard({ agents, types, roles }: { agents: SignalAgent[]; types: { type: string; name: string; description: string | null }[]; roles: Roles }) {
  const [open, setOpen] = useState(false);
  const [n, setN] = useState({ name: "", type: types[0]?.type ?? "companyIsHiring", title: "", activate: true });
  const { pending, error, go } = useAction();
  return (
    <Card title="Signal agents" right={roles.canManage ? <button type="button" className="pillbtn" onClick={() => setOpen(true)}><Icon name="plus" />Agent</button> : undefined}>
      <Err msg={error} />
      {agents.length === 0 && <Muted>No signal agents yet.</Muted>}
      {agents.map((a) => (
        <div key={a.id} style={{ display: "flex", gap: 8, alignItems: "center", padding: "8px 0", borderBottom: "1px solid var(--hair)", flexWrap: "wrap" }}>
          <span style={{ flex: 1, minWidth: 180, fontSize: 13 }}>
            {a.emoji ? `${a.emoji} ` : ""}<b>{a.name}</b> <span style={{ color: "var(--t55)" }}>· {types.find((t) => t.type === a.type)?.name ?? a.type}</span>
          </span>
          {a.status && <Badge txt={a.status} c={a.status === "active" ? "#3DD680" : "#E6B800"} />}
          {a.processing && <span className="chip">{a.processing.replace(/_/g, " ")}</span>}
          {roles.canManage && (
            <>
              <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => toggleAgent(a.id, a.status !== "active"))}>{a.status === "active" ? "Pause" : "Activate"}</button>
            </>
          )}
          {roles.isAdmin && <ConfirmButton label="Delete" title={`Delete ${a.name}?`} body={<>The agent stops watching and its signals are removed in lemlist.</>} confirmLabel="Delete agent" danger run={() => removeAgent(a.id)} />}
        </div>
      ))}
      {open && (
        <Modal title="New signal agent" sub="Watches for buying signals in lemlist" icon="bolt" onClose={() => !pending && setOpen(false)}>
          <Err msg={error} />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              go(() => newAgent({ name: n.name, type: n.type, activate: n.activate, filters: n.title ? [{ filterId: "title", in: splitList(n.title) }] : undefined, processing: "manual" }), () => setOpen(false));
            }}
          >
            <div className="field" style={{ marginBottom: 10 }}>
              <label htmlFor="ag-name">Name</label>
              <input id="ag-name" value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} required />
            </div>
            <div className="field" style={{ marginBottom: 10 }}>
              <label htmlFor="ag-type">Signal</label>
              <Select id="ag-type" value={n.type} onChange={(v) => setN({ ...n, type: v })} options={types.map((t) => ({ value: t.type, label: t.name }))} />
              {types.find((t) => t.type === n.type)?.description && <Muted>{types.find((t) => t.type === n.type)?.description}</Muted>}
            </div>
            <div className="field" style={{ marginBottom: 10 }}>
              <label htmlFor="ag-title">Job titles to watch (optional, comma-separated)</label>
              <input id="ag-title" value={n.title} onChange={(e) => setN({ ...n, title: e.target.value })} />
            </div>
            <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12.5, marginBottom: 12 }}>
              <input type="checkbox" checked={n.activate} onChange={(e) => setN({ ...n, activate: e.target.checked })} /> Start watching straight away
            </label>
            <Muted>Signals land here to review by hand. Finer filters and auto-push to campaigns are set in lemlist.</Muted>
            <button type="submit" className="pillbtn dark" disabled={pending || !n.name.trim()}>{pending ? "Creating…" : "Create agent"}</button>
          </form>
        </Modal>
      )}
    </Card>
  );
}

export function SignalsFeed({ signals, roles }: { signals: Signal[]; roles: Roles }) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const { pending, error, go } = useAction();
  const ids = [...sel];
  const visible = signals.filter((s) => !hidden.has(s.id));
  const done = () => (setHidden((h) => new Set([...h, ...ids])), setSel(new Set()));
  return (
    <Card title="Signals" right={<span className="chip">{visible.length}</span>}>
      <Err msg={error} />
      {roles.canEdit && visible.length > 0 && (
        <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
          <button type="button" className="pillbtn" disabled={!ids.length || pending} onClick={() => go(() => markSignalsAs(ids, "handled"), done)}>Mark handled</button>
          <button type="button" className="pillbtn" disabled={!ids.length || pending} onClick={() => go(() => markSignalsAs(ids, "ignored"), done)}>Ignore</button>
        </div>
      )}
      {visible.length === 0 && <Muted>No signals.</Muted>}
      {visible.map((s) => (
        <label key={s.id} style={{ display: "flex", gap: 8, alignItems: "flex-start", padding: "8px 0", borderBottom: "1px solid var(--hair)", fontSize: 12.5, cursor: roles.canEdit ? "pointer" : "default" }}>
          {roles.canEdit && <input type="checkbox" checked={sel.has(s.id)} onChange={() => setSel((x) => (x.has(s.id) ? (x.delete(s.id), new Set(x)) : new Set(x).add(s.id)))} />}
          <span style={{ flex: 1 }}>
            <b>{s.who ?? s.company ?? "Signal"}</b>{s.who && s.company ? ` · ${s.company}` : ""} {s.title ? `— ${s.title}` : ""}
            <div style={{ color: "var(--t55)", fontSize: 11.5 }}>
              {s.agentName ?? s.type} · {s.receivedAt ? new Date(s.receivedAt).toLocaleString() : ""} {s.status ? `· ${s.status}` : ""}
              {s.url && <> · <a href={s.url} target="_blank" rel="noopener noreferrer">open</a></>}
            </div>
          </span>
        </label>
      ))}
    </Card>
  );
}

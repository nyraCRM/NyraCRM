'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowDownRight, ArrowLeft, ArrowRight, ArrowUpRight, CalendarDays, ChevronDown,
  ChevronLeft, ChevronRight, Columns3, Layers, Plus, Search, Users, X,
} from 'lucide-react';
import { stages, statuses, type Deal, type Lead } from './records';
import { useWorkspace } from './use-workspace';
import './workspace.css';

type View = 'Leads' | 'Pipeline';
type Filter = 'All leads' | Lead['status'];
const filters: Filter[] = ['All leads', ...statuses];
const sources = ['Inbound', 'Referral', 'Event', 'Other'];
const statusTone = { New: 'new', 'In progress': 'progress', Qualified: 'qualified' };
const currency = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: 0,
});
const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function matches(query: string, values: string[]) {
  return values.join(' ').toLowerCase().includes(query);
}

function matchesLead(query: string, lead: Lead) {
  return matches(query, [lead.name, lead.company, lead.title, lead.owner]);
}

function hasStatus(lead: Lead, filter: Filter) {
  return filter === 'All leads' || lead.status === filter;
}

function FollowUp({ value }: { value: string }) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return <span className="unset" aria-label="No follow-up scheduled">—</span>;
  }
  return <time dateTime={value}><CalendarDays aria-hidden="true" />{shortDate.format(date)}</time>;
}

function Initials({ name, large = false }: { name: string; large?: boolean }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('');
  const tone = (name.charCodeAt(0) || 0) % 4;
  return <span className={'initials tone-' + tone + (large ? ' initials-large' : '')} aria-hidden="true">{initials}</span>;
}

function Status({ value }: { value: Lead['status'] }) {
  return <span className={'status status-' + statusTone[value]}>{value}</span>;
}

function ScheduledFollowUps({ leads, onOpen }: { leads: Lead[]; onOpen: (lead: Lead, trigger: HTMLButtonElement) => void }) {
  const [expanded, setExpanded] = useState(false);
  const scheduled = leads
    .filter(lead => lead.followUp && !Number.isNaN(Date.parse(lead.followUp)))
    .sort((first, second) => Date.parse(first.followUp) - Date.parse(second.followUp));
  if (!scheduled.length) return null;

  return <section className="follow-up-strip" aria-labelledby="scheduled-heading">
    <div className="follow-up-heading">
      <CalendarDays aria-hidden="true" />
      <h2 id="scheduled-heading">Scheduled follow-ups</h2>
      {scheduled.length > 3 && <button type="button" className="follow-up-toggle" aria-controls="scheduled-items"
        aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Show fewer' : 'Show all ' + scheduled.length}
      </button>}
    </div>
    <div id="scheduled-items" className={'scheduled-items' + (expanded ? ' is-expanded' : '')}>
      {(expanded ? scheduled : scheduled.slice(0, 3)).map(lead => (
        <button className="scheduled-item" key={lead.id} type="button" onClick={event => onOpen(lead, event.currentTarget)}>
          <span className="scheduled-person"><strong>{lead.name}</strong><span>{lead.company}</span></span>
          <time dateTime={lead.followUp}>{shortDate.format(new Date(lead.followUp))}</time>
          <ArrowUpRight aria-hidden="true" />
        </button>
      ))}
    </div>
  </section>;
}

function LeadDetails({
  lead, index, count, converted, onClose, onSelect, onUpdate, onConvert,
}: {
  lead: Lead; index: number; count: number; converted: boolean;
  onClose: () => void; onSelect: (index: number) => void;
  onUpdate: (changes: Partial<Lead>) => void; onConvert: () => void;
}) {
  return <>
    <div className="pane-toolbar">
      <button type="button" className="back-link" onClick={onClose}><ArrowLeft /> Leads</button>
      <span className="pane-label">Lead details</span>
      <div className="record-navigation" aria-label="Browse leads">
        <button type="button" className="icon-button" aria-label="Previous lead" disabled={index <= 0} onClick={() => onSelect(index - 1)}><ChevronLeft /></button>
        <button type="button" className="icon-button" aria-label="Next lead" disabled={index < 0 || index >= count - 1} onClick={() => onSelect(index + 1)}><ChevronRight /></button>
        <button type="button" className="icon-button close-pane" aria-label="Close lead details" onClick={onClose}><X /></button>
      </div>
    </div>
    <div className="record-identity">
      <div className="identity-heading">
        <Initials name={lead.name} large />
        <div>
          <h2>{lead.name}</h2>
          {lead.title && <p>{lead.title}</p>}
        </div>
      </div>
      <dl className="record-meta">
        <div className="record-company"><dt>Company</dt><dd>{lead.company}</dd></div>
        <div><dt>Owner</dt><dd>{lead.owner}</dd></div>
        <div><dt>Source</dt><dd>{lead.source}</dd></div>
      </dl>
    </div>
    <div className="qualification">
      <h3>Qualification</h3>
      <div className="qualification-fields">
        <div className="field">
          <label htmlFor="lead-status">Status</label>
          <span className="select-wrap">
            <select id="lead-status" value={lead.status} onChange={event => onUpdate({ status: event.target.value as Lead['status'] })}>
              {statuses.map(status => <option key={status}>{status}</option>)}
            </select>
            <ChevronDown aria-hidden="true" />
          </span>
        </div>
        <label className="field">Follow-up date
          <input type="date" value={lead.followUp} onChange={event => onUpdate({ followUp: event.target.value })} />
        </label>
      </div>
      <label className="field notes-field">Qualification notes
        <textarea key={lead.id} value={lead.note} onChange={event => onUpdate({ note: event.target.value })} placeholder="Record what you learned and what happens next." />
      </label>
      {lead.status === 'Qualified' && <button type="button" className="button button-primary convert" onClick={onConvert}>
        {converted ? 'Open opportunity' : 'Convert to opportunity'} <ArrowUpRight />
      </button>}
    </div>
  </>;
}

function NewLead({ onSave, onClose }: { onSave: (lead: Lead) => void; onClose: () => void }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) ?? '').trim();
    for (const field of ['name', 'company', 'owner']) {
      if (value(field)) continue;
      const input = event.currentTarget.elements.namedItem(field) as HTMLInputElement;
      input.value = '';
      input.reportValidity();
      return;
    }
    onSave({
      id: crypto.randomUUID(), name: value('name'), company: value('company'), title: value('title'),
      owner: value('owner'), source: value('source'), note: value('note'), status: 'New', followUp: '',
    });
  }

  return <>
    <div className="pane-toolbar">
      <span className="pane-label">New lead</span>
      <button type="button" className="icon-button" aria-label="Close new lead" onClick={onClose}><X /></button>
    </div>
    <form className="new-lead-form" onSubmit={submit}>
      <label className="field">Full name<input name="name" required maxLength={100} autoComplete="off" /></label>
      <label className="field">Company<input name="company" required maxLength={140} autoComplete="off" /></label>
      <label className="field">Job title<input name="title" maxLength={100} /></label>
      <div className="qualification-fields">
        <label className="field">Owner<input name="owner" defaultValue="Alex Rivera" required maxLength={100} /></label>
        <div className="field">
          <label htmlFor="new-lead-source">Source</label>
          <span className="select-wrap">
            <select id="new-lead-source" name="source">{sources.map(source => <option key={source}>{source}</option>)}</select>
            <ChevronDown aria-hidden="true" />
          </span>
        </div>
      </div>
      <label className="field">Notes<textarea name="note" placeholder="Add context from your first conversation." /></label>
      <div className="form-actions">
        <button type="button" className="button button-secondary" onClick={onClose}>Cancel</button>
        <button type="submit" className="button button-primary">Create lead <ArrowRight /></button>
      </div>
    </form>
  </>;
}

function Pipeline({ deals, search, onClear, onStage }: {
  deals: Deal[]; search: string; onClear: () => void; onStage: (deal: Deal, stage: Deal['stage']) => void;
}) {
  const lanes = stages.map(stage => {
    const items = deals.filter(deal => deal.stage === stage);
    return { stage, items, value: items.reduce((sum, deal) => sum + deal.amount, 0) };
  });
  const total = lanes.reduce((sum, lane) => sum + lane.value, 0);

  return <section className="pipeline-workspace" aria-label="Opportunity board">
    <div className="pipeline-summary">
      <div className="pipeline-totals">
        <div><span>{search ? 'Matching pipeline value' : 'Open pipeline value'}</span><strong>{currency.format(total)}</strong></div>
        <div><span>Opportunities</span><strong>{deals.length}</strong></div>
      </div>
      {total > 0 && <div className="pipeline-distribution">
        <span>Value by stage</span>
        <div className="pipeline-track" role="img" aria-label={lanes.map(lane => lane.stage + ' ' + currency.format(lane.value)).join(', ')}>
          {lanes.map((lane, index) => lane.value > 0 && (
            <span className={'lane-' + index} key={lane.stage} style={{ flexGrow: lane.value }} title={lane.stage + ' · ' + currency.format(lane.value)} />
          ))}
        </div>
      </div>}
    </div>
    {search && !deals.length ? (
      <div className="empty-state">
        <Search aria-hidden="true" /><h2>No matching opportunities</h2>
        <button type="button" className="button button-secondary" onClick={onClear}>Clear search</button>
      </div>
    ) : (
      <div className="pipeline-board">
        {lanes.map(({ stage, items, value }, index) => (
          <section key={stage} className={'pipeline-lane lane-' + index} aria-label={stage}>
            <div className="lane-heading">
              <div><h2>{stage}</h2><span className="lane-count">{items.length}</span></div>
              <p>{currency.format(value)}</p>
            </div>
            {items.length ? items.map(deal => (
              <article key={deal.id} className="deal">
                <div className="deal-heading"><Initials name={deal.company} /><div><h3>{deal.company}</h3><p>{deal.contact}</p></div></div>
                <strong className="deal-amount">{currency.format(deal.amount)}</strong>
                <p className="deal-next"><ArrowDownRight aria-hidden="true" />{deal.next}</p>
                <div className="deal-footer">
                  <span title={deal.owner}>{deal.owner}</span>
                  <span className="select-wrap stage-picker">
                    <select id={'stage-' + deal.id} aria-label={'Stage for ' + deal.company} value={deal.stage} onChange={event => {
                      onStage(deal, event.target.value as Deal['stage']);
                      requestAnimationFrame(() => document.getElementById('stage-' + deal.id)?.focus());
                    }}>
                      {stages.map(option => <option key={option}>{option}</option>)}
                    </select>
                    <ChevronDown aria-hidden="true" />
                  </span>
                </div>
              </article>
            )) : <p className="lane-empty">No opportunities</p>}
          </section>
        ))}
      </div>
    )}
  </section>;
}

export default function Home() {
  const workspace = useWorkspace();
  const [viewOverride, setView] = useState<View | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('All leads');
  const [selectedId, setSelected] = useState<string | null>('lead-0');
  const [recordOpened, setRecordOpened] = useState(false);
  const [creating, setCreating] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const recordTrigger = useRef<HTMLButtonElement | null>(null);
  const view = viewOverride ?? (workspace.role === 'SDR' ? 'Leads' : 'Pipeline');
  const query = search.trim().toLowerCase();
  const searchedLeads = workspace.data.leads.filter(lead => matchesLead(query, lead));
  const leads = searchedLeads.filter(lead => hasStatus(lead, filter));
  const selected = workspace.data.leads.find(lead => lead.id === selectedId);
  const selectedIndex = leads.findIndex(lead => lead.id === selectedId);
  const deals = workspace.data.deals.filter(deal => matches(query, [deal.company, deal.contact, deal.owner]));
  const showPanel = creating || Boolean(selected);
  const activeRecord = creating || (recordOpened && Boolean(selected));

  useEffect(() => {
    if (creating) panel.current?.querySelector('input')?.focus();
    else if (recordOpened && window.matchMedia('(max-width: 920px)').matches) panel.current?.focus();
  }, [creating, recordOpened]);

  function switchView(nextView: View | null) {
    setView(nextView);
    setSearch('');
    setCreating(false);
    setRecordOpened(false);
  }

  function openLead(lead: Lead, trigger?: HTMLButtonElement) {
    recordTrigger.current = trigger ?? null;
    setSelected(lead.id);
    setRecordOpened(true);
    setCreating(false);
    if (trigger) requestAnimationFrame(() => panel.current?.focus());
  }

  function filterLeads(nextSearch: string, nextFilter: Filter) {
    setSearch(nextSearch);
    setFilter(nextFilter);
    setRecordOpened(false);
    if (selected && (!matchesLead(nextSearch.trim().toLowerCase(), selected) || !hasStatus(selected, nextFilter))) {
      setSelected(null);
    }
  }

  function closePanel() {
    setCreating(false);
    setRecordOpened(false);
    if (!selected || !creating) setSelected(null);
    const previousTrigger = recordTrigger.current?.isConnected ? recordTrigger.current : null;
    const leadTrigger = previousTrigger ?? document.getElementById('select-' + selectedId);
    const trigger = creating ? newButton.current : leadTrigger;
    recordTrigger.current = null;
    requestAnimationFrame(() => (trigger ?? newButton.current)?.focus());
  }

  function createLead(lead: Lead) {
    workspace.addLead(lead);
    setFilter('All leads');
    setSearch('');
    openLead(lead);
    requestAnimationFrame(() => {
      if (!window.matchMedia('(max-width: 920px)').matches) {
        document.getElementById('select-' + lead.id)?.focus();
      }
    });
  }

  return <>
    <a className="skip-link" href="#workspace">Skip to workspace</a>
    <header className="app-banner">
      <div className="banner-inner">
        <strong className="brand"><span className="brand-mark"><Layers aria-hidden="true" /></span><span>Agentic CRM</span></strong>
        <nav className="main-nav" aria-label="Sales workspace">
          <button type="button" aria-current={view === 'Leads' ? 'page' : undefined} onClick={() => switchView('Leads')}><Users /> Leads</button>
          <button type="button" aria-current={view === 'Pipeline' ? 'page' : undefined} onClick={() => switchView('Pipeline')}><Columns3 /> Pipeline</button>
        </nav>
        <label className="role-picker">
          <span>Preview as</span>
          <span className="select-wrap">
            <select aria-label="Preview role" value={workspace.role} onChange={event => {
              workspace.setRole(event.target.value as 'SDR' | 'AE');
              switchView(null);
            }}><option>SDR</option><option>AE</option></select>
            <ChevronDown aria-hidden="true" />
          </span>
        </label>
      </div>
    </header>

    <main id="workspace" className="workspace">
      <div className="page-heading">
        <div className="page-title"><h1 id="workspace-title" tabIndex={-1}>{view === 'Leads' ? 'Leads' : 'Deal pipeline'}</h1><span className="demo-label">Demo workspace</span></div>
        <div className="page-actions">
          <div className="search-field">
            <Search aria-hidden="true" />
            <input type="search" value={search} onChange={event => {
              if (view === 'Leads') filterLeads(event.target.value, filter);
              else setSearch(event.target.value);
            }}
              aria-label={view === 'Leads' ? 'Search leads' : 'Search opportunities'}
              placeholder={view === 'Leads' ? 'Search leads' : 'Search opportunities'} />
          </div>
          {view === 'Leads' && <button ref={newButton} type="button" className="button button-primary new-lead" onClick={() => setCreating(true)}><Plus /> New lead</button>}
        </div>
      </div>

      {view === 'Leads' ? (
        <div className={'lead-workspace' + (showPanel ? ' has-pane' : '') + (activeRecord ? ' show-record' : '')}>
          <div className="lead-content">
            {filter === 'All leads' && !query && <ScheduledFollowUps leads={leads} onOpen={openLead} />}
            <section className="lead-list" aria-label="Lead list">
              <div className="list-toolbar" role="group" aria-label="Filter leads by status">
                {filters.map(status => <button type="button" key={status} aria-pressed={filter === status} onClick={() => filterLeads(search, status)}>
                  {status}<span>{searchedLeads.filter(lead => hasStatus(lead, status)).length}</span>
                </button>)}
              </div>
              {leads.length ? (
                <table className="lead-table" aria-label="Leads">
                  <thead><tr>
                    <th scope="col">Lead</th><th scope="col">Company</th><th scope="col">Status</th>
                    <th scope="col" className="owner-cell">Owner</th><th scope="col" className="date-cell">Follow-up</th>
                  </tr></thead>
                  <tbody>
                    {leads.map(lead => <tr key={lead.id} className={selected?.id === lead.id && !creating ? 'is-current' : undefined}>
                      <td className="person-cell">
                        <button type="button" id={'select-' + lead.id} onClick={() => openLead(lead)}
                          aria-current={selected?.id === lead.id && !creating ? 'true' : undefined}>
                          <Initials name={lead.name} />
                          <span className="person-text"><strong>{lead.name}</strong><span className="person-title">{lead.title}</span><span className="mobile-company">{lead.company}</span></span>
                          <ChevronRight className="person-chevron" aria-hidden="true" />
                        </button>
                      </td>
                      <td className="company-cell">{lead.company}</td>
                      <td><Status value={lead.status} /></td>
                      <td className="owner-cell">{lead.owner}</td>
                      <td className="date-cell"><FollowUp value={lead.followUp} /></td>
                    </tr>)}
                  </tbody>
                </table>
              ) : (
                <div className="empty-state">
                  <Search aria-hidden="true" /><h2>No matching leads</h2>
                  <button type="button" className="button button-secondary" onClick={() => filterLeads('', 'All leads')}>Clear filters</button>
                </div>
              )}
              <div className="list-footer" role="status">
                {leads.length === workspace.data.leads.length ? `${leads.length} leads` : `${leads.length} of ${workspace.data.leads.length} leads`}
              </div>
            </section>
          </div>
          {showPanel && <aside key={creating ? 'new' : 'record'} className="record-pane" ref={panel} tabIndex={-1} aria-label={creating ? 'New lead' : 'Lead details'}>
            {creating ? <NewLead onSave={createLead} onClose={closePanel} /> : selected && (
              <LeadDetails lead={selected} index={selectedIndex} count={leads.length}
                converted={workspace.data.deals.some(deal => deal.leadId === selected.id)}
                onClose={closePanel} onSelect={index => setSelected(leads[index].id)}
                onUpdate={changes => workspace.updateLead(selected.id, changes)}
                onConvert={() => {
                  workspace.convert(selected);
                  switchView('Pipeline');
                  setSearch(selected.company);
                  requestAnimationFrame(() => document.getElementById('workspace-title')?.focus());
                }} />
            )}
          </aside>}
        </div>
      ) : <Pipeline deals={deals} search={query} onClear={() => setSearch('')} onStage={(deal, stage) => workspace.updateDeal(deal.id, { stage })} />}
    </main>
  </>;
}

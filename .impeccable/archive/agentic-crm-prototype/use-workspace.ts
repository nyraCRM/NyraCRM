'use client';

import { useEffect, useState } from 'react';
import { initial, type Deal, type Lead, type Workspace } from './records';

type Role = 'SDR' | 'AE';
const storageKey = 'agentic-crm.workspace.v1';
export function useWorkspace() {
  const [data, setData] = useState<Workspace>(initial);
  const [role, setRole] = useState<Role>('SDR');
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const saved = JSON.parse(raw);
        if (Array.isArray(saved.data?.leads) && Array.isArray(saved.data?.deals)) setData(saved.data);
        if (saved.role === 'AE') setRole('AE');
      }
    } catch { /* A fresh demo remains usable when storage is unavailable. */ }
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (!loaded) return;
    try { localStorage.setItem(storageKey, JSON.stringify({role, data})); } catch { /* Session-only demo. */ }
  }, [loaded, role, data]);
  function updateLead(id: string, changes: Partial<Lead>) {
    setData(prev => ({ ...prev, leads: prev.leads.map(l => l.id === id ? {...l,...changes} : l) }));
  }
  function updateDeal(id: string, changes: Partial<Deal>) {
    setData(prev => ({ ...prev, deals: prev.deals.map(d => d.id === id ? {...d,...changes} : d) }));
  }
  function addLead(lead: Lead) {
    setData(prev => ({ ...prev, leads: [lead, ...prev.leads] }));
  }
  function convert(lead: Lead) {
    setData(prev => {
      if (lead.status !== 'Qualified' || prev.deals.some(d => d.leadId === lead.id)) return prev;
      const deal: Deal = { id:'op-'+lead.id, leadId:lead.id, company:lead.company, contact:lead.name,
        owner:lead.owner, amount:0, stage:'Discovery', next:lead.followUp ? 'Follow up on '+lead.followUp : 'Schedule discovery' };
      return {...prev, deals:[deal,...prev.deals]};
    });
  }
  return { data, role, setRole, loaded, updateLead, updateDeal, addLead, convert };
}

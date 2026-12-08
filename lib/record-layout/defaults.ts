import type { LayoutEntry, RecordLayoutEntity } from "./types";

// Two-column record pages (components/crm/RecordGrid.tsx): MAIN cards stack in the wide left column
// — the record's own facts, in the order a rep reads them — and RAIL cards stack in the narrow right
// column — what's happened and what's attached, Salesforce's activity-rail convention. Order within
// each column is the order below.
const MAIN = 8;
const RAIL = 4;

export const DEFAULT_LEAD_LAYOUT: LayoutEntry[] = [
  { cardId: "lead.progression", span: MAIN },
  { cardId: "lead.contact_details", span: MAIN },
  { cardId: "lead.additional_details", span: MAIN },
  { cardId: "lead.activity", span: RAIL },
  { cardId: "lead.timeline", span: RAIL },
  { cardId: "lead.research_agents", span: RAIL },
];

export const DEFAULT_ACCOUNT_LAYOUT: LayoutEntry[] = [
  { cardId: "account.details", span: MAIN },
  { cardId: "account.contacts", span: MAIN },
  { cardId: "account.additional_details", span: MAIN },
  { cardId: "account.activity", span: RAIL },
  { cardId: "account.opportunities", span: RAIL },
  { cardId: "account.timeline", span: RAIL },
];

export const DEFAULT_CONTACT_LAYOUT: LayoutEntry[] = [
  { cardId: "contact.contact_details", span: MAIN },
  { cardId: "contact.additional_details", span: MAIN },
  { cardId: "contact.activity", span: RAIL },
  { cardId: "contact.opportunities", span: RAIL },
  { cardId: "contact.timeline", span: RAIL },
];

export const DEFAULT_OPPORTUNITY_LAYOUT: LayoutEntry[] = [
  { cardId: "opportunity.overview", span: MAIN },
  { cardId: "opportunity.meddpicc", span: MAIN },
  { cardId: "opportunity.additional_details", span: MAIN },
  { cardId: "opportunity.commercial", span: RAIL },
  { cardId: "opportunity.activity", span: RAIL },
  { cardId: "opportunity.attachments", span: RAIL },
  { cardId: "opportunity.timeline", span: RAIL },
];

export const DEFAULT_LAYOUTS: Record<RecordLayoutEntity, LayoutEntry[]> = {
  lead: DEFAULT_LEAD_LAYOUT,
  account: DEFAULT_ACCOUNT_LAYOUT,
  contact: DEFAULT_CONTACT_LAYOUT,
  opportunity: DEFAULT_OPPORTUNITY_LAYOUT,
};

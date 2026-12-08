/* Types for the record-detail-page "configurator mode" card layout system (admin org-wide default
   + per-user override — see lib/db/record-layout-settings.ts / lib/db/record-layout-prefs.ts). A
   layout is an ordered list of {cardId, span} entries per entity; span is a 1-12 grid-column count,
   not constrained to the picker UI's three presets — see lib/record-layout/defaults.ts's comment on
   why. */

export type RecordLayoutEntity = "lead" | "account" | "contact" | "opportunity";

/** minHeight is optional and in px, snapped to ROW_HEIGHT_UNIT by the admin designer's resize
 *  handle so cards stay visually symmetric — undefined means "auto", i.e. every layout saved
 *  before this field existed keeps rendering exactly as it did before. */
export type LayoutEntry = { cardId: string; span: number; minHeight?: number };

/** Every card ID that can appear on each entity's detail page, in no particular order — used to
 *  reconcile a stored layout against cards that exist in code but are missing from it (see
 *  resolveLayout()) and to drive the admin/per-user layout editor's card list. Card IDs reuse the
 *  existing customFieldDefs.section string where one already names this exact card (e.g.
 *  "lead.contact_details", "opportunity.meddpicc") — see lib/db/custom-fields.ts. */
export const RECORD_LAYOUT_CARD_IDS: Record<RecordLayoutEntity, string[]> = {
  lead: ["lead.progression", "lead.contact_details", "lead.activity", "lead.research_agents", "lead.additional_details", "lead.timeline"],
  account: [
    "account.details",
    "account.activity",
    "account.contacts",
    "account.opportunities",
    "account.additional_details",
    "account.timeline",
  ],
  contact: ["contact.contact_details", "contact.activity", "contact.opportunities", "contact.additional_details", "contact.timeline"],
  opportunity: [
    "opportunity.overview",
    "opportunity.timeline",
    "opportunity.meddpicc",
    "opportunity.activity",
    "opportunity.commercial",
    "opportunity.attachments",
    "opportunity.additional_details",
  ],
};

/** Human-readable label per card ID, for the admin/per-user layout editor. */
export const RECORD_LAYOUT_CARD_LABELS: Record<string, string> = {
  "lead.progression": "Lead Progression",
  "lead.contact_details": "Contact details",
  "lead.activity": "Activity",
  "lead.research_agents": "Research agents",
  "lead.additional_details": "Additional details",
  "lead.timeline": "Timeline",
  "account.details": "Details",
  "account.activity": "Activity",
  "account.contacts": "Contacts",
  "account.opportunities": "Opportunities",
  "account.additional_details": "Additional details",
  "account.timeline": "Timeline",
  "contact.contact_details": "Contact details",
  "contact.activity": "Activity",
  "contact.opportunities": "Opportunities",
  "contact.additional_details": "Additional details",
  "contact.timeline": "Timeline",
  "opportunity.overview": "Overview",
  "opportunity.timeline": "Timeline",
  "opportunity.meddpicc": "MEDDPICC",
  "opportunity.activity": "Activity",
  "opportunity.commercial": "Commercial",
  "opportunity.attachments": "Attachments",
  "opportunity.additional_details": "Additional details",
};

/** Fixed system cards that double as a customFieldDefs.section target — mirrors lib/db/
 *  custom-fields.ts's SECTIONS_BY_ENTITY *values* (not labels, RECORD_LAYOUT_CARD_LABELS above
 *  already has those). Duplicated here rather than imported since that module pulls in server-only
 *  DB schema imports and can't be used from a client component (the admin layout designer needs
 *  this to know which cards accept a dragged-in field). As of M154 every card on every entity
 *  accepts one — kept as an explicit list rather than "all of RECORD_LAYOUT_CARD_IDS" so a future
 *  card type defaults to NOT accepting fields until deliberately wired up (each card also needs a
 *  render + persist path, not just a drop target). Keep in sync if SECTIONS_BY_ENTITY changes. */
export const RECORD_LAYOUT_FIELD_SECTIONS: Record<RecordLayoutEntity, string[]> = {
  lead: ["lead.contact_details", "lead.progression", "lead.activity", "lead.research_agents", "lead.timeline"],
  account: ["account.details", "account.activity", "account.contacts", "account.opportunities", "account.timeline"],
  contact: ["contact.contact_details", "contact.activity", "contact.opportunities", "contact.timeline"],
  opportunity: [
    "opportunity.meddpicc",
    "opportunity.overview",
    "opportunity.commercial",
    "opportunity.attachments",
    "opportunity.activity",
    "opportunity.timeline",
  ],
};

export const RECORD_LAYOUT_ENTITIES: RecordLayoutEntity[] = ["lead", "account", "contact", "opportunity"];

export const RECORD_LAYOUT_ENTITY_LABELS: Record<RecordLayoutEntity, string> = {
  lead: "Lead",
  account: "Account",
  contact: "Contact",
  opportunity: "Opportunity",
};

/** Record pages render two independent columns (components/crm/RecordGrid.tsx): a wide main
 *  column and a narrow side rail. A card's stored span picks its column — anything up to 5/12 is
 *  the rail, wider is main — so layouts saved under the old 1/3 · 1/2 · Full picker keep working
 *  (1/3 → rail, 1/2 and Full → main) with no migration. */
export const RAIL_MAX_SPAN = 5;
export const isRailSpan = (span: number) => span <= RAIL_MAX_SPAN;

/** What the layout editor's picker writes. */
export const SPAN_PRESETS = [
  { label: "Main", span: 8 },
  { label: "Side", span: 4 },
] as const;

/** The unit a card's height snaps to when dragged in the admin designer, so two cards resized to
 *  the same multiple always end up the same height (px). */
export const ROW_HEIGHT_UNIT = 40;
export const MIN_ROWS = 3; // 120px — below this a card's own header alone won't fit
export const MAX_ROWS = 16; // 640px — generous ceiling, not a hard product constraint

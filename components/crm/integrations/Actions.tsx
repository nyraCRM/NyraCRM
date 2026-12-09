import { Fragment } from "react";
import { connectedIntegrations } from "@/lib/integrations/catalog";
import SyncLemlistButton from "../SyncLemlistButton";
import LemlistImportModal from "../LemlistImportModal";
import BuildQueueModal from "../BuildQueueModal";
import { LemlistLeadCard } from "../lemlist/LemlistLeadCard";
import { LemlistMark, LEMLIST_URL } from "../icons";
import EnrollInSequenceModal from "../EnrollInSequenceModal";
import type { LeadDetail } from "@/lib/data/leads";

type Slot = "dashboard" | "importLeads" | "buildQueue" | "tasks";
type Roles = { canEdit: boolean; canManage: boolean; isAdmin: boolean };
type Surfaces = Partial<Record<Slot, () => React.ReactNode>> & {
  leadAction?: (lead: LeadDetail) => React.ReactNode;
  leadCard?: (lead: LeadDetail, roles: Roles) => React.ReactNode;
};
const surfaces: Record<string, Surfaces> = {
  lemlist: {
    dashboard: () => <SyncLemlistButton />,
    importLeads: () => <LemlistImportModal />,
    buildQueue: () => <BuildQueueModal />,
    tasks: () => <a href="/o/tasks/lemlist" className="pillbtn"><LemlistMark size={14} />Lemlist tasks</a>,
    leadAction: (lead) => lead.lemlistCampaignId
      ? <a className="pillbtn" href={LEMLIST_URL} target="_blank" rel="noopener"><LemlistMark size={14} />View Lemlist campaign</a>
      : <EnrollInSequenceModal leadIds={[lead.key]} className="pillbtn" />,
    leadCard: (lead, roles) => <div style={{ marginTop: 16 }}><LemlistLeadCard email={lead.email} leadId={lead.key} roles={roles} /></div>,
  },
};

export function IntegrationActions({ slot }: { slot: Slot }) {
  return connectedIntegrations().filter(({ id }) => id !== "lemlist" && id !== "gojiberry").map(({ id }) => <Fragment key={id}>{surfaces[id]?.[slot]?.()}</Fragment>);
}

export function IntegrationLeadActions({ lead }: { lead: LeadDetail }) {
  return connectedIntegrations().filter(({ id }) => id !== "lemlist" && id !== "gojiberry").map(({ id }) => <Fragment key={id}>{surfaces[id]?.leadAction?.(lead)}</Fragment>);
}

export function IntegrationLeadCards({ lead, roles }: { lead: LeadDetail; roles: Roles }) {
  return connectedIntegrations().filter(({ id }) => id !== "lemlist" && id !== "gojiberry").map(({ id }) => <Fragment key={id}>{surfaces[id]?.leadCard?.(lead, roles)}</Fragment>);
}

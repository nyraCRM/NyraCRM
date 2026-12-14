import type { RecordLayoutEntity } from "@/lib/record-layout/types";

const CARD_ROWS: Record<RecordLayoutEntity, string[][]> = {
  lead: [
    ["lead.progression"],
    ["lead.contact_details", "lead.timeline"],
    ["lead.research_agents"],
    ["lead.additional_details"],
  ],
  account: [
    ["account.details", "account.activity"],
    ["account.contacts", "account.opportunities"],
    ["account.additional_details"],
    ["account.timeline"],
  ],
  contact: [
    ["contact.contact_details", "contact.activity"],
    ["contact.additional_details", "contact.opportunities"],
    ["contact.timeline"],
  ],
  opportunity: [
    ["opportunity.overview", "opportunity.commercial"],
    ["opportunity.contacts"],
    ["opportunity.meddpicc"],
    ["opportunity.activity", "opportunity.attachments"],
    ["opportunity.additional_details"],
    ["opportunity.timeline"],
  ],
};

export default function RecordGrid({
  entity,
  cardMap,
}: {
  entity: RecordLayoutEntity;
  cardMap: Record<string, React.ReactNode>;
}) {
  return (
    <div className="record-grid">
      {CARD_ROWS[entity].map((row) => (
        <div className="record-grid-row" key={row[0]}>
          {row.filter((id) => cardMap[id]).map((id) => (
            <div key={id} className="record-grid-cell">
              {cardMap[id]}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

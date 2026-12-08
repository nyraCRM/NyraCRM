/* Read-only body of the "Opportunities" list card, shared by Account and Contact (near-identical
   — Contact's adds an isPrimary badge and its own empty-state copy). See
   OpportunityOverviewCard.tsx's header comment for why cards get extracted like this. */
import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { Chip } from "@/components/crm/primitives";
import { money, stageColor } from "@/lib/crm-data";

export type OpportunityListItem = { id: string; name: string; stage: string; value: number; isPrimary?: boolean };

export default function OpportunitiesListCard({
  items,
  currency,
  emptyText = "No opportunities yet.",
}: {
  items: OpportunityListItem[];
  currency: string;
  emptyText?: string;
}) {
  if (items.length === 0) {
    return <div style={{ fontSize: 12, color: "var(--t55)", padding: "12px 18px" }}>{emptyText}</div>;
  }
  return (
    <>
      {items.map((o) => (
        <Link href={`/d/opportunities/${o.id}`} className="assoc link" key={o.id}>
          <span className="dot" style={{ background: stageColor[o.stage] }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 12.5, display: "flex", alignItems: "center", gap: 6 }}>
              {o.name}
              {o.isPrimary && <Chip icon="star">Primary</Chip>}
            </div>
            <div style={{ fontSize: 11, color: "var(--t55)" }}>
              {o.stage} · {money(o.value, currency)}
            </div>
          </div>
          <Icon name="chev" className="chev" />
        </Link>
      ))}
    </>
  );
}

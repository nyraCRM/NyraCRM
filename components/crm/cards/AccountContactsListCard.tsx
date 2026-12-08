/* Read-only body of Account's "Contacts" list card. See OpportunityOverviewCard.tsx's header
   comment for why cards get extracted like this. */
import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { AvG } from "@/components/crm/primitives";

export type AccountContactItem = { id: string; name: string; role: string };

export default function AccountContactsListCard({ items }: { items: AccountContactItem[] }) {
  if (items.length === 0) {
    return <div style={{ fontSize: 12, color: "var(--t55)", padding: "12px 18px" }}>No contacts yet.</div>;
  }
  return (
    <>
      {items.map((p, i) => (
        <Link href={`/d/contacts/${p.id}`} className="assoc link" key={p.id}>
          <AvG name={p.name} i={i} s={30} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 12.5 }}>{p.name}</div>
            <div style={{ fontSize: 11, color: "var(--t55)" }}>{p.role}</div>
          </div>
          <Icon name="chev" className="chev" />
        </Link>
      ))}
    </>
  );
}

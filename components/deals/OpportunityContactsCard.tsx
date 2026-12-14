import Link from "next/link";
import { Chip } from "@/components/crm/primitives";
import { addOpportunityContactForm, makeOpportunityContactPrimaryForm, removeOpportunityContactForm } from "@/app/d/actions";

export type OpportunityContactRow = { id: string; name: string; role: string; isPrimary: boolean };

/** Contacts on an opportunity. The checked row is the parent; it cannot be cleared or removed. */
export default function OpportunityContactsCard({
  opportunityId,
  contacts,
  candidates,
  canEdit,
}: {
  opportunityId: string;
  contacts: OpportunityContactRow[];
  candidates: { id: string; name: string }[];
  canEdit: boolean;
}) {
  return (
    <>
      {contacts.length === 0 && (
        <div style={{ fontSize: 12, color: "var(--t55)", padding: "12px 18px" }}>No contact yet. The first one you add becomes primary.</div>
      )}
      {contacts.map((c) => (
        <div className="assoc" key={c.id}>
          {canEdit ? (
            <form action={makeOpportunityContactPrimaryForm.bind(null, opportunityId, c.id)}>
              <button
                type="submit"
                aria-pressed={c.isPrimary}
                aria-label={c.isPrimary ? `${c.name} is the primary contact` : `Make ${c.name} the primary contact`}
                disabled={c.isPrimary}
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 4,
                  border: "1px solid var(--border)",
                  background: c.isPrimary ? "var(--p)" : "transparent",
                  color: "#fff",
                  fontSize: 12,
                  lineHeight: "16px",
                  padding: 0,
                  flexShrink: 0,
                }}
              >
                {c.isPrimary ? "✓" : ""}
              </button>
            </form>
          ) : (
            <span aria-hidden style={{ width: 18, textAlign: "center", color: "var(--p)" }}>{c.isPrimary ? "✓" : ""}</span>
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 12.5, display: "flex", alignItems: "center", gap: 6 }}>
              <Link href={`/d/contacts/${c.id}`}>{c.name || "Unnamed contact"}</Link>
              {c.isPrimary && <Chip>Primary</Chip>}
            </div>
            <div style={{ fontSize: 11, color: "var(--t55)" }}>{c.role}</div>
          </div>
          {canEdit && !c.isPrimary && (
            <form action={removeOpportunityContactForm.bind(null, opportunityId, c.id)}>
              <button type="submit" className="pillbtn">Remove</button>
            </form>
          )}
        </div>
      ))}
      {canEdit && candidates.length > 0 && (
        <form action={addOpportunityContactForm.bind(null, opportunityId)} style={{ display: "flex", gap: 8, alignItems: "end", padding: "12px 18px" }}>
          <div className="field" style={{ flex: 1 }}>
            <label htmlFor={`add-contact-${opportunityId}`}>Add a contact</label>
            <select id={`add-contact-${opportunityId}`} name="contactId" required defaultValue="">
              <option value="" disabled>Choose a contact</option>
              {candidates.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <button type="submit" className="pillbtn dark">Add</button>
        </form>
      )}
    </>
  );
}

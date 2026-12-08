"use client";
/* Admin -> Duplicates — finds Leads (same email) and Contacts (same email, same account) that
   already exist as separate rows, and merges them. M116 (NewLead.tsx/NewRecord.tsx) only warns at
   *create* time; this is the cleanup pass for whatever slipped in before that check existed. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { fmtDate } from "@/lib/format-date";
import { mergeLeadDuplicatesAction, mergeContactDuplicatesAction } from "@/app/admin/actions";

export type AdminLeadDuplicateGroup = {
  email: string;
  leads: { id: string; firstName: string; createdAt: Date | string }[];
};
export type AdminContactDuplicateGroup = {
  email: string;
  accountId: string;
  contacts: { id: string; firstName: string; lastName: string | null; createdAt: Date | string }[];
};

type ActionResult = { ok: boolean; message?: string; error?: string };

// Visually-hidden but screen-reader-accessible — no sr-only utility exists yet in this codebase
// for the two call sites below to justify one.
const srOnly: React.CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0,0,0,0)",
  whiteSpace: "nowrap",
  border: 0,
};

export default function DuplicatesAdmin({
  leadGroups,
  contactGroups,
}: {
  leadGroups: AdminLeadDuplicateGroup[];
  contactGroups: AdminContactDuplicateGroup[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function merge(kind: "lead" | "contact", keepId: string, mergeIds: string[]) {
    start(async () => {
      const r: ActionResult = kind === "lead" ? await mergeLeadDuplicatesAction(keepId, mergeIds) : await mergeContactDuplicatesAction(keepId, mergeIds);
      setMsg({ ok: r.ok, text: r.ok ? (r.message ?? "Merged.") : (r.error ?? "Failed.") });
      if (r.ok) router.refresh();
    });
  }

  const total = leadGroups.length + contactGroups.length;

  return (
    <div className="card">
      <div className="card-h">
        <h3>Possible duplicates</h3>
        <span className="chip">{total} group{total === 1 ? "" : "s"}</span>
      </div>
      <div style={{ padding: "0 18px 4px", fontSize: 12, color: "var(--t55)" }}>
        Leads sharing an email, and Contacts sharing an email within the same Account. Pick which
        record to keep — its activity, opportunities, and other links absorb the rest, and the
        merged-away records are deleted.
      </div>

      {msg && (
        <div
          style={{
            margin: "12px 18px 0",
            fontSize: 12,
            color: msg.ok ? "var(--mint)" : "var(--red)",
            background: `color-mix(in srgb, ${msg.ok ? "var(--mint)" : "var(--red)"} 10%, transparent)`,
            border: `1px solid color-mix(in srgb, ${msg.ok ? "var(--mint)" : "var(--red)"} 30%, transparent)`,
            borderRadius: "var(--r-md)",
            padding: "8px 11px",
          }}
        >
          {msg.text}
        </div>
      )}

      {total === 0 ? (
        <div style={{ padding: "24px 18px", color: "var(--t40)", fontSize: 12 }}>
          No duplicates found. New ones are already caught on create (see the warning on New Lead/Account/Contact).
        </div>
      ) : (
        <div style={{ padding: "14px 18px 18px", display: "flex", flexDirection: "column", gap: 22 }}>
          {leadGroups.length > 0 && (
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--t55)", marginBottom: 8 }}>
                Leads ({leadGroups.length})
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {leadGroups.map((g) => (
                  <LeadGroup key={g.email} group={g} pending={pending} onMerge={(keepId, mergeIds) => merge("lead", keepId, mergeIds)} />
                ))}
              </div>
            </div>
          )}
          {contactGroups.length > 0 && (
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--t55)", marginBottom: 8 }}>
                Contacts ({contactGroups.length})
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {contactGroups.map((g) => (
                  <ContactGroup key={`${g.accountId}:${g.email}`} group={g} pending={pending} onMerge={(keepId, mergeIds) => merge("contact", keepId, mergeIds)} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function GroupShell({ email, children }: { email: string; children: React.ReactNode }) {
  return (
    <div style={{ border: "1px solid var(--hair)", borderRadius: "var(--r-md)", padding: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12, color: "var(--t55)", marginBottom: 8 }}>
        <Icon name="alert" />
        <span>{email}</span>
      </div>
      {children}
    </div>
  );
}

function LeadGroup({
  group,
  pending,
  onMerge,
}: {
  group: AdminLeadDuplicateGroup;
  pending: boolean;
  onMerge: (keepId: string, mergeIds: string[]) => void;
}) {
  const [keepId, setKeepId] = useState(group.leads[0].id);
  const otherCount = group.leads.length - 1;
  return (
    <GroupShell email={group.email}>
      <div role="radiogroup" aria-label="Keep which record?" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {group.leads.map((l) => (
          <label key={l.id} style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 13, flexWrap: "wrap" }}>
            <input type="radio" name={`lead-${group.email}`} checked={keepId === l.id} onChange={() => setKeepId(l.id)} />
            <Link href={`/o/leads/${l.id}`} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 600 }}>
              {l.firstName}
              <span style={srOnly}> (opens in new tab)</span>
            </Link>
            <span style={{ color: "var(--t40)" }}>created {fmtDate(l.createdAt)}</span>
          </label>
        ))}
      </div>
      <div style={{ marginTop: 10 }}>
        <button
          className="pillbtn dark"
          disabled={pending}
          onClick={() => {
            if (!window.confirm(`Merge ${otherCount} duplicate(s) into this record? The other record(s) will be permanently deleted.`)) return;
            onMerge(keepId, group.leads.map((l) => l.id).filter((id) => id !== keepId));
          }}
        >
          {pending ? "Merging…" : `Keep selected, merge ${otherCount}`}
        </button>
      </div>
    </GroupShell>
  );
}

function ContactGroup({
  group,
  pending,
  onMerge,
}: {
  group: AdminContactDuplicateGroup;
  pending: boolean;
  onMerge: (keepId: string, mergeIds: string[]) => void;
}) {
  const [keepId, setKeepId] = useState(group.contacts[0].id);
  const otherCount = group.contacts.length - 1;
  return (
    <GroupShell email={group.email}>
      <div role="radiogroup" aria-label="Keep which record?" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {group.contacts.map((c) => (
          <label key={c.id} style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 13, flexWrap: "wrap" }}>
            <input type="radio" name={`contact-${group.accountId}-${group.email}`} checked={keepId === c.id} onChange={() => setKeepId(c.id)} />
            <Link href={`/d/contacts/${c.id}`} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 600 }}>
              {c.firstName}{c.lastName ? ` ${c.lastName}` : ""}
              <span style={srOnly}> (opens in new tab)</span>
            </Link>
            <span style={{ color: "var(--t40)" }}>created {fmtDate(c.createdAt)}</span>
          </label>
        ))}
      </div>
      <div style={{ marginTop: 10 }}>
        <button
          className="pillbtn dark"
          disabled={pending}
          onClick={() => {
            if (!window.confirm(`Merge ${otherCount} duplicate(s) into this record? The other record(s) will be permanently deleted.`)) return;
            onMerge(keepId, group.contacts.map((c) => c.id).filter((id) => id !== keepId));
          }}
        >
          {pending ? "Merging…" : `Keep selected, merge ${otherCount}`}
        </button>
      </div>
    </GroupShell>
  );
}

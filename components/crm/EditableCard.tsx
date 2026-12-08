"use client";
/* A record-detail-page card ("bubble") that can toggle its own body between read-only display and
   an inline edit form — the replacement for the old single big Edit modal
   (components/crm/EditLead.tsx / components/deals/NewRecord.tsx's "Edit" invocations, both
   removed). Each card on a page gets its own EditableCard instance, its own `fields`, and its own
   server action scoped to just those fields — see lib/db/leads-write.ts's/lib/db/deals-write.ts's
   partial-update write functions, which is what makes a card-scoped save safe.

   `locked` covers the one thing every EditableCard on every object must respect the same way:
   a record nobody actually created (no signed-in actor — see each detail page's `createdBy ===
   null` check) can't be edited here by anyone but an Admin. This is a client-side convenience
   (hides the pencil so a non-admin doesn't even see an affordance that would fail) — the real gate
   is server-side, in the action `action` calls. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FieldInput, type FieldCfg } from "./FieldInput";
import { EditPencil } from "./EditPencil";

type Result = { ok: true; message?: string } | { ok: false; error: string };

export default function EditableCard({
  title,
  fields,
  action,
  locked,
  lockedReason,
  editable = true,
  children,
  span = 7,
  minHeight,
  headerExtra,
}: {
  title: string;
  fields: FieldCfg[];
  action: (fd: FormData) => Promise<Result>;
  /** Hides the edit affordance entirely — see the file header comment for what this means. */
  locked?: boolean;
  lockedReason?: string;
  /** False when there's no editing possible at all right now — not signed in, or no database
   *  connected (the standing "demo mode" case every write-path feature in this app already has).
   *  Distinct from `locked`: this hides BOTH the edit icon and the "System-created" chip, since
   *  neither affordance means anything if there's no session to act with in the first place. */
  editable?: boolean;
  /** The read-only display, shown whenever not editing — unchanged from what the page already
   *  rendered before this component existed. */
  children: React.ReactNode;
  /** 1-12 grid-column span within the parent .gridcfg grid (configurator mode — see
   *  components/crm/RecordGrid.tsx). Default 7 matches this card's old hardcoded .gc1 weight, for
   *  any caller not yet passing a resolved layout span. */
  span?: number;
  /** Optional min-height (px) from the resolved layout entry — see lib/record-layout/types.ts.
   *  Undefined = auto, unchanged from this card's pre-M151-follow-up behavior. */
  minHeight?: number;
  /** Extra header-row content shown to the left of the edit toggle, always (not gated by
   *  `editable`) — e.g. a count chip or a "New Contact" button a card had in its title bar before
   *  it grew an edit form (M154). Rendered inside the same `.r` flex row as the toggle. */
  headerExtra?: React.ReactNode;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    start(async () => {
      const res = await action(fd);
      if (res.ok) {
        setEditing(false);
        router.refresh();
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <div className="card" style={{ gridColumn: `span ${span}`, minHeight }}>
      <div className="card-h">
        <h2>{title}</h2>
        {(headerExtra || editable) && (
          <div className="r">
            {headerExtra}
            {editable &&
              (locked ? (
                <span className="chip" title={lockedReason ?? "System-created record — an Admin can edit it"}>
                  System-created
                </span>
              ) : (
                !editing && (
                  <button type="button" className="tab editbtn" onClick={() => { setError(null); setEditing(true); }}>
                    <EditPencil /> Edit
                  </button>
                )
              ))}
          </div>
        )}
      </div>

      {editing ? (
        <form onSubmit={submit} style={{ padding: "16px 18px" }}>
          <div className="fieldgrid">
            {fields.map((f) => <FieldInput key={f.name} f={f} />)}
          </div>
          {error && (
            <div style={{ marginTop: 10 }}>
              <span className="err">{error}</span>
            </div>
          )}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
            <button type="button" className="pillbtn" onClick={() => { setError(null); setEditing(false); }} disabled={pending}>
              Cancel
            </button>
            <button type="submit" className="pillbtn dark" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      ) : (
        children
      )}
    </div>
  );
}

"use client";
/* Renders the Timeline card's activity rows on every record detail page (Lead/Opportunity/
   Account/Contact) — was inlined and duplicated 4x before. Notes stay collapsed until a row is
   clicked (long call transcripts/notes otherwise dominate the card); a manually-logged entry
   (source: "manual" — the Log Activity button, or the dialer drawer) can be edited or deleted
   once expanded. A lemlist/dialer-synced entry has no such controls — it reflects external
   system state and editing it here would just drift back out of sync on the next sync.

   Delete uses the app's own confirm modal (not window.confirm — stylistically alien to the rest
   of this app's dialog system) plus a client-side undo window: confirming doesn't call
   deleteAction immediately, it shows a "Deleted — Undo" row for UNDO_WINDOW_MS and only fires the
   real delete once that expires without an undo click. There's no server-side soft-delete (no
   trash/restore) — this is a lighter-weight recoverability net for the common case of an
   accidental click, not a full undo-anything system. */
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./icons";
import { Select } from "./Select";
import { typeMeta } from "@/lib/crm-data";
import { toDatetimeLocalValue } from "@/lib/format-date";
import type { TimelineItem } from "@/lib/data/timeline";

const UNDO_WINDOW_MS = 6000;

function DeleteConfirmModal({
  item,
  onCancel,
  onConfirm,
}: {
  item: TimelineItem;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 380 }}>
        <div className="modal-h">
          <span className="ic">
            <Icon name={typeMeta[item.type]?.icon ?? "note"} />
          </span>
          <div>
            <h3>Delete this entry?</h3>
            <span className="sub">{item.title}</span>
          </div>
          <button type="button" className="x" onClick={onCancel} aria-label="Close">
            <Icon name="x" />
          </button>
        </div>
        <div className="modal-b">
          <p style={{ fontSize: 12.5, color: "var(--t55)", margin: 0 }}>
            You&rsquo;ll have a few seconds to undo this before it&rsquo;s removed for good.
          </p>
        </div>
        <div className="modal-f">
          <div className="sp" />
          <button type="button" className="pillbtn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="pillbtn danger" onClick={onConfirm}>
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}

type Result = { ok: true; message?: string; id?: string } | { ok: false; error: string };
export type EditActivityAction = (interactionId: string, fd: FormData) => Promise<Result>;
export type DeleteActivityAction = (interactionId: string) => Promise<Result>;

const TYPES = [
  { value: "call", label: "Call", icon: "phone" as const },
  { value: "email", label: "Email", icon: "mail" as const },
  { value: "sms", label: "Text", icon: "message" as const },
  { value: "meeting", label: "Meeting", icon: "calendar" as const },
  { value: "note", label: "Note", icon: "note" as const },
];

function EditActivityModal({
  item,
  action,
  onClose,
}: {
  item: TimelineItem;
  action: EditActivityAction;
  onClose: () => void;
}) {
  const router = useRouter();
  const [type, setType] = useState(item.type as "call" | "email" | "sms" | "meeting" | "note");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    start(async () => {
      const res = await action(item.id, fd);
      if (res.ok) {
        onClose();
        router.refresh();
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <div className="modal-overlay" onClick={() => !pending && onClose()}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="modal-h">
          <span className="ic">
            <Icon name={TYPES.find((t) => t.value === type)?.icon ?? "note"} />
          </span>
          <div>
            <h3>Edit activity</h3>
            <span className="sub">{item.title}</span>
          </div>
          <button type="button" className="x" onClick={onClose} aria-label="Close" disabled={pending}>
            <Icon name="x" />
          </button>
        </div>

        <div className="modal-b">
          <div className="field full">
            <label>Type</label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {TYPES.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  className={"tab" + (type === t.value ? " on" : "")}
                  onClick={() => setType(t.value as typeof type)}
                >
                  <Icon name={t.icon} /> {t.label}
                </button>
              ))}
            </div>
            <input type="hidden" name="type" value={type} />
          </div>

          <div className="fgrid" style={{ marginTop: 12 }}>
            {(type === "call" || type === "email" || type === "sms") && (
              <div className="field">
                <label htmlFor="ea-direction">Direction</label>
                <Select
                  id="ea-direction"
                  name="direction"
                  defaultValue={item.direction}
                  options={[
                    { value: "outbound", label: "Outbound" },
                    { value: "inbound", label: "Inbound" },
                  ]}
                />
              </div>
            )}
            <div className="field">
              <label htmlFor="ea-occurredAt">Date &amp; time</label>
              <input id="ea-occurredAt" name="occurredAt" type="datetime-local" defaultValue={toDatetimeLocalValue(item.occurredAtRaw)} />
            </div>
            <div className="field full">
              <label htmlFor="ea-subject">Subject</label>
              <input id="ea-subject" name="subject" defaultValue={item.subjectRaw ?? ""} />
            </div>
            <div className="field full">
              <label htmlFor="ea-body">Notes</label>
              <textarea id="ea-body" name="body" rows={4} defaultValue={item.text} />
            </div>
          </div>
        </div>

        <div className="modal-f">
          {error && <span className="err">{error}</span>}
          <div className="sp" />
          <button type="button" className="pillbtn" onClick={onClose} disabled={pending}>
            Cancel
          </button>
          <button type="submit" className="pillbtn dark" disabled={pending}>
            {pending ? "Saving…" : "Save changes"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function Timeline({
  items,
  editAction,
  deleteAction,
}: {
  items: TimelineItem[];
  editAction?: EditActivityAction;
  deleteAction?: DeleteActivityAction;
}) {
  const router = useRouter();
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<TimelineItem | null>(null);
  const [confirming, setConfirming] = useState<TimelineItem | null>(null);
  const [pendingDeleteIds, setPendingDeleteIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const undoTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  if (items.length === 0) {
    return <div style={{ fontSize: 12, color: "var(--t55)", padding: "12px 18px" }}>No interactions logged yet.</div>;
  }

  // Confirming doesn't delete immediately — it starts an UNDO_WINDOW_MS timer and shows a
  // "Deleted — Undo" row in the meantime (see file header). The real deleteAction only fires once
  // that timer elapses without an undo click.
  function beginDelete(item: TimelineItem) {
    if (!deleteAction) return;
    setConfirming(null);
    setError(null);
    setPendingDeleteIds((s) => new Set(s).add(item.id));
    undoTimers.current[item.id] = setTimeout(() => {
      delete undoTimers.current[item.id];
      start(async () => {
        const res = await deleteAction(item.id);
        setPendingDeleteIds((s) => {
          const next = new Set(s);
          next.delete(item.id);
          return next;
        });
        if (res.ok) router.refresh();
        else setError(res.error);
      });
    }, UNDO_WINDOW_MS);
  }

  function undoDelete(itemId: string) {
    const timer = undoTimers.current[itemId];
    if (timer) {
      clearTimeout(timer);
      delete undoTimers.current[itemId];
    }
    setPendingDeleteIds((s) => {
      const next = new Set(s);
      next.delete(itemId);
      return next;
    });
  }

  return (
    <>
      {items.map((item) => {
        if (pendingDeleteIds.has(item.id)) {
          return (
            <div key={item.id} className="tl-undo">
              <span>Deleted &ldquo;{item.title}&rdquo;</span>
              <button type="button" onClick={() => undoDelete(item.id)}>
                Undo
              </button>
            </div>
          );
        }
        const m = typeMeta[item.type] ?? typeMeta.note;
        const open = openId === item.id;
        return (
          <div key={item.id} className="tl">
            <div className="ic" style={{ background: m.c + "18", color: m.c }}>
              <Icon name={m.icon} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <button type="button" className="tl-head" onClick={() => setOpenId(open ? null : item.id)}>
                <div className="top">
                  <span className="ttl">{item.title}</span>
                  <span className="when">{item.date}</span>
                  <Icon name="chev" className={"tl-chev" + (open ? " open" : "")} />
                </div>
              </button>
              {open && (
                <>
                  <div className="tx">{item.text || "No notes."}</div>
                  <div className="tl-foot">
                    <span>
                      {item.type}
                      {item.contactName ? " · " + item.contactName : ""}
                    </span>
                    {item.editable && (editAction || deleteAction) && (
                      <span className="tl-actions">
                        {editAction && (
                          <button type="button" className="tl-action" onClick={() => { setError(null); setEditing(item); }}>
                            Edit
                          </button>
                        )}
                        {deleteAction && (
                          <button type="button" className="tl-action danger" onClick={() => setConfirming(item)} disabled={pending}>
                            Delete
                          </button>
                        )}
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        );
      })}
      {error && (
        <div style={{ padding: "8px 18px" }}>
          <span className="err">{error}</span>
        </div>
      )}
      {editing && editAction && (
        <EditActivityModal item={editing} action={editAction} onClose={() => setEditing(null)} />
      )}
      {confirming && (
        <DeleteConfirmModal item={confirming} onCancel={() => setConfirming(null)} onConfirm={() => beginDelete(confirming)} />
      )}
    </>
  );
}

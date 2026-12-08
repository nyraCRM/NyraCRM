"use client";
/* Generic confirm/cancel dialog — reuses the app's own .modal-overlay/.modal pattern instead of
   window.confirm() (same reasoning as Timeline.tsx's DeleteConfirmModal earlier this session:
   window.confirm is stylistically alien to the rest of this app's dialog system). Not the same
   component as Timeline's — that one is tightly coupled to a single TimelineItem (icon/title) and
   has its own undo-window copy; this one is for bulk list-view actions (delete N records) where
   there's no per-item identity to show and no undo-delay semantics. */
import { Icon } from "./icons";

export default function ConfirmModal({
  title,
  description,
  confirmLabel = "Delete",
  danger = true,
  pending = false,
  onCancel,
  onConfirm,
}: {
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  pending?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="modal-overlay" onClick={() => !pending && onCancel()}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 380 }}>
        <div className="modal-h">
          <div>
            <h3>{title}</h3>
          </div>
          <button type="button" className="x" onClick={onCancel} aria-label="Close" disabled={pending}>
            <Icon name="x" />
          </button>
        </div>
        <div className="modal-b">
          <p style={{ fontSize: 12.5, color: "var(--t55)", margin: 0 }}>{description}</p>
        </div>
        <div className="modal-f">
          <div className="sp" />
          <button type="button" className="pillbtn" onClick={onCancel} disabled={pending}>
            Cancel
          </button>
          <button type="button" className={"pillbtn" + (danger ? " danger" : " dark")} onClick={onConfirm} disabled={pending}>
            {pending ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

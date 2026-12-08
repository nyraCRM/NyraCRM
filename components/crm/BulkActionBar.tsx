"use client";
/* "N selected" strip shown above a list-view table once useRowSelection's selected set is
   non-empty. Actions are passed as children (already-built buttons, e.g. .pillbtn variants) rather
   than a rigid {label,onClick}[] config — matches this codebase's general composition-over-
   configuration preference (EditableCard's children-as-read-only-view is the same idea). */
import { Icon } from "./icons";

export default function BulkActionBar({
  count,
  onClear,
  children,
}: {
  count: number;
  onClear: () => void;
  children: React.ReactNode;
}) {
  if (count === 0) return null;
  return (
    <div className="bulkbar">
      <span className="bulkbar-count">{count} selected</span>
      <div className="bulkbar-actions">{children}</div>
      <button type="button" className="bulkbar-clear" onClick={onClear} aria-label="Clear selection">
        <Icon name="x" />
      </button>
    </div>
  );
}

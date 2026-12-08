"use client";

/** Local, per-view search box — filters whatever records the caller is currently displaying
 *  (a table, board, or feed) by whatever fields it decides are searchable. Distinct from the
 *  global command palette (top-right, ⌘K) which searches across every object at once; this stays
 *  scoped to one records display and lives directly above it. */
export default function RecordSearch({
  value,
  onChange,
  placeholder = "Search…",
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="field" style={{ maxWidth: 320, marginBottom: 12 }}>
      <input
        type="search"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={placeholder}
      />
    </div>
  );
}

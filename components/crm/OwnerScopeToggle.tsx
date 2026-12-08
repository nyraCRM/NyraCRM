"use client";
/* "My records" / "All" scope toggle — sits next to RecordSearch above a list/board, same local
   client-state filter pattern (no server round-trip, no persisted preference — matches how the
   search box already works). Hidden entirely when there's no real signed-in user to scope to
   (demo mode, or a caller with no ownerId concept) — same convention AccountsTable's
   `editableFor: null` already uses for "there's nobody to check permissions against". */
export type OwnerScope = "mine" | "all";

export default function OwnerScopeToggle({
  scope,
  onChange,
  hidden,
}: {
  scope: OwnerScope;
  onChange: (s: OwnerScope) => void;
  /** True when there's no real current user (demo mode) — nothing to scope "mine" against. */
  hidden?: boolean;
}) {
  if (hidden) return null;
  return (
    <div className="scope-toggle" role="group" aria-label="Filter by owner">
      <button type="button" className={"scope-btn" + (scope === "mine" ? " on" : "")} onClick={() => onChange("mine")}>
        My records
      </button>
      <button type="button" className={"scope-btn" + (scope === "all" ? " on" : "")} onClick={() => onChange("all")}>
        All
      </button>
    </div>
  );
}

"use client";
/* Shared row-selection state for list-view checkbox multi-select (Leads/Contacts/Accounts/
   Opportunities tables). Mirrors the exact Set<string> pattern components/crm/BuildQueueModal.tsx
   already uses for its own campaign-leads checkbox picker — proven in this codebase, just lifted
   out into a hook so four independent table components can share it instead of reimplementing the
   same toggle/toggleAll logic four times. */
import { useMemo, useState } from "react";

export function useRowSelection(visibleIds: string[]) {
  const [selected, setSelected] = useState<Set<string>>(new Set());

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Selects/deselects every row matching the current search filter, not just the visible
  // paginated page — all four tables already fetch their full filtered result set client-side and
  // paginate with .slice(), so this is free to compute and matches what "select all" means in most
  // apps (Gmail's "select all N conversations" being the closest analogue).
  function toggleAll() {
    setSelected((s) => (s.size === visibleIds.length && visibleIds.length > 0 ? new Set() : new Set(visibleIds)));
  }

  function clear() {
    setSelected(new Set());
  }

  const isAllSelected = useMemo(
    () => visibleIds.length > 0 && visibleIds.every((id) => selected.has(id)),
    [visibleIds, selected]
  );

  return { selected, toggle, toggleAll, clear, isAllSelected };
}

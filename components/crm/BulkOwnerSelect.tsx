"use client";
/* Mass Update — owner-reassignment dropdown for a list view's BulkActionBar. Selecting a name
   applies immediately (no separate "Apply" button) — same one-step pattern OwnerCell already uses
   for a single record's owner reassignment. */
import { Select } from "@/components/crm/Select";

export default function BulkOwnerSelect({
  users,
  onApply,
  disabled,
}: {
  users: { id: string; name: string }[];
  onApply: (ownerId: string) => void;
  disabled?: boolean;
}) {
  if (users.length === 0) return null;
  return (
    <Select
      defaultValue=""
      disabled={disabled}
      ariaLabel="Set owner for selected records"
      size="sm"
      style={{ minWidth: 140 }}
      placeholder="Set owner…"
      options={users.map((u) => ({ value: u.id, label: u.name }))}
      onChange={(v) => {
        if (v) onApply(v);
      }}
    />
  );
}

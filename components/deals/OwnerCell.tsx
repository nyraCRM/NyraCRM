"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setAccountOwnerAction } from "@/app/d/actions";
import { Select } from "@/components/crm/Select";

/* Account owner cell. When editable (the current user owns the account, or is a Manager/Admin) it
   renders a reassign dropdown; reassigning cascades the whole book (contacts + opportunities). */
export default function OwnerCell({
  accountId,
  ownerId,
  ownerName,
  users,
  editable,
}: {
  accountId: string;
  ownerId: string | null;
  ownerName: string | null;
  users: { id: string; name: string }[];
  editable: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);

  if (!editable) return <span style={{ color: "var(--t55)" }}>{ownerName ?? "Unassigned"}</span>;

  return (
    <span style={{ display: "inline-flex", flexDirection: "column", gap: 2 }}>
      <Select
        defaultValue={ownerId ?? ""}
        disabled={pending}
        ariaLabel="Account owner"
        size="sm"
        style={{ maxWidth: 160 }}
        placeholder="Unassigned"
        options={users.map((u) => ({ value: u.id, label: u.name }))}
        onChange={(to) => {
          if (!to || to === ownerId) return;
          setErr(null);
          start(async () => {
            const r = await setAccountOwnerAction(accountId, to);
            if (r.ok) router.refresh();
            else setErr(r.error);
          });
        }}
      />
      {err && <span style={{ fontSize: 10, color: "#EF4444" }}>{err}</span>}
    </span>
  );
}

"use client";
/* "Edit layout" affordance on each record detail page — lets any signed-in user reorder/resize
   their own view of the page's cards (per-user override, on top of the admin's org-wide default;
   see app/actions/record-layout-prefs.ts and lib/record-layout/resolve.ts). Collapsed by default so
   it doesn't clutter the page for the common case of never touching it. */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import RecordLayoutEditor, { type ExtraCard } from "@/components/crm/RecordLayoutEditor";
import { saveRecordLayoutPrefs, resetRecordLayoutPrefs } from "@/app/actions/record-layout-prefs";
import type { LayoutEntry, RecordLayoutEntity } from "@/lib/record-layout/types";

export default function RecordLayoutToggle({
  entity,
  resolvedLayout,
  extraCards,
  hasOwnOverride,
}: {
  entity: RecordLayoutEntity;
  resolvedLayout: LayoutEntry[];
  /** This entity's custom bubbles (M149) — see RecordLayoutEditor's own prop of the same name. */
  extraCards?: ExtraCard[];
  /** Whether this user already has their own override for this entity — controls whether "Use
   *  workspace default" is offered (nothing to reset to otherwise). */
  hasOwnOverride: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  async function save(e: RecordLayoutEntity, layout: LayoutEntry[]) {
    const res = await saveRecordLayoutPrefs(e, layout);
    if (res.ok) router.refresh();
    return res;
  }

  async function reset(e: RecordLayoutEntity) {
    const res = await resetRecordLayoutPrefs(e);
    if (res.ok) router.refresh();
    return res;
  }

  return (
    <div>
      <button type="button" className="pillbtn" onClick={() => setOpen((v) => !v)}>
        <Icon name="grid" />
        {open ? "Close layout editor" : "Edit layout"}
      </button>
      {open && (
        <div className="card" style={{ marginTop: 10, padding: 16, maxWidth: 480 }}>
          <RecordLayoutEditor
            entity={entity}
            initialLayout={resolvedLayout}
            extraCards={extraCards}
            onSave={save}
            onReset={hasOwnOverride ? reset : undefined}
            resetLabel="Use workspace default"
          />
        </div>
      )}
    </div>
  );
}

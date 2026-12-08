"use client";
import { useState, useTransition } from "react";
import { Icon } from "@/components/crm/icons";

type FloqerEnrichResult = { ok: true; filled: string[] } | { ok: false; error: string };

/** "Enrich with Floqer" — sits in the Contact details card, next to the LinkedIn row it reads
 *  from. Only usable when the lead already has a LinkedIn URL on file (the only input Floqer's
 *  published Shortcut currently accepts) — callers pass `hasLinkedin={false}` to render an
 *  explanatory note instead of a dead button. */
export default function FloqerEnrichButton({
  action,
  hasLinkedin,
  disabled,
}: {
  action: () => Promise<FloqerEnrichResult>;
  hasLinkedin: boolean;
  disabled?: boolean;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<FloqerEnrichResult | null>(null);

  if (!hasLinkedin) {
    return <div style={{ fontSize: 11.5, color: "var(--t55)" }}>Add a LinkedIn URL above to enable Floqer enrichment.</div>;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-start" }}>
      <button
        type="button"
        className="pillbtn"
        disabled={disabled || pending}
        onClick={() => {
          setResult(null);
          start(async () => {
            setResult(await action());
          });
        }}
      >
        <Icon name="sparkles" />
        {pending ? "Enriching…" : "Enrich with Floqer"}
      </button>
      {result?.ok && result.filled.length > 0 && (
        <div style={{ fontSize: 11.5, color: "#3DD680" }}>Filled in: {result.filled.join(", ")}.</div>
      )}
      {result?.ok && result.filled.length === 0 && (
        <div style={{ fontSize: 11.5, color: "var(--t55)" }}>No new data — nothing found, or every field was already filled.</div>
      )}
      {result && !result.ok && <div style={{ fontSize: 11.5, color: "#EF4444" }}>{result.error}</div>}
    </div>
  );
}

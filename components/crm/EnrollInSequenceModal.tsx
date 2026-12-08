"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon, LemlistMark } from "./icons";
import { fetchLemlistCampaigns, enrollLeadsInCampaign } from "@/app/o/leads/lemlist-actions";
import type { LemlistCampaign } from "@/lib/lemlist/client";

export default function EnrollInSequenceModal({
  leadIds,
  label = "Add to Lemlist campaign",
  className = "pillbtn dark",
  disabled,
}: {
  leadIds: string[];
  label?: string;
  className?: string;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [campaigns, setCampaigns] = useState<LemlistCampaign[]>([]);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ enrolled: number; skipped: number; blocked: number; failed: number; errors: { name: string; reason: string }[] } | null>(null);

  function openModal() {
    setError(null);
    setResult(null);
    setQuery("");
    setCampaigns([]);
    setOpen(true);
    start(async () => {
      const res = await fetchLemlistCampaigns();
      if (res.ok) setCampaigns(res.data);
      else setError(res.error);
    });
  }

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? campaigns.filter((c) => c.name.toLowerCase().includes(q)) : campaigns;
  }, [campaigns, query]);

  function pick(c: LemlistCampaign) {
    setError(null);
    start(async () => {
      const res = await enrollLeadsInCampaign(leadIds, c.id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setResult(res.data);
      router.refresh();
    });
  }

  return (
    <>
      <button type="button" className={className} onClick={openModal} disabled={disabled || leadIds.length === 0}>
        <LemlistMark size={14} />
        {label}
      </button>
      {open && (
        <div className="modal-overlay" onClick={() => !pending && setOpen(false)}>
          <div className="modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-h">
              <span className="ic">
                <LemlistMark size={16} />
              </span>
              <div>
                <h3>Add to sequence</h3>
                <span className="sub">
                  {leadIds.length} lead{leadIds.length === 1 ? "" : "s"} · built in Lemlist
                </span>
              </div>
              <button type="button" className="x" onClick={() => !pending && setOpen(false)} aria-label="Close">
                <Icon name="x" />
              </button>
            </div>
            <div className="modal-b">
              {error && (
                <div className="note" style={{ marginBottom: 12 }}>
                  <Icon name="sparkles" />
                  <span>{error}</span>
                </div>
              )}
              {result ? (
                <div>
                  <p style={{ margin: "0 0 10px", fontSize: 13 }}>
                    {result.enrolled} enrolled
                    {result.skipped ? ` · ${result.skipped} already in a sequence` : ""}
                    {result.blocked ? ` · ${result.blocked} missing email or phone` : ""}
                    {result.failed ? ` · ${result.failed} failed` : ""}
                  </p>
                  {result.errors.length > 0 && (
                    <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: "var(--t55)" }}>
                      {result.errors.map((e, i) => (
                        <li key={i}>
                          {e.name}: {e.reason}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <>
                  <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--t55)" }}>
                    Needs an email and a phone on each lead. Sequences stay in Lemlist.
                  </p>
                  <div className="field full" style={{ marginBottom: 12 }}>
                    <input
                      type="search"
                      placeholder="Search campaigns…"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </div>
                  {pending && campaigns.length === 0 && !error && (
                    <div style={{ fontSize: 13, color: "var(--t55)", padding: "12px 2px" }}>Loading campaigns…</div>
                  )}
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 320, overflowY: "auto" }}>
                    {visible.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="card link"
                        style={{ padding: "10px 14px", textAlign: "left", display: "flex", alignItems: "center", gap: 10 }}
                        onClick={() => pick(c)}
                        disabled={pending}
                      >
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{c.name}</span>
                        <span className="chip" style={{ marginLeft: "auto" }}>{c.status}</span>
                      </button>
                    ))}
                    {!pending && !error && visible.length === 0 && (
                      <div style={{ fontSize: 12, color: "var(--t40)", padding: "12px 2px" }}>
                        {campaigns.length === 0 ? "No CRM-linked campaigns found." : `No campaigns match "${query}".`}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
            <div className="modal-f">
              <div className="sp" />
              <button type="button" className="pillbtn" onClick={() => setOpen(false)} disabled={pending}>
                {result ? "Done" : "Cancel"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

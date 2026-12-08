"use client";
/* Build a native power-dial queue from a lemlist campaign (Phase 2, docs/twilio-dialer.md) —
   campaign-pick -> hydrate -> checkbox multi-select -> submit, modeled directly on
   components/crm/LemlistImportModal.tsx's proven pattern. Two differences from that modal:
   (1) only *active* (running) campaigns are offered — a queue only makes sense against a
   currently-sending sequence; (2) a lead already imported is still selectable (the queue resolves
   it to the existing Lead rather than skipping it, unlike a straight import). */
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon, LemlistMark } from "./icons";
import { fetchLemlistCampaigns, fetchLemlistCampaignLeads, type LemlistLeadRow } from "@/app/o/leads/lemlist-actions";
import { buildDialQueue } from "@/app/o/calls/queue-actions";
import type { LemlistCampaign } from "@/lib/lemlist/client";

type Step = "campaigns" | "leads";

export default function BuildQueueModal() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("campaigns");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [campaigns, setCampaigns] = useState<LemlistCampaign[]>([]);
  const [campaignQuery, setCampaignQuery] = useState("");
  const [campaign, setCampaign] = useState<LemlistCampaign | null>(null);

  const [rows, setRows] = useState<LemlistLeadRow[]>([]);
  const [leadQuery, setLeadQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  function reset() {
    setStep("campaigns");
    setError(null);
    setCampaigns([]);
    setCampaignQuery("");
    setCampaign(null);
    setRows([]);
    setLeadQuery("");
    setSelected(new Set());
  }

  function openModal() {
    reset();
    setOpen(true);
    start(async () => {
      const res = await fetchLemlistCampaigns();
      if (res.ok) setCampaigns(res.data);
      else setError(res.error);
    });
  }

  function close() {
    if (pending) return;
    setOpen(false);
  }

  function pickCampaign(c: LemlistCampaign) {
    setCampaign(c);
    setStep("leads");
    setError(null);
    start(async () => {
      const res = await fetchLemlistCampaignLeads(c.id, { withTasks: true });
      if (res.ok) setRows(res.data);
      else setError(res.error);
    });
  }

  // Active campaigns only — a queue only makes sense against a currently-sending sequence.
  const activeCampaigns = useMemo(() => campaigns.filter((c) => c.status.toLowerCase() === "running"), [campaigns]);
  const visibleCampaigns = useMemo(() => {
    const q = campaignQuery.trim().toLowerCase();
    return q ? activeCampaigns.filter((c) => c.name.toLowerCase().includes(q)) : activeCampaigns;
  }, [activeCampaigns, campaignQuery]);

  const visibleRows = useMemo(() => {
    const q = leadQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.firstName, r.lastName, r.email, r.companyName, r.jobTitle].filter(Boolean).some((v) => v!.toLowerCase().includes(q))
    );
  }, [rows, leadQuery]);

  // Unlike LemlistImportModal, a lead with no phone at all can't usefully be queued — that's the
  // only hard exclusion here (an already-imported lead is still fine, see the file comment).
  const queueable = rows.filter((r) => r.email && r.firstName && r.phone);

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected((s) => (s.size === queueable.length ? new Set() : new Set(queueable.map((r) => r.id))));
  }

  function submit() {
    const picked = rows.filter((r) => selected.has(r.id));
    start(async () => {
      const res = await buildDialQueue(picked);
      if (res.ok) {
        setOpen(false);
        router.refresh();
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <>
      <button className="pillbtn grad" onClick={openModal}>
        <LemlistMark size={14} />
        Build queue from Lemlist
      </button>

      {open && (
        <div className="modal-overlay" onClick={close}>
          <div className="modal" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-h">
              <span className="ic">
                <LemlistMark size={16} />
              </span>
              <div>
                <h3>Build dial queue</h3>
                <span className="sub">{step === "campaigns" ? "Pick an active campaign" : campaign?.name}</span>
              </div>
              <button type="button" className="x" onClick={close} aria-label="Close">
                <Icon name="x" />
              </button>
            </div>

            {step === "campaigns" && (
              <>
                <div className="modal-b">
                  {error && (
                    <div className="note" style={{ marginBottom: 12 }}>
                      <Icon name="sparkles" />
                      <span>{error}</span>
                    </div>
                  )}
                  {!error && (
                    <div className="field full" style={{ marginBottom: 12 }}>
                      <input type="search" placeholder="Search campaigns…" value={campaignQuery} onChange={(e) => setCampaignQuery(e.target.value)} />
                    </div>
                  )}
                  {pending && campaigns.length === 0 && !error && (
                    <div style={{ fontSize: 13, color: "var(--t55)", padding: "12px 2px" }}>Loading campaigns…</div>
                  )}
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 320, overflowY: "auto" }}>
                    {visibleCampaigns.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="card link"
                        style={{ padding: "10px 14px", textAlign: "left", display: "flex", alignItems: "center", gap: 10 }}
                        onClick={() => pickCampaign(c)}
                      >
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{c.name}</span>
                        <span className="chip" style={{ marginLeft: "auto" }}>{c.status}</span>
                      </button>
                    ))}
                    {!pending && !error && visibleCampaigns.length === 0 && (
                      <div style={{ fontSize: 12, color: "var(--t40)", padding: "12px 2px" }}>
                        {campaigns.length === 0
                          ? "No CRM-linked campaigns found."
                          : activeCampaigns.length === 0
                            ? "No active (running) campaigns — a queue needs one that's currently sending."
                            : `No active campaigns match "${campaignQuery}".`}
                      </div>
                    )}
                  </div>
                </div>
                <div className="modal-f">
                  <div className="sp" />
                  <button type="button" className="pillbtn" onClick={close}>
                    Cancel
                  </button>
                </div>
              </>
            )}

            {step === "leads" && (
              <>
                <div className="modal-b">
                  {error && (
                    <div className="note" style={{ marginBottom: 12 }}>
                      <Icon name="sparkles" />
                      <span>{error}</span>
                    </div>
                  )}
                  {pending && rows.length === 0 && !error && (
                    <div style={{ fontSize: 13, color: "var(--t55)", padding: "12px 2px" }}>
                      Loading leads — this can take a few seconds for larger campaigns…
                    </div>
                  )}
                  {!pending && !error && rows.length > 0 && (
                    <>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                        <input type="search" placeholder="Search these leads…" value={leadQuery} onChange={(e) => setLeadQuery(e.target.value)} style={{ flex: 1 }} />
                        <button type="button" className="tab" onClick={toggleAll} disabled={queueable.length === 0}>
                          {selected.size === queueable.length && queueable.length > 0 ? "Deselect all" : "Select all"}
                        </button>
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 320, overflowY: "auto" }}>
                        {visibleRows.map((r) => {
                          const disabled = !r.email || !r.firstName || !r.phone;
                          return (
                            <label
                              key={r.id}
                              style={{
                                display: "flex", alignItems: "center", gap: 10, padding: "8px 10px",
                                borderRadius: "var(--r-sm)", opacity: disabled ? 0.5 : 1,
                                cursor: disabled ? "default" : "pointer",
                                background: selected.has(r.id) ? "var(--hair)" : undefined,
                              }}
                            >
                              <input type="checkbox" checked={selected.has(r.id)} disabled={disabled} onChange={() => toggle(r.id)} />
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                                  {[r.firstName, r.lastName].filter(Boolean).join(" ") || "(no name)"}
                                </div>
                                <div style={{ fontSize: 11, color: "var(--t55)" }}>
                                  {[r.jobTitle, r.companyName].filter(Boolean).join(" · ") || "—"}
                                  {r.phone ? ` · ${r.phone}` : " · no phone on file"}
                                </div>
                              </div>
                              {r.alreadyImported && <span className="chip">Already a lead</span>}
                            </label>
                          );
                        })}
                        {visibleRows.length === 0 && (
                          <div style={{ fontSize: 12, color: "var(--t40)", padding: "12px 2px" }}>No leads match &ldquo;{leadQuery}&rdquo;.</div>
                        )}
                      </div>
                    </>
                  )}
                  {!pending && !error && rows.length === 0 && (
                    <div style={{ fontSize: 12, color: "var(--t40)", padding: "12px 2px" }}>No leads found in this campaign.</div>
                  )}
                </div>
                <div className="modal-f">
                  <button type="button" className="pillbtn" onClick={() => setStep("campaigns")} disabled={pending}>
                    <Icon name="arrowleft" />
                    Back
                  </button>
                  <div className="sp" />
                  <button type="button" className="pillbtn grad" onClick={submit} disabled={pending || selected.size === 0}>
                    <Icon name="bolt" />
                    {pending ? "Building…" : `Queue ${selected.size} lead${selected.size === 1 ? "" : "s"}`}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

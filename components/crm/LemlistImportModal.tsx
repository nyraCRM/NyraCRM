"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon, LemlistMark } from "./icons";
import {
  fetchLemlistCampaigns,
  fetchLemlistCampaignLeads,
  findLemlistLeadByEmail,
  importLemlistLeads,
  type LemlistLeadRow,
} from "@/app/o/leads/lemlist-actions";
import type { LemlistCampaign, LemlistLeadProfile } from "@/lib/lemlist/client";

type Step = "campaigns" | "leads" | "result";

export default function LemlistImportModal() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("campaigns");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [campaigns, setCampaigns] = useState<LemlistCampaign[]>([]);
  const [campaignQuery, setCampaignQuery] = useState("");
  const [campaign, setCampaign] = useState<LemlistCampaign | null>(null);

  const [emailQuery, setEmailQuery] = useState("");
  const [emailSearching, setEmailSearching] = useState(false);
  const [emailNotFound, setEmailNotFound] = useState(false);
  const [fromEmailSearch, setFromEmailSearch] = useState(false);

  const [rows, setRows] = useState<LemlistLeadRow[]>([]);
  const [leadQuery, setLeadQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const [result, setResult] = useState<{ imported: number; skipped: number } | null>(null);

  function reset() {
    setStep("campaigns");
    setError(null);
    setCampaigns([]);
    setCampaignQuery("");
    setCampaign(null);
    setEmailQuery("");
    setEmailSearching(false);
    setEmailNotFound(false);
    setFromEmailSearch(false);
    setRows([]);
    setLeadQuery("");
    setSelected(new Set());
    setResult(null);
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
    setFromEmailSearch(false);
    setStep("leads");
    setError(null);
    start(async () => {
      const res = await fetchLemlistCampaignLeads(c.id);
      if (res.ok) setRows(res.data);
      else setError(res.error);
    });
  }

  function searchByEmail() {
    const email = emailQuery.trim();
    if (!email) return;
    setError(null);
    setEmailNotFound(false);
    setEmailSearching(true);
    start(async () => {
      try {
        const res = await findLemlistLeadByEmail(email);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        if (!res.data) {
          setEmailNotFound(true);
          return;
        }
        setCampaign(null);
        setFromEmailSearch(true);
        setRows([res.data]);
        setSelected(res.data.alreadyImported || !res.data.email ? new Set() : new Set([res.data.id]));
        setStep("leads");
      } finally {
        setEmailSearching(false);
      }
    });
  }

  const visibleCampaigns = useMemo(() => {
    const q = campaignQuery.trim().toLowerCase();
    return q ? campaigns.filter((c) => c.name.toLowerCase().includes(q)) : campaigns;
  }, [campaigns, campaignQuery]);

  const visibleRows = useMemo(() => {
    const q = leadQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.firstName, r.lastName, r.email, r.companyName, r.jobTitle]
        .filter(Boolean)
        .some((v) => v!.toLowerCase().includes(q))
    );
  }, [rows, leadQuery]);

  const importable = rows.filter((r) => !r.alreadyImported && r.email);

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected((s) => (s.size === importable.length ? new Set() : new Set(importable.map((r) => r.id))));
  }

  function submit() {
    const picked: LemlistLeadProfile[] = rows.filter((r) => selected.has(r.id));
    start(async () => {
      const res = await importLemlistLeads(picked);
      if (res.ok) {
        setResult(res.data);
        setStep("result");
        router.refresh();
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <>
      <button className="pillbtn" onClick={openModal}>
        <LemlistMark size={14} />
        Import from Lemlist
      </button>

      {open && (
        <div className="modal-overlay" onClick={close}>
          <div className="modal" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-h">
              <span className="ic">
                <LemlistMark size={16} />
              </span>
              <div>
                <h3>Import from Lemlist</h3>
                <span className="sub">
                  {step === "campaigns" && "Pick a campaign, or find one lead by email"}
                  {step === "leads" && (fromEmailSearch ? "Search result" : campaign?.name)}
                  {step === "result" && "Done"}
                </span>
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
                  <div style={{ marginBottom: 14 }}>
                    <div style={{ fontSize: 11, color: "var(--t40)", marginBottom: 6 }}>Find one lead by email</div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <input
                        type="email"
                        placeholder="name@company.com"
                        value={emailQuery}
                        onChange={(e) => {
                          setEmailQuery(e.target.value);
                          setEmailNotFound(false);
                        }}
                        onKeyDown={(e) => e.key === "Enter" && searchByEmail()}
                        style={{ flex: 1 }}
                      />
                      <button type="button" className="pillbtn" onClick={searchByEmail} disabled={emailSearching || !emailQuery.trim()}>
                        {emailSearching ? "Searching…" : "Find"}
                      </button>
                    </div>
                    {emailSearching && (
                      <div style={{ fontSize: 11, color: "var(--t40)", marginTop: 6 }}>
                        This can take a moment — checking every campaign for that email.
                      </div>
                    )}
                    {emailNotFound && (
                      <div style={{ fontSize: 11.5, color: "var(--t55)", marginTop: 6 }}>
                        No lemlist lead found with that email — checked every campaign they could
                        be enrolled in. If they&rsquo;re only in Unibox (a reply, not an enrolled
                        lead), this won&rsquo;t find them; enroll them in a campaign first, or add
                        them manually.
                      </div>
                    )}
                  </div>
                  <div style={{ fontSize: 11, color: "var(--t40)", marginBottom: 6 }}>Or pick a campaign</div>
                  {!error && (
                    <div className="field full" style={{ marginBottom: 12 }}>
                      <input
                        type="search"
                        placeholder="Search campaigns…"
                        value={campaignQuery}
                        onChange={(e) => setCampaignQuery(e.target.value)}
                      />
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
                        {campaigns.length === 0 ? "No CRM-linked campaigns found." : `No campaigns match "${campaignQuery}".`}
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
                        <input
                          type="search"
                          placeholder="Search these leads…"
                          value={leadQuery}
                          onChange={(e) => setLeadQuery(e.target.value)}
                          style={{ flex: 1 }}
                        />
                        <button type="button" className="tab" onClick={toggleAll} disabled={importable.length === 0}>
                          {selected.size === importable.length && importable.length > 0 ? "Deselect all" : "Select all"}
                        </button>
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 320, overflowY: "auto" }}>
                        {visibleRows.map((r) => {
                          const disabled = r.alreadyImported || !r.email;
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
                              <input
                                type="checkbox"
                                checked={selected.has(r.id)}
                                disabled={disabled}
                                onChange={() => toggle(r.id)}
                              />
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                                  {[r.firstName, r.lastName].filter(Boolean).join(" ") || "(no name)"}
                                </div>
                                <div style={{ fontSize: 11, color: "var(--t55)" }}>
                                  {[r.jobTitle, r.companyName].filter(Boolean).join(" · ") || "—"}
                                  {r.email ? ` · ${r.email}` : " · no email on file"}
                                </div>
                              </div>
                              {r.alreadyImported && <span className="chip">Already imported</span>}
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
                    {pending ? "Importing…" : `Import ${selected.size} lead${selected.size === 1 ? "" : "s"}`}
                  </button>
                </div>
              </>
            )}

            {step === "result" && result && (
              <>
                <div className="modal-b">
                  <div className="note">
                    <Icon name="check" />
                    <span>
                      Imported <b>{result.imported}</b> lead{result.imported === 1 ? "" : "s"}.
                      {result.skipped > 0 && (
                        <>
                          {" "}
                          Skipped <b>{result.skipped}</b> — already a lead/contact, or missing a name/email.
                        </>
                      )}
                    </span>
                  </div>
                </div>
                <div className="modal-f">
                  <div className="sp" />
                  <button type="button" className="pillbtn grad" onClick={close}>
                    Done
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

"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { enrichExistingLead } from "@/app/o/leads/actions";

export default function PersonEnrichButton({ id }: { id: string }) {
  const [provider, setProvider] = useState<"Treg" | "Prospeo">("Treg");
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  return <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
    <label htmlFor="lead-enrichment-provider">Enrichment provider</label>
    <select id="lead-enrichment-provider" value={provider} onChange={e => setProvider(e.target.value as "Treg" | "Prospeo")} disabled={pending}><option>Treg</option><option>Prospeo</option></select>
    <button className="pillbtn" type="button" disabled={pending} onClick={() => { setMessage(""); start(async () => { try { const r = await enrichExistingLead(id, provider); setMessage(r.ok ? r.filled.length ? `Filled: ${r.filled.join(", ")}.` : "No new eligible fields found." : r.error); if (r.ok) router.refresh(); } catch { setMessage("Enrichment failed. Please try again."); } }); }}>{pending ? "Enriching…" : "Enrich"}</button>
    <span style={{ fontSize: 12, color: "var(--t55)" }}>Provider charges may apply. Existing values are kept.</span>
    {message && <span role="status" style={{ fontSize: 12 }}>{message}</span>}
  </div>;
}

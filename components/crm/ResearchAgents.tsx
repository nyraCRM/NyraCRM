"use client";

import { useState } from "react";
import Link from "next/link";

export default function ResearchAgents({ leadId, company }: { leadId: string; company: string }) {
  const [copied, setCopied] = useState("");
  const prompt = `Research ${company} for the Nyra lead with ID ${leadId}. First read its CRM fields and recent activity using Nyra MCP. Research the company using sources you can access. Separate observations from suggestions and cite a URL or Nyra activity ID for every finding. Show me the brief for review. Only after I approve it, call save_lead_research to save it on the lead. Do not overwrite CRM fields.`;
  return (
    <section className="card" aria-labelledby="research-title">
      <div className="card-h"><h2 id="research-title">Research with your assistant</h2></div>
      <div className="card-b">
        <p style={{ margin: "0 0 12px", lineHeight: 1.5 }}>
          Ask your connected AI assistant to research this lead and prepare a sourced brief. Approved briefs appear in the timeline.
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button className="pillbtn dark" type="button" onClick={async () => {
            try { await navigator.clipboard.writeText(prompt); setCopied("Prompt copied"); }
            catch { setCopied("Select the prompt below to copy it"); }
          }}>Copy research prompt</button>
          <Link href="/o/assistant" className="pillbtn">Connect an assistant</Link>
        </div>
        <p aria-live="polite" style={{ margin: "8px 0 0" }}>{copied}</p>
        <details style={{ marginTop: 8 }}><summary>View prompt</summary><p>{prompt}</p></details>
      </div>
    </section>
  );
}

import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import { listWarmLeads } from "@/lib/engine/warm-leads";
import { hasDb } from "@/lib/db/client";

/* Engine → Warm leads (lib/engine/warm-leads.ts): who showed interest recently, warmest first. */
export const dynamic = "force-dynamic";
export const metadata = { title: "Warm leads — Nyra" };

const WINDOWS = [7, 14, 30];
const ago = (d: Date) => {
  const h = Math.floor((Date.now() - d.getTime()) / 3_600_000);
  return h < 1 ? "just now" : h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
};

export default async function WarmLeadsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const sp = await searchParams;
  const days = WINDOWS.includes(Number(sp.days)) ? Number(sp.days) : 7;
  const rows = await listWarmLeads(days);
  const waiting = rows.filter((r) => !r.followedUp);
  return (
    <>
      <Hero
        eyebrow={<>Engine <Sep /> warm leads</>}
        lead="Who to reach"
        res="today."
        stats={rows.length ? `${waiting.length} waiting on you · ${rows.length - waiting.length} already followed up · last ${days} days` : undefined}
        actions={
          <div style={{ display: "flex", gap: 6 }}>
            {WINDOWS.map((d) => (
              <Link key={d} href={d === 7 ? "/e" : `/e?days=${d}`} className={"pillbtn" + (d === days ? " dark" : "")}>
                {d} days
              </Link>
            ))}
          </div>
        }
      />
      {!hasDb() ? (
        <div className="note"><Icon name="sparkles" /><span>Connect a database to see warm leads.</span></div>
      ) : !rows.length ? (
        <div className="note">
          <Icon name="sparkles" />
          <span>Nobody showed interest in the last {days} days. Replies, link clicks, LinkedIn accepts and Gojiberry intent land here as they arrive.</span>
        </div>
      ) : (
        <div className="card">
          <div className="card-h">
            <h3>Warmest first</h3>
            <div className="r"><span className="chip">{rows.length}</span></div>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ fontSize: 12.5, width: "100%" }}>
              <thead>
                <tr><th style={{ textAlign: "left" }}>Person</th><th style={{ textAlign: "left" }}>What they did</th><th style={{ textAlign: "left" }}>When</th><th /></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.leadId} style={r.followedUp ? { opacity: 0.6 } : undefined}>
                    <td>
                      <Link href={`/o/leads/${r.leadId}`} style={{ fontWeight: 600 }}>{r.name}</Link>
                      <div style={{ color: "var(--t55)" }}>{[r.title, r.company].filter(Boolean).join(" · ") || r.status}</div>
                    </td>
                    <td style={{ maxWidth: 420 }}>
                      {r.signal}
                      <span style={{ color: "var(--t55)" }}> · {r.channel}{r.signals > 1 ? ` · ${r.signals} signals` : ""}</span>
                      {r.snippet && <div style={{ color: "var(--t55)", fontStyle: "italic" }}>“{r.snippet}”</div>}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {ago(r.at)}
                      {r.followedUp && <div style={{ color: "var(--t55)" }}>followed up</div>}
                    </td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      {r.linkedin && <a className="pillbtn" href={r.linkedin} target="_blank" rel="noopener">LinkedIn</a>}
                      {r.email && <a className="pillbtn" href={`mailto:${r.email}`}><Icon name="mail" />Email</a>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <div style={{ height: 24 }} />
    </>
  );
}

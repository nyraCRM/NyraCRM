"use client";
/* Enrichment page's "Website signals" card — the trigger for lib/signals/site-profile.ts (ported
   from Harvey's profile stage). Two states: signals not enabled yet (admins add the lead fields),
   then a "profile the next batch" button. Cohorts are built as Saved Views on the Leads page over
   the sig_* fields this writes. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./icons";
import { Chip } from "./primitives";
import { enableSiteSignals, profileLeadSites } from "@/app/o/enrichment/actions";

const SIGNAL_CHIPS = ["Hiring", "Google · Meta · LinkedIn ads", "Tech stack", "Pricing page", "AI crawler policy", "Content freshness"];

export default function SiteSignalsCard({ enabled, admin }: { enabled: boolean; admin: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  function run(kind: "enable" | "profile") {
    setMessage(null);
    start(async () => {
      if (kind === "enable") {
        const res = await enableSiteSignals();
        setMessage(res.ok ? `Added ${res.created} signal field${res.created === 1 ? "" : "s"} to leads.` : res.error);
      } else {
        const res = await profileLeadSites();
        setMessage(
          res.ok
            ? res.profiled === 0
              ? "Every lead has been profiled."
              : `Profiled ${res.profiled} lead${res.profiled === 1 ? "" : "s"} (${res.unreachable} without a reachable site). ${res.remaining} left.`
            : res.error
        );
      }
      router.refresh();
    });
  }

  return (
    <div className="card vcard">
      <div className="vh">
        <span className="vlogo" style={{ background: "linear-gradient(135deg,#F28B68,#E24AF2)" }}>
          <Icon name="bolt" />
        </span>
        <div style={{ flex: 1 }}>
          <div className="vn">Website signals</div>
          <div className="vt">
            Reads each lead&rsquo;s company site — homepage, robots.txt, sitemap, careers page — for reasons to
            reach out now. Free, no model calls. Build cohorts from them as Saved Views on Leads.
          </div>
        </div>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
          {message && <span style={{ fontSize: 11.5, color: "var(--t55)" }}>{message}</span>}
          {enabled ? (
            <button type="button" className="pillbtn dark" onClick={() => run("profile")} disabled={pending}>
              <Icon name="bolt" />
              {pending ? "Profiling…" : "Profile next 15 leads"}
            </button>
          ) : admin ? (
            <button type="button" className="pillbtn dark" onClick={() => run("enable")} disabled={pending}>
              <Icon name="plus" />
              {pending ? "Adding…" : "Enable website signals"}
            </button>
          ) : (
            <span style={{ fontSize: 11.5, color: "var(--t55)" }}>An admin needs to enable these first.</span>
          )}
        </span>
      </div>
      <div className="vres">
        {SIGNAL_CHIPS.map((c) => (
          <Chip key={c}>{c}</Chip>
        ))}
      </div>
    </div>
  );
}

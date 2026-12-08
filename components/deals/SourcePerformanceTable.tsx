"use client";
/* Reports → Source performance table. Any source that has opportunities opens (chevron on its
   name) into the list of those deals, biggest first, each linking to its opportunity record. A
   source with no opportunities yet has nothing to open, so it shows no toggle. Several sources can
   be open at once. */
import { Fragment, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { StageBadge } from "@/components/crm/primitives";
import { MorphName } from "@/components/crm/RecordMorph";
import { money } from "@/lib/crm-data";
import type { SourcePerformance } from "@/lib/data/deals";

export default function SourcePerformanceTable({ sources, currency }: { sources: SourcePerformance[]; currency: string }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (source: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(source)) next.delete(source);
      else next.add(source);
      return next;
    });

  return (
    <div className="tablewrap">
      <table>
        <thead>
          <tr>
            <th>Source</th>
            <th className="num">Leads</th>
            <th className="num">Opportunities</th>
            <th className="num">Win rate</th>
            <th className="num">Won</th>
            <th className="num">Open pipeline (weighted)</th>
          </tr>
        </thead>
        <tbody>
          {sources.length === 0 && (
            <tr>
              <td colSpan={6} style={{ color: "var(--t40)", fontSize: 12 }}>No sources tracked yet.</td>
            </tr>
          )}
          {sources.map((s) => {
            const isOpen = open.has(s.source);
            const panelId = `src-opps-${s.source.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;
            return (
              <Fragment key={s.source}>
                <tr className={"srcrow" + (isOpen ? " open" : "")} style={{ opacity: s.source === "No source" ? 0.6 : 1 }}>
                  <td style={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                    {s.opps.length > 0 ? (
                      <button
                        type="button"
                        className="srctoggle"
                        aria-expanded={isOpen}
                        aria-controls={panelId}
                        onClick={() => toggle(s.source)}
                      >
                        <Icon name="chev" />
                        {s.source}
                      </button>
                    ) : (
                      <span className="srcname">{s.source}</span>
                    )}
                  </td>
                  <td className="num">{s.leadCount}</td>
                  <td className="num">{s.oppCount}</td>
                  <td className="num">{s.winRate == null ? "—" : `${Math.round(s.winRate * 100)}%`}</td>
                  <td className="num" style={{ fontFamily: "var(--mono)" }}>{money(s.wonValue, currency)}</td>
                  <td className="num" style={{ fontFamily: "var(--mono)", color: "var(--t55)" }}>{money(Math.round(s.weightedValue), currency)}</td>
                </tr>
                {isOpen && (
                  <tr className="srcopps" id={panelId}>
                    <td colSpan={6}>
                      <ul>
                        {s.opps.map((o) => (
                          <li key={o.id}>
                            <Link href={`/d/opportunities/${o.id}`}>
                              <MorphName kind="opportunity" id={o.id}>
                                <span className="srcopp-name">{o.name}</span>
                              </MorphName>
                              <span className="srcopp-acct">{o.account}</span>
                              <StageBadge s={o.stage} />
                              <span className="srcopp-val">{money(o.value, currency)}</span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}


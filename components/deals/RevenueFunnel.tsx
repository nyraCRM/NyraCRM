"use client";

import { useState } from "react";
import type { FunnelData } from "@/lib/data/deals";
import { moneyShort } from "@/lib/crm-data";

type Mode = "count" | "value";

export default function RevenueFunnel({
  data,
  title = "Revenue funnel",
  valueToggle = true,
  currency = "USD",
  formatValue = (n: number) => moneyShort(n, currency),
  emptyMessage = "No opportunities yet.",
}: {
  data: FunnelData;
  title?: string;
  valueToggle?: boolean;
  currency?: string;
  formatValue?: (n: number) => string;
  emptyMessage?: string;
}) {
  const [mode, setMode] = useState<Mode>("count");
  const useValue = valueToggle && mode === "value";
  const val = (bucket: { count: number; value: number }) => useValue ? bucket.value : bucket.count;
  const fmt = (value: number) => useValue ? formatValue(value) : String(value);
  const max = Math.max(0, ...data.stages.map(val));
  const hasRecords = data.stages.some((stage) => stage.count > 0);

  return (
    <div className="card">
      <div className="card-h">
        <h2>{title}</h2>
        {valueToggle && <div className="r"><div className="tabs" style={{ margin: 0, padding: 3 }}>
          <button type="button" aria-pressed={mode === "count"} className={"tab" + (mode === "count" ? " on" : "")} onClick={() => setMode("count")}>Count</button>
          <button type="button" aria-pressed={mode === "value"} className={"tab" + (mode === "value" ? " on" : "")} onClick={() => setMode("value")}>Value</button>
        </div></div>}
      </div>
      {!hasRecords ? <div className="dashboard-card-body" style={{ color: "var(--t55)" }}>{emptyMessage}</div> : (
        <div className="dashboard-card-body funnel-flow">
          <p className="funnel-flow-intro">{useValue ? "Value of records that reached each stage, including those that moved on." : "Records that reached each stage, including those that moved on."}</p>
          <div className="funnel-flow-head" aria-hidden="true"><span>Stage</span><span>Reached</span><span>Pending</span><span>Dropped</span></div>
          <div role="table" aria-label={`${title} by stage`}>
            {data.stages.map((stage, i) => {
              const reached = val(stage);
              return <div className="funnel-flow-row" role="row" key={`${stage.label}-${i}`}>
                <div className="funnel-flow-stage" role="rowheader">{stage.label}</div>
                <div className="funnel-flow-reached" role="cell" aria-label={`Reached ${fmt(reached)}`}>
                  <div className="funnel-flow-track" aria-hidden="true"><div style={{ width: `${max ? reached / max * 100 : 0}%` }} /></div>
                  <strong>{fmt(reached)}</strong>
                </div>
                {([['Pending', stage.pending], ['Dropped', stage.dropped]] as const).map(([label, bucket]) => <div className="funnel-flow-outcome" role="cell" key={label} aria-label={`${label}: ${bucket ? `${fmt(val(bucket))}, ${reached ? (val(bucket) / reached * 100).toFixed(1) : '0'}%` : 'none'}`}>
                  <span>{label}</span><b>{bucket ? fmt(val(bucket)) : "—"}</b>{bucket && <small>{reached ? (val(bucket) / reached * 100).toFixed(1) : '0'}%</small>}
                </div>)}
              </div>;
            })}
          </div>
        </div>
      )}
    </div>
  );
}

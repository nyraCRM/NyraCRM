import type { LayoutEntry, RecordLayoutEntity } from "./types";

/** Widens the last card of any row that doesn't reach 12 columns so every row ends flush on the
 *  right edge. Called by RecordGrid on the cards actually present for this record, so a
 *  conditionally-absent card (e.g. Lead Progression after conversion) can't leave a hole. Free span choice (1/3, 1/2, Full in any order) otherwise leaves holes — a 1/2 next
 *  to a 1/3 strands a 1/6 gap and every following row starts misaligned with the one above. Render
 *  only; the saved layout keeps the spans the user picked. */
export function packRows(layout: LayoutEntry[]): LayoutEntry[] {
  const out = layout.map((e) => ({ ...e, span: Math.min(12, Math.max(1, e.span)) }));
  let used = 0;
  out.forEach((e, i) => {
    if (used + e.span > 12) {
      out[i - 1].span += 12 - used;
      used = 0;
    }
    used += e.span;
  });
  if (out.length) out[out.length - 1].span += 12 - used;
  return out;
}

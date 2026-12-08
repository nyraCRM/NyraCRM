/* Shared date formatting — was duplicated identically in lib/data/leads.ts and lib/data/deals.ts. */

/** "29 Jul" — coarse dates where time-of-day doesn't matter (record created/opened, MSA dates). */
export function fmtDate(d: Date | string | null): string {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** "29 Jul, 14:32" — Timeline/activity entries, where several can land on the same day and the
 *  time is what tells them apart. */
export function fmtDateTime(d: Date | string | null): string {
  if (!d) return "—";
  const date = new Date(d);
  const day = date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${day}, ${time}`;
}

/** "3 days ago" / "Yesterday" / "Today", falling back to "29 Jul" once it's over a week old — for
 *  a "time since last activity" column, where recency reads better than an exact date until it's
 *  stale. Was duplicated in lib/data/leads.ts; moved here so lib/data/deals.ts can use the same
 *  one without a circular import between the two (leads.ts already imports from deals.ts). */
export function timeAgo(d: Date | string): string {
  const days = Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** "2026-07-30T17:25" in the viewer's local time — the value/defaultValue an
 *  <input type="datetime-local"> needs. A plain date input can't carry a time at all, which
 *  silently zeroed an entry's time to midnight the moment someone edited its subject without
 *  touching the date. */
export function toDatetimeLocalValue(d: Date | string): string {
  const date = new Date(d);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

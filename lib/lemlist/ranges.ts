/* Calendar-range presets for the dashboard's Lemlist stats filter. Weeks run Monday–Sunday.
   Computed against the server clock (Vercel runs UTC) — good enough for a dashboard filter;
   not meant to match a rep's local timezone precisely. */

export type StatsRangeKey = "today" | "this_week" | "last_week" | "this_month";

export const STATS_RANGE_KEYS: StatsRangeKey[] = ["today", "this_week", "last_week", "this_month"];

export const STATS_RANGE_LABELS: Record<StatsRangeKey, string> = {
  today: "Today",
  this_week: "This week",
  last_week: "Last week",
  this_month: "This month",
};

function startOfDay(d: Date): Date {
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  return out;
}

function endOfDay(d: Date): Date {
  const out = new Date(d);
  out.setHours(23, 59, 59, 999);
  return out;
}

/** Monday of the week containing `d`. */
function startOfWeek(d: Date): Date {
  const out = startOfDay(d);
  const sinceMonday = (out.getDay() + 6) % 7; // Mon=0 .. Sun=6
  out.setDate(out.getDate() - sinceMonday);
  return out;
}

export function statsRange(key: StatsRangeKey, now: Date = new Date()): { startDate: string; endDate: string } {
  let start: Date;
  let end: Date;

  switch (key) {
    case "today":
      start = startOfDay(now);
      end = endOfDay(now);
      break;
    case "this_week":
      start = startOfWeek(now);
      end = endOfDay(now);
      break;
    case "last_week": {
      const thisWeekStart = startOfWeek(now);
      start = new Date(thisWeekStart);
      start.setDate(start.getDate() - 7);
      end = new Date(thisWeekStart);
      end.setDate(end.getDate() - 1);
      end = endOfDay(end);
      break;
    }
    case "this_month":
      start = startOfDay(new Date(now.getFullYear(), now.getMonth(), 1));
      end = endOfDay(now);
      break;
  }

  return { startDate: start.toISOString(), endDate: end.toISOString() };
}

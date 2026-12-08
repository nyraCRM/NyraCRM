/* When the engine may send: a sequence's sending window (HH:mm–HH:mm) on its allowed weekdays
   (1 = Monday … 7 = Sunday), in its own IANA timezone. Pure functions — tested in
   scripts/outreach-smoke.ts. */

type Local = { y: number; m: number; d: number; hh: number; mm: number; dow: number };

function local(at: Date, tz: string): Local {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" })
      .formatToParts(at)
      .map((p) => [p.type, p.value])
  );
  const dow = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[parts.weekday as string] ?? 1;
  return { y: +parts.year, m: +parts.month, d: +parts.day, hh: +parts.hour, mm: +parts.minute, dow };
}

/** UTC instant of a wall-clock time in `tz` (two-pass offset correction handles DST edges). */
function zoned(y: number, m: number, d: number, hh: number, mm: number, tz: string): Date {
  let t = Date.UTC(y, m - 1, d, hh, mm);
  for (let i = 0; i < 2; i++) {
    const l = local(new Date(t), tz);
    const shown = Date.UTC(l.y, l.m - 1, l.d, l.hh, l.mm);
    t += Date.UTC(y, m - 1, d, hh, mm) - shown;
  }
  return new Date(t);
}

const mins = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
};

export type Window = { timezone: string; windowStart: string; windowEnd: string; sendDays: number[] };

export function inWindow(at: Date, w: Window): boolean {
  const l = local(at, w.timezone);
  const now = l.hh * 60 + l.mm;
  return w.sendDays.includes(l.dow) && now >= mins(w.windowStart) && now < mins(w.windowEnd);
}

/** The first moment at or after `from` that falls inside the window. */
export function nextWindowStart(from: Date, w: Window): Date {
  if (inWindow(from, w)) return from;
  const start = mins(w.windowStart);
  for (let i = 0; i < 15; i++) {
    const day = local(new Date(from.getTime() + i * 86_400_000), w.timezone);
    const candidate = zoned(day.y, day.m, day.d, Math.floor(start / 60), start % 60, w.timezone);
    if (candidate >= from && w.sendDays.includes(local(candidate, w.timezone).dow)) return candidate;
  }
  return new Date(from.getTime() + 86_400_000); // no allowed day configured — try again tomorrow
}

/** When a step that waits `delayDays` after `from` should run: inside the window, plus a few
 *  minutes of jitter so a batch doesn't leave the mailbox in the same second. */
export function scheduleStep(from: Date, delayDays: number, w: Window, jitterMinutes = 7): Date {
  const base = new Date(from.getTime() + delayDays * 86_400_000);
  const at = nextWindowStart(base, w);
  return new Date(at.getTime() + Math.floor(Math.random() * jitterMinutes * 60_000));
}

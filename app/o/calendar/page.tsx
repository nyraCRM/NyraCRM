import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import { requireUser } from "@/lib/auth/dal";
import { hasDb, getDb } from "@/lib/db/client";
import { getMyCalendarEvents, type CalendarEvent, type CalendarEventType } from "@/lib/data/calendar";

export const metadata = { title: "Calendar — Nyra" };
export const dynamic = "force-dynamic";

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const TYPE_COLOR: Record<CalendarEventType, string> = { task: "var(--blue)", opportunity: "var(--mint)", meeting: "var(--p)", demo: "var(--org)" };
const TYPE_LABEL: Record<CalendarEventType, string> = { task: "Task due", opportunity: "Expected close", meeting: "Meeting", demo: "Demo" };

function parseMonth(raw?: string): { year: number; month: number } {
  if (raw && /^\d{4}-\d{2}$/.test(raw)) {
    const [y, m] = raw.split("-").map(Number);
    return { year: y, month: m - 1 };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() };
}

function monthParam(year: number, month: number): string {
  return `${year}-${String(month + 1).padStart(2, "0")}`;
}

function dateKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month: rawMonth } = await searchParams;
  const user = await requireUser();
  const { year, month } = parseMonth(rawMonth);

  if (!hasDb()) {
    return (
      <>
        <Hero
          eyebrow={<>Calendar <Sep /> your schedule</>}
          lead="What's on,"
          res="this month."
          stats="Your own tasks, opportunity close dates, demo dates and meetings — read-only, a stepping stone toward real meeting scheduling."
        />
        <div style={{ height: 20 }} />
        <div className="note">
          <Icon name="calendar" />
          <span>
            Calendar reads your own records, so it needs a connected workspace. Connect a database
            and set <code>SESSION_SECRET</code>, then sign in — your calendar appears here.
          </span>
        </div>
      </>
    );
  }

  const db = getDb();
  const events = await getMyCalendarEvents(db, user.id);

  const eventsByDate = new Map<string, CalendarEvent[]>();
  for (const e of events) {
    if (!eventsByDate.has(e.date)) eventsByDate.set(e.date, []);
    eventsByDate.get(e.date)!.push(e);
  }

  const firstOfMonth = new Date(Date.UTC(year, month, 1));
  const startWeekday = (firstOfMonth.getUTCDay() + 6) % 7; // Monday = 0
  const gridStart = new Date(Date.UTC(year, month, 1 - startWeekday));
  const cells = Array.from({ length: 42 }, (_, i) => new Date(Date.UTC(gridStart.getUTCFullYear(), gridStart.getUTCMonth(), gridStart.getUTCDate() + i)));

  const todayKey = dateKey(new Date());
  const prev = month === 0 ? { year: year - 1, month: 11 } : { year, month: month - 1 };
  const next = month === 11 ? { year: year + 1, month: 0 } : { year, month: month + 1 };

  return (
    <div className="fill-page">
      <Hero
        eyebrow={<>Calendar <Sep /> your schedule</>}
        lead="What's on,"
        res={`${MONTH_NAMES[month]} ${year}.`}
        stats="Your own tasks, opportunity close dates, demo dates and meetings — read-only, a stepping stone toward real meeting scheduling."
      />
      <div style={{ height: 18 }} />
      <div className="card">
        <div className="card-h">
          <h3>{MONTH_NAMES[month]} {year}</h3>
          <div className="r">
            <Link className="tbtn" href={`/o/calendar?month=${monthParam(prev.year, prev.month)}`} aria-label="Previous month" title="Previous month">
              <Icon name="arrowleft" />
            </Link>
            <Link className="pillbtn" href="/o/calendar">Today</Link>
            <Link className="tbtn" href={`/o/calendar?month=${monthParam(next.year, next.month)}`} aria-label="Next month" title="Next month">
              <Icon name="arrowright" />
            </Link>
          </div>
        </div>
        <div className="cal-grid">
          {WEEKDAYS.map((w) => (
            <div className="cal-dow" key={w}>{w}</div>
          ))}
          {cells.map((d) => {
            const key = dateKey(d);
            const inMonth = d.getUTCMonth() === month;
            const dayEvents = eventsByDate.get(key) ?? [];
            const shown = dayEvents.slice(0, 3);
            return (
              <div key={key} className={"cal-cell" + (inMonth ? "" : " out") + (key === todayKey ? " today" : "")}>
                <div className="cal-daynum">{d.getUTCDate()}</div>
                {shown.map((e) => (
                  <Link key={e.id} href={e.href} className={"cal-event" + (e.done ? " done" : "")} style={{ "--dot": TYPE_COLOR[e.type] } as React.CSSProperties} title={`${TYPE_LABEL[e.type]} · ${e.title}`}>
                    <span className="dot" />
                    {e.title}
                  </Link>
                ))}
                {dayEvents.length > shown.length && <div className="cal-more">+{dayEvents.length - shown.length} more</div>}
              </div>
            );
          })}
        </div>
      </div>
      <div className="note" style={{ marginTop: 16 }}>
        <Icon name="calendar" />
        <span>
          <span className="chip" style={{ marginRight: 6 }}><span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--blue)", display: "inline-block", marginRight: 4 }} />Task</span>
          <span className="chip" style={{ marginRight: 6 }}><span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--mint)", display: "inline-block", marginRight: 4 }} />Expected close</span>
          <span className="chip" style={{ marginRight: 6 }}><span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--p)", display: "inline-block", marginRight: 4 }} />Meeting</span>
          <span className="chip"><span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--org)", display: "inline-block", marginRight: 4 }} />Demo</span>
        </span>
      </div>
    </div>
  );
}

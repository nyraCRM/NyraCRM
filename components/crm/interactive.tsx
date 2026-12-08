"use client";
import { useMemo, useState, useTransition } from "react";
import { Icon } from "./icons";
import { Av } from "./primitives";
import RecordSearch from "./RecordSearch";
import { type TaskView } from "@/lib/data/tasks";
import { completeTask } from "@/app/o/tasks/actions";

/* ---- Tasks (done toggle persists via completeTask when `persist` is set — i.e. real DB tasks;
   otherwise a local-only override, for the no-DB demo fallback) ---- */
function TaskRow({
  t,
  done,
  onToggle,
}: {
  t: TaskView;
  done: boolean;
  onToggle: () => void;
}) {
  const d = t.bucket === "over" ? "over" : t.bucket === "today" ? "today" : "up";
  return (
    <button className={"ti" + (done ? " done" : "")} onClick={onToggle}>
      <div className="cbx">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M20 6 9 17l-5-5" />
        </svg>
      </div>
      <div style={{ flex: 1 }}>
        <div className="tt">{t.title}</div>
        <div className="tm">
          <span className={"due " + d}>{t.due}</span>
          {t.auto && (
            <span className="chip" style={{ color: "#1A8AF6", borderColor: "#1A8AF640" }}>
              <Icon name="phone" />
              Auto-created
            </span>
          )}
          {t.contactName && (
            <>
              <Av name={t.contactName} i={t.avatarSeed} s={18} />
              <span>{t.contactName}</span>
            </>
          )}
          {t.secondary && (
            <>
              <span style={{ color: "var(--t40)" }}>·</span>
              <span style={{ color: "var(--t40)" }}>{t.secondary}</span>
            </>
          )}
        </div>
      </div>
    </button>
  );
}

export function TaskRows({
  tasks,
  grouped = false,
  persist = false,
  searchable = false,
}: {
  tasks: TaskView[];
  grouped?: boolean;
  persist?: boolean;
  /** Shows a local search box above the list, filtering by title/contact/secondary — opt-in so
   *  small embedded widgets (dashboard, a contact's mini task list) don't get a search box they
   *  don't need; the full Tasks page passes this. */
  searchable?: boolean;
}) {
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");
  const [, start] = useTransition();
  const doneOf = (t: TaskView) => overrides[t.id] ?? t.done;
  const toggle = (t: TaskView) => {
    const next = !doneOf(t);
    setOverrides((o) => ({ ...o, [t.id]: next }));
    if (persist) start(async () => { await completeTask(t.id, next); });
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tasks;
    return tasks.filter((t) => [t.title, t.contactName, t.secondary].filter(Boolean).join(" ").toLowerCase().includes(q));
  }, [tasks, query]);

  const searchBox = searchable && tasks.length > 0 && (
    <div style={{ padding: "0 18px 12px" }}>
      <RecordSearch value={query} onChange={setQuery} placeholder="Search tasks…" />
    </div>
  );

  if (!grouped) {
    if (!tasks.length) return <div className="empty">Nothing outstanding.</div>;
    return (
      <>
        {searchBox}
        {filtered.length === 0 && <div className="empty">No tasks match &ldquo;{query}&rdquo;.</div>}
        {filtered.map((t) => (
          <TaskRow key={t.id} t={t} done={doneOf(t)} onToggle={() => toggle(t)} />
        ))}
      </>
    );
  }

  const buckets: [TaskView["bucket"], string][] = [
    ["over", "Overdue"],
    ["today", "Today"],
    ["up", "Upcoming"],
  ];
  return (
    <>
      {searchBox}
      {query && filtered.length === 0 && <div className="empty">No tasks match &ldquo;{query}&rdquo;.</div>}
      {buckets.map(([b, lab]) => {
        const g = filtered.filter((t) => t.bucket === b);
        if (!g.length) return null;
        const open = g.filter((t) => !doneOf(t)).length;
        return (
          <div key={b}>
            <div className="grph">
              {lab}
              <span className="n">{open}</span>
            </div>
            {g.map((t) => (
              <TaskRow key={t.id} t={t} done={doneOf(t)} onToggle={() => toggle(t)} />
            ))}
          </div>
        );
      })}
    </>
  );
}

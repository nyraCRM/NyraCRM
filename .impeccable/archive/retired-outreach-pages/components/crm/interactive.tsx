"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./icons";
import { Av, Badge } from "./primitives";
import RecordSearch from "./RecordSearch";
import { replyMeta } from "@/lib/crm-data";
import { type ReplyView } from "@/lib/data/replies";
import { type TaskView } from "@/lib/data/tasks";
import { convertReply } from "@/app/o/replies/actions";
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

/* ---- Replies (with convert-to-opportunity handoff) ---- */
function ReplyRow({ r, i }: { r: ReplyView; i: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const m = replyMeta[r.kind];

  function convert() {
    if (!r.leadId) return;
    if (!window.confirm("This will convert to an opportunity, do you want to proceed?")) return;
    setError(null);
    start(async () => {
      const res = await convertReply(r.leadId!);
      if (res.ok) {
        router.push(`/d/opportunities/${res.opportunityId}`);
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <div className="fi">
      <span className="dot" style={{ background: m.c, marginTop: 6 }} />
      <div className="bd">
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
          <Av name={r.name} i={i} s={22} />
          <span style={{ fontWeight: 600, fontSize: 12.5 }}>{r.name}</span>
          <span style={{ fontSize: 11, color: "var(--t55)" }}>{r.company}</span>
          <Badge txt={m.lab} c={m.c} />
          <span
            style={{
              fontFamily: "var(--mono)",
              fontSize: 10,
              color: "var(--t40)",
              marginLeft: "auto",
            }}
          >
            {r.when}
          </span>
        </div>
        <div className="tx" style={{ fontStyle: "italic" }}>
          {r.text}
        </div>
        <div style={{ marginTop: 9, display: "flex", alignItems: "center", gap: 10 }}>
          {r.opportunityId ? (
            <button
              className="pillbtn"
              style={{ padding: "6px 12px", fontSize: 11.5 }}
              onClick={() => router.push(`/d/opportunities/${r.opportunityId}`)}
            >
              <Icon name="arrowright" />
              View opportunity
            </button>
          ) : (
            r.canConvert && (
              <button
                className="pillbtn dark"
                style={{ padding: "6px 12px", fontSize: 11.5 }}
                onClick={convert}
                disabled={pending}
              >
                <Icon name="arrowright" />
                {pending ? "Converting…" : "Convert to opportunity"}
              </button>
            )
          )}
          {error && <span className="err">{error}</span>}
        </div>
      </div>
    </div>
  );
}

export function ReplyList({
  replies,
  searchable = false,
}: {
  replies: ReplyView[];
  /** Shows a local search box above the feed — opt-in so the dashboard's small replies widget
   *  doesn't get one; the full Replies page passes this. */
  searchable?: boolean;
}) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return replies;
    return replies.filter((r) => [r.name, r.company, r.text].filter(Boolean).join(" ").toLowerCase().includes(q));
  }, [replies, query]);

  if (!replies.length) return <div className="empty">No replies yet.</div>;
  return (
    <>
      {searchable && (
        <div style={{ padding: "0 18px 12px" }}>
          <RecordSearch value={query} onChange={setQuery} placeholder="Search replies…" />
        </div>
      )}
      {query && filtered.length === 0 && <div className="empty">No replies match &ldquo;{query}&rdquo;.</div>}
      {filtered.map((r, i) => (
        <ReplyRow key={r.id} r={r} i={i} />
      ))}
    </>
  );
}

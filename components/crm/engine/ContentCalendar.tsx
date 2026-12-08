"use client";
/* Engine → Content: the month grid, drafts tray and post editor (app/e/content). Days are bucketed
   in the viewer's own timezone, so the grid is drawn here rather than on the server. */
import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Icon } from "../icons";
import { Card, ConfirmButton, Err, Modal, Muted, useAction } from "../lemlist/ui";
import { savePost, deletePost, postNow, markPosted, disconnectLinkedin } from "@/app/e/content/actions";

export type CalPost = { id: string; body: string; status: string; scheduledAt: string | null; postedAt: string | null; postUrl: string | null; lastError: string | null; author: string | null; mine: boolean };

const COLOUR: Record<string, string> = { draft: "#969696", scheduled: "#1A8AF6", publishing: "#E6B800", posted: "#3DD680", failed: "#EF4444" };
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const pad = (n: number) => String(n).padStart(2, "0");
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localInput = (iso: string) => {
  const d = new Date(iso);
  return `${dayKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const shareUrl = (text: string) => `https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(text)}`;
const when = (p: CalPost) => p.postedAt ?? p.scheduledAt;

type Editing = { post?: CalPost; at: string };

export default function ContentCalendar({ month, posts, linkedin, linkedinReady }: { month: string; posts: CalPost[]; linkedin: { name: string | null; expiresAt: string } | null; linkedinReady: boolean }) {
  const [editing, setEditing] = useState<Editing | null>(null);
  // Days and times depend on the viewer's timezone, so draw only in the browser (no hydration mismatch).
  const ready = useSyncExternalStore(() => () => {}, () => true, () => false);
  const [y, m] = month.split("-").map(Number);
  const first = new Date(y, m - 1, 1);
  const start = new Date(y, m - 1, 1 - ((first.getDay() + 6) % 7)); // back to Monday
  const days = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const byDay = new Map<string, CalPost[]>();
  for (const p of posts) {
    const w = when(p);
    if (!w) continue;
    const k = dayKey(new Date(w));
    byDay.set(k, [...(byDay.get(k) ?? []), p].sort((a, b) => when(a)!.localeCompare(when(b)!)));
  }
  const drafts = posts.filter((p) => !when(p));
  const shift = (n: number) => {
    const d = new Date(y, m - 1 + n, 1);
    return `/e/content?m=${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  };
  const today = dayKey(new Date());
  const lapsed = linkedin && new Date(linkedin.expiresAt) <= new Date();
  if (!ready) return null;

  return (
    <>
      <div className="note" style={{ alignItems: "center" }}>
        <Icon name="linkedin" />
        <span style={{ flex: 1 }}>
          {linkedin && !lapsed ? (
            <>Posting as <b>{linkedin.name ?? "you"}</b> until {new Date(linkedin.expiresAt).toLocaleDateString()}. Scheduled posts go out on the outreach tick.</>
          ) : linkedinReady ? (
            <>{lapsed ? "Your LinkedIn connection lapsed. " : ""}Connect LinkedIn to schedule posts. Until then, use <b>Open in LinkedIn</b> and mark them posted.</>
          ) : (
            <>Automatic posting needs a LinkedIn app (LINKEDIN_CLIENT_ID / SECRET). Until then, use <b>Open in LinkedIn</b> on any post.</>
          )}
        </span>
        {linkedinReady && (!linkedin || lapsed) && <a className="pillbtn dark" href="/api/linkedin">Connect LinkedIn</a>}
        {linkedin && !lapsed && <ConfirmButton label="Disconnect" title="Disconnect LinkedIn" body="Scheduled posts will fail until you connect again." confirmLabel="Disconnect" run={disconnectLinkedin} />}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "18px 0 10px" }}>
        <Link className="pillbtn" href={shift(-1)} aria-label="Previous month"><Icon name="arrowleft" /></Link>
        <h3 style={{ margin: 0, minWidth: 150, textAlign: "center", fontSize: 15 }}>{first.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h3>
        <Link className="pillbtn" href={shift(1)} aria-label="Next month"><Icon name="arrowright" /></Link>
        <Link className="pillbtn" href="/e/content">Today</Link>
        <span style={{ flex: 1 }} />
        <button type="button" className="pillbtn dark" onClick={() => setEditing({ at: "" })}><Icon name="plus" />New post</button>
      </div>

      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(110px, 1fr))", minWidth: 770 }}>
          {WEEKDAYS.map((d) => (
            <div key={d} style={{ padding: "8px 10px", fontFamily: "var(--mono)", fontSize: 10, letterSpacing: ".1em", textTransform: "uppercase", color: "var(--t55)", borderBottom: "1px solid var(--border)" }}>{d}</div>
          ))}
          {days.map((d) => {
            const k = dayKey(d);
            const inMonth = d.getMonth() === m - 1;
            const past = k < today;
            return (
              <div
                key={k}
                onDoubleClick={() => !past && setEditing({ at: `${k}T09:00` })}
                style={{ minHeight: 104, padding: 6, borderRight: "1px solid var(--border)", borderBottom: "1px solid var(--border)", background: inMonth ? undefined : "var(--soft)", display: "flex", flexDirection: "column", gap: 4 }}
              >
                <div style={{ display: "flex", alignItems: "center", fontSize: 11.5, color: inMonth ? "var(--text)" : "var(--t55)", fontWeight: k === today ? 700 : 500 }}>
                  <span style={k === today ? { background: "var(--text)", color: "var(--bg)", borderRadius: 999, padding: "1px 7px" } : undefined}>{d.getDate()}</span>
                  <span style={{ flex: 1 }} />
                  {!past && (
                    <button type="button" onClick={() => setEditing({ at: `${k}T09:00` })} aria-label={`New post on ${k}`} style={{ border: 0, background: "none", cursor: "pointer", color: "var(--t55)", padding: 0, lineHeight: 0 }}>
                      <Icon name="plus" />
                    </button>
                  )}
                </div>
                {(byDay.get(k) ?? []).map((p) => (
                  <PostChip key={p.id} p={p} onOpen={() => setEditing({ post: p, at: p.scheduledAt ? localInput(p.scheduledAt) : "" })} />
                ))}
              </div>
            );
          })}
        </div>
      </div>

      <div style={{ height: 16 }} />
      <Card title={`Drafts · ${drafts.length}`}>
        {drafts.length ? drafts.map((p) => <PostChip key={p.id} p={p} wide onOpen={() => setEditing({ post: p, at: "" })} />) : <Muted>No unscheduled drafts. Ideas you aren&apos;t ready to date live here.</Muted>}
      </Card>

      {editing && <Editor key={editing.post?.id ?? "new"} editing={editing} canAutoPost={Boolean(linkedin && !lapsed)} onClose={() => setEditing(null)} />}
    </>
  );
}

function PostChip({ p, onOpen, wide }: { p: CalPost; onOpen: () => void; wide?: boolean }) {
  const t = when(p);
  return (
    <button
      type="button"
      onClick={onOpen}
      title={p.lastError ?? p.body}
      style={{ textAlign: "left", border: "1px solid var(--border)", borderLeft: `3px solid ${COLOUR[p.status] ?? "#969696"}`, background: "var(--card)", borderRadius: 6, padding: "4px 6px", fontSize: 11.5, cursor: "pointer", color: "var(--text)", width: "100%", marginBottom: wide ? 6 : 0 }}
    >
      <div style={{ color: "var(--t55)", fontSize: 10.5 }}>
        {t ? new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) + " · " : ""}{p.status}{!p.mine && p.author ? ` · ${p.author}` : ""}
      </div>
      <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: wide ? "normal" : "nowrap" }}>{p.body}</div>
    </button>
  );
}

function Editor({ editing, canAutoPost, onClose }: { editing: Editing; canAutoPost: boolean; onClose: () => void }) {
  const p = editing.post;
  const [body, setBody] = useState(p?.body ?? "");
  const [at, setAt] = useState(editing.at);
  const [url, setUrl] = useState("");
  const { pending, error, go } = useAction();
  const out = p?.status === "posted" || p?.status === "publishing";
  const saved = (schedule: boolean) => savePost({ id: p?.id, body, scheduledAt: schedule && at ? new Date(at).toISOString() : null });
  const save = (schedule: boolean) => go(() => saved(schedule), onClose);
  // Saves what's in the box first, so the edit on screen is what goes out.
  const saveAndPost = async () => {
    const s = await saved(false);
    return s.ok ? postNow(s.data) : s;
  };
  const firstLine = body.split("\n")[0] ?? "";

  return (
    <Modal title={p ? (out ? "Post" : "Edit post") : "New post"} sub={p?.author ?? undefined} icon="linkedin" wide onClose={() => !pending && onClose()}>
      <Err msg={error ?? (p?.status === "failed" ? p.lastError : null)} />
      <div className="field full" style={{ marginBottom: 10 }}>
        <label htmlFor="cp-body">Post</label>
        <textarea id="cp-body" rows={11} value={body} onChange={(e) => setBody(e.target.value)} readOnly={out} autoFocus={!out} placeholder={"The first line is all most people see. Make it earn the click on “see more”."} />
        <Muted>
          {body.length} / 3000{firstLine.length > 140 ? " · first line is long — LinkedIn cuts the preview around 140 characters" : ""}
        </Muted>
      </div>
      {out ? (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {p?.postUrl && <a className="pillbtn dark" href={p.postUrl} target="_blank" rel="noopener">View on LinkedIn</a>}
          <ConfirmButton label="Remove from calendar" icon="trash" title="Remove this post" body="It stays on LinkedIn; only the calendar entry goes." confirmLabel="Remove" danger run={() => deletePost(p!.id)} after={onClose} />
        </div>
      ) : (
        <>
          <div className="field" style={{ marginBottom: 12, maxWidth: 260 }}>
            <label htmlFor="cp-at">Publish at (your time)</label>
            <input id="cp-at" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="pillbtn dark" disabled={pending || !body.trim() || !at} onClick={() => save(true)}>
              <Icon name="calendar" />{canAutoPost ? "Schedule" : "Save to date"}
            </button>
            <button type="button" className="pillbtn" disabled={pending || !body.trim()} onClick={() => save(false)}>Save as draft</button>
            {canAutoPost && (
              <ConfirmButton label="Post now" icon="send" title="Post to LinkedIn now" body="This publishes the post to your profile straight away." confirmLabel="Post" disabled={!body.trim()} run={saveAndPost} after={onClose} />
            )}
            <a className="pillbtn" href={shareUrl(body)} target="_blank" rel="noopener"><Icon name="linkedin" />Open in LinkedIn</a>
            {p && <ConfirmButton label="Delete" icon="trash" title="Delete this post" body="The draft is gone for good." confirmLabel="Delete" danger run={() => deletePost(p.id)} after={onClose} />}
          </div>
          {p && (
            <div style={{ display: "flex", gap: 8, alignItems: "flex-end", marginTop: 14 }}>
              <div className="field" style={{ flex: 1 }}>
                <label htmlFor="cp-url">Posted it by hand? Paste the link (optional)</label>
                <input id="cp-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.linkedin.com/feed/update/…" />
              </div>
              <button type="button" className="pillbtn" disabled={pending} onClick={() => go(() => markPosted(p.id, url || null), onClose)}><Icon name="check" />Mark posted</button>
            </div>
          )}
          {!canAutoPost && at && <Muted>Without a LinkedIn connection nothing goes out on its own — the date is your reminder.</Muted>}
        </>
      )}
    </Modal>
  );
}

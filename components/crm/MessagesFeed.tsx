"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { Av, ProviderToggle } from "@/components/crm/primitives";
import RecordSearch from "@/components/crm/RecordSearch";
import { replyToLeadMessage } from "@/app/o/leads/actions";
import type { MessageView } from "@/lib/data/messages";

type Conversation = {
  key: string;
  leadId: string | null;
  name: string;
  company: string;
  phone: string | null;
  /** newest first */
  messages: MessageView[];
};

function groupIntoConversations(rows: MessageView[]): Conversation[] {
  const byKey = new Map<string, Conversation>();
  for (const r of rows) {
    const key = r.leadId ?? r.id;
    let c = byKey.get(key);
    if (!c) {
      c = { key, leadId: r.leadId, name: r.name, company: r.company, phone: r.phone, messages: [] };
      byKey.set(key, c);
    }
    c.messages.push(r);
  }
  // rows arrive newest-first overall, so the first conversation encountered per key is already
  // the most-recent-first order needed for both the list (sorted by latest activity) and the
  // per-conversation messages array.
  return Array.from(byKey.values());
}

type PendingMsg = { id: string; text: string; status: "sending" | "sent" | "failed"; error?: string };

export default function MessagesFeed({
  rows,
  twilioSmsEnabled = false,
  telnyxSmsEnabled = false,
}: {
  rows: MessageView[];
  /** Server-computed twilioSmsConfigured()/telnyxSmsConfigured() — same props DialerDrawer's Text
   *  tab takes, for the same reason: the operator picker only appears when there's an actual
   *  choice, and replyToLeadMessage's underlying send surfaces its own "not connected" error if
   *  neither is configured, so no separate demo-mode reply path is needed here. */
  twilioSmsEnabled?: boolean;
  telnyxSmsEnabled?: boolean;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const conversations = useMemo(() => groupIntoConversations(rows), [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) =>
      [c.name, c.company, ...c.messages.map((m) => m.text)].filter(Boolean).join(" ").toLowerCase().includes(q)
    );
  }, [conversations, query]);

  // Derived, not synced via effect: an explicit click always wins if that conversation is still
  // in the filtered set, otherwise fall back to the most recent one (or none, if the search has
  // no matches) — avoids a setState-in-effect render cascade for what's just a default value.
  const [manualKey, setManualKey] = useState<string | null>(null);
  const selected = useMemo(() => {
    if (manualKey) {
      const found = filtered.find((c) => c.key === manualKey);
      if (found) return found;
    }
    return filtered[0] ?? null;
  }, [filtered, manualKey]);

  // Bug fix: this feed used to be read-only — no compose box existed at all, so a rep could see a
  // conversation but never respond from it, only by clicking "Open lead" and finding DialerDrawer.
  // Keyed by conversation so a reply mid-flight in one thread doesn't leak into another if the rep
  // switches conversations before it resolves. Cleared during render (not a useEffect — see
  // DialerDrawer.tsx's identical pattern/comment) once a fresh `rows` prop lands post-refresh,
  // since the just-sent message is now a real row in it.
  const [pendingByConv, setPendingByConv] = useState<Record<string, PendingMsg[]>>({});
  const [prevRows, setPrevRows] = useState(rows);
  if (prevRows !== rows) {
    setPrevRows(rows);
    setPendingByConv({});
  }

  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [provider, setProvider] = useState<"twilio" | "telnyx">(twilioSmsEnabled ? "twilio" : "telnyx");

  // Bug fix ("newer messages need to be below the older ones"): the DOM order was already right
  // (oldest-first, newest at the bottom — see selected.messages.reverse() below), but nothing ever
  // scrolled the thread to that bottom. Opening a conversation with any real history landed on
  // whatever the browser's default scroll position is (the top), so the *first thing visible* was
  // old messages — reads exactly like "reversed" even though the actual order was correct.
  const threadScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Deferred to the next paint (not scrolled synchronously in the effect body) — the container's
    // height comes from a `vh`-based CSS rule (.msg-inbox), which isn't guaranteed to have settled
    // to its real value by the moment this effect runs; requestAnimationFrame waits for layout to
    // actually finish first, which a plain synchronous assignment here doesn't.
    const id = requestAnimationFrame(() => {
      const el = threadScrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
    return () => cancelAnimationFrame(id);
  }, [selected?.key, selected?.messages, pendingByConv]);

  async function sendReply() {
    const text = draft.trim();
    if (!text || sending || !selected?.leadId || !selected.phone) return;
    setSending(true);
    const convKey = selected.key;
    const localId = crypto.randomUUID();
    setPendingByConv((p) => ({ ...p, [convKey]: [...(p[convKey] ?? []), { id: localId, text, status: "sending" }] }));
    setDraft("");

    const result = await replyToLeadMessage(selected.leadId, selected.phone, text, provider);
    setPendingByConv((p) => ({
      ...p,
      [convKey]: (p[convKey] ?? []).map((m) => (m.id === localId ? { ...m, status: result.ok ? "sent" : "failed", error: result.ok ? undefined : result.error } : m)),
    }));
    setSending(false);
    router.refresh();
  }

  if (rows.length === 0) {
    return <div className="empty">No text messages yet — send one from a lead&apos;s Contact details.</div>;
  }

  return (
    <div className="msg-inbox">
      <div className="msg-list">
        <div style={{ padding: "12px 14px 10px" }}>
          <RecordSearch value={query} onChange={setQuery} placeholder="Search messages…" />
        </div>
        <div className="msg-list-scroll">
          {filtered.length === 0 && <div className="empty">No messages match &ldquo;{query}&rdquo;.</div>}
          {filtered.map((c, i) => {
            const latest = c.messages[0];
            return (
              <button
                key={c.key}
                type="button"
                className={`msg-list-item${c.key === selected?.key ? " active" : ""}`}
                onClick={() => setManualKey(c.key)}
              >
                <Av name={c.name} i={i} s={32} />
                <div className="msg-list-bd">
                  <div className="msg-list-row1">
                    <span className="msg-list-name">{c.name}</span>
                    <span className="msg-list-when">{latest.when}</span>
                  </div>
                  <div className="msg-list-row2">
                    {latest.direction === "outbound" && <span className="msg-list-you">You: </span>}
                    <span className="msg-list-snippet">{latest.text || "—"}</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="msg-thread">
        {!selected ? (
          <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <div className="empty">Select a conversation to view its messages.</div>
          </div>
        ) : (
          <>
            <div className="msg-thread-h">
              {/* Same index the list row above used for this exact conversation (was hardcoded to
                  0 — the same contact's avatar tinted differently depending on where it rendered). */}
              <Av name={selected.name} i={filtered.findIndex((c) => c.key === selected.key)} s={32} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 13 }}>{selected.name}</div>
                <div style={{ fontSize: 12, color: "var(--t55)" }}>
                  {selected.company}
                  {selected.phone && <> · {selected.phone}</>}
                </div>
              </div>
              {selected.leadId && (
                <Link href={`/o/leads/${selected.leadId}`} className="pillbtn" style={{ marginLeft: "auto", padding: "6px 12px", fontSize: 11.5, textDecoration: "none" }}>
                  <Icon name="arrowright" />
                  Open lead
                </Link>
              )}
            </div>
            <div className="msg-thread-scroll" ref={threadScrollRef}>
              {[...selected.messages].reverse().map((m) => (
                <div key={m.id} className={`msg-bubble-row ${m.direction === "outbound" ? "out" : "in"}`}>
                  <div className={`msg-bubble ${m.direction === "outbound" ? "out" : "in"}`}>{m.text}</div>
                  <div className="msg-bubble-when">{m.when}{m.deliveryStatusLabel ? ` · ${m.deliveryStatusLabel}` : ""}</div>
                </div>
              ))}
              {(pendingByConv[selected.key] ?? []).map((m) => (
                <div key={m.id} className="msg-bubble-row out">
                  <div className="msg-bubble out">{m.text}</div>
                  <div className="msg-bubble-when">{m.status === "sending" ? "Sending…" : m.status === "failed" ? `Failed — ${m.error}` : "Sent"}</div>
                </div>
              ))}
            </div>
            {selected.leadId && selected.phone && (
              <>
                {twilioSmsEnabled && telnyxSmsEnabled && (
                  <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "0 18px 8px", fontSize: 11.5, color: "var(--t55)" }}>
                    <span>Text via</span>
                    <ProviderToggle value={provider} onChange={setProvider} ariaLabel="Text via" />
                  </div>
                )}
                <div className="sms-compose" style={{ padding: "0 18px 18px" }}>
                  <textarea
                    rows={2}
                    placeholder="Write a text…"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void sendReply();
                      }
                    }}
                  />
                  <button type="button" className="pillbtn grad" onClick={() => void sendReply()} disabled={!draft.trim() || sending}>
                    <Icon name="send" />
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { askNyra, findNyraRecords } from "@/lib/ask-nyra/ask";
import type { Selection } from "@/lib/ask-nyra/search";
import { Icon } from "./icons";
import styles from "./AskNyra.module.css";

const labels = { accounts: "Account", contacts: "Contact", leads: "Lead", opportunities: "Opportunity", products: "Product", commercial_documents: "Document", agreements: "Agreement", tasks: "Task", sequences: "Sequence", custom: "Custom record" };
const Ask = createContext<{
  select: (record: Selection | null) => void;
  openRow: (record: Selection) => void;
} | null>(null);

export function AskRecord({ object, id, name, row }: Selection & { row?: boolean }) {
  const panel = useContext(Ask);
  const select = panel?.select;
  useEffect(() => {
    if (!select || row) return;
    select({ object, id, name });
    return () => select(null);
  }, [object, id, name, row, select]);
  if (!row || !panel) return null;
  return <button className={styles.row} type="button" aria-label={`Ask Nyra about ${name}`} title="Ask Nyra"
    onClick={() => { panel.openRow({ object, id, name }); }}><Mark /></button>;
}

function Mark() {
  return <span aria-hidden="true" className={styles.mark} />;
}

export function AskProvider({ children, demo }: { children: ReactNode; demo: boolean }) {
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [revision, setRevision] = useState(0);
  const path = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const [previous, setPrevious] = useState(path);
  if (previous !== path) {
    setPrevious(path);
    setSelection(null);
  }
  useEffect(() => {
    const node = dialog.current;
    if (!node || !open) return;
    const small = matchMedia("(max-width: 600px)");
    const show = () => {
      node.close();
      if (small.matches) node.showModal();
      else node.show();
      node.querySelector("textarea")?.focus({ preventScroll: true });
    };
    show();
    small.addEventListener("change", show);
    return () => { small.removeEventListener("change", show); node.close(); };
  }, [open]);
  function close() {
    setOpen(false);
    requestAnimationFrame(() => document.getElementById("ask-trigger")?.focus());
  }
  return <Ask.Provider value={{ select: setSelection, openRow: item => { setSelection(item); setRevision(v => v + 1); setOpen(true); } }}>
    {children}
    {!open && <button id="ask-trigger" type="button" className={styles.trigger} onClick={() => setOpen(true)}
      aria-label="Ask Nyra" title="Ask Nyra" aria-haspopup="dialog"><Mark /><span>Ask Nyra</span></button>}
    {open && <dialog ref={dialog} id="ask-panel" aria-label="Ask Nyra" className={styles.panel}
      onCancel={e => { e.preventDefault(); close(); }}
      onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); close(); } }}>
      <header><Mark /><strong>Ask Nyra</strong><button type="button" className="tbtn" aria-label="Close Ask Nyra" onClick={close}><Icon name="x" /></button></header>
      <Conversation key={path + selection?.object + selection?.id + revision} initial={selection} demo={demo} />
    </dialog>}
  </Ask.Provider>;
}

type Turn = { question: string; reply?: Awaited<ReturnType<typeof askNyra>> };
function Conversation({ initial, demo }: { initial: Selection | null; demo: boolean }) {
  const [record, setRecord] = useState(initial);
  const version = useRef(0);
  const [mention, setMention] = useState<{ start: number; end: number; query: string } | null>(null);
  const [matches, setMatches] = useState<Selection[] | null>(null);
  const [active, setActive] = useState(0);
  const [failed, setFailed] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const pending = Boolean(turns.length && !turns.at(-1)?.reply);
  const feed = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [turns]);
  useEffect(() => {
    if (!mention) return;
    let current = true;
    const timer = setTimeout(() => {
      findNyraRecords(mention.query).then(rows => {
        if (current) setMatches(rows);
      }).catch(() => { if (current) setFailed(true); });
    }, 160);
    return () => { current = false; clearTimeout(timer); };
  }, [mention]);
  useEffect(() => {
    document.getElementById("ask-option-" + active)?.scrollIntoView({ block: "nearest" });
  }, [active]);
  function edit(value: string, end: number) {
    setDraft(value);
    const match = value.slice(0, end).match(/(?:^|\s)@([^\n]*)$/);
    setMention(match ? { start: end - match[1].length - 1, end, query: match[1] } : null);
    setActive(0);
    setMatches(null);
    setFailed(false);
  }
  function pick(next: Selection) {
    if (!mention) return;
    if (record?.object !== next.object || record.id !== next.id) {
      version.current++;
      setRecord(next);
      setTurns([]);
    }
    const field = input.current!;
    setDraft(draft.slice(0, mention.start) + draft.slice(mention.end));
    setMention(null);
    field.focus();
    requestAnimationFrame(() => field.setSelectionRange(mention.start, mention.start));
  }
  function insertMention() {
    const field = input.current!;
    if (mention || draft.length > 998) { field.focus(); return; }
    const prefix = draft && !/\s$/.test(draft) ? " @" : "@";
    edit(draft + prefix, draft.length + prefix.length);
    field.focus();
  }
  async function send(question: string) {
    question = question.trim();
    if (!record || !question || pending || mention) return;
    const scope = version.current;
    const next = [...turns, { question }];
    setDraft("");
    setTurns(next);
    input.current?.focus();
    const { object, id } = record;
    const reply = await askNyra({ object, id }, next.slice(-4).map(t => t.question))
      .catch(() => ({ answer: "Connection interrupted. Please send your question again.", sources: [] }));
    if (version.current === scope) setTurns([...turns, { question, reply }]);
  }
  const suggestions = ["Summarise this record", ...(record && !demo && ["accounts","contacts","leads","opportunities"].includes(record.object)
    ? ["What was the latest activity?", "What commitments were made?"] : [])];
  return <>
    {record && <div className={styles.context} aria-live="polite"><span>{labels[record.object]}</span><strong>{record.name}</strong></div>}
    <div className={styles.feed} ref={feed} role="log" aria-label="Conversation">
      {!record && <div className={styles.intro}>
        <h2>Which record should I use?</h2>
        <p>Type @ and a name to find a record. Answers stay with the record you choose.</p>
        <button type="button" onClick={insertMention}>Find a record<Icon name="chev" /></button>
      </div>}
      {record && !turns.length && <div className={styles.intro}>
        <h2>What would you like to know?</h2>
        <p>{demo ? "Demo mode looks up fields locally. Try a summary or ask for a field by name." : "Answers use only this record and any directly linked activity. Expand a source to check the details."}</p>
        {suggestions.map(q => <button key={q} type="button" onClick={() => send(q)}>{q}<Icon name="chev" /></button>)}
      </div>}
      {turns.map(({ question, reply }, index) => <div key={index} className={styles.turn}>
        <p>{question}</p>
        <div>{reply?.answer ?? "Reading this record…"}</div>
        {reply?.sources.map(({ label, text }, i) => <details key={i}><summary>{label}</summary>{text}</details>)}
      </div>)}
    </div>
    <footer>
      {mention && <div className={styles.picker}>
        <div role="status">{failed ? "Search failed. Try again." : !matches ? "Looking for records…" : !matches.length ? "No matching records" : "Choose a record"}</div>
        <div role="listbox" id="ask-results" aria-label="Matching records">
          {matches?.map((item, i) => <button key={item.object + item.id} role="option" type="button" tabIndex={-1}
            id={"ask-option-" + i} aria-selected={i === active} onMouseDown={e => e.preventDefault()} onClick={() => pick(item)}>
            <strong>{item.name}</strong><span>{labels[item.object]}{item.detail && " · " + item.detail}</span>
          </button>)}
        </div>
      </div>}
      <form onSubmit={e => { e.preventDefault(); send(draft); }}>
        <button type="button" aria-label="Find a record with @" title="Find a record" onClick={insertMention}>@</button>
        <textarea ref={input} aria-label="Ask about this record" placeholder={record ? "Ask a question or type @…" : "Type @ to find a record…"} rows={2} maxLength={1000}
          aria-autocomplete="list" aria-controls={mention ? "ask-results" : undefined}
          aria-activedescendant={mention && matches?.length ? "ask-option-" + active : undefined}
          value={draft} onChange={e => edit(e.target.value, e.target.selectionStart)} onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (mention && ["ArrowDown","ArrowUp","Escape","Enter"].includes(e.key)) {
              e.preventDefault();
              e.stopPropagation();
              if (e.key === "Escape") {
                setDraft(draft.slice(0, mention.start) + draft.slice(mention.end));
                setMention(null);
              } else if (matches?.length) {
                if (e.key === "Enter") pick(matches[active]);
                else setActive((active + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
              }
            } else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(draft); }
          }} />
        <button aria-label="Send question" disabled={!record || !!mention || !draft.trim() || pending}><Icon name="send" /></button>
      </form>
      <small>{demo ? "Demo · No data leaves Nyra" : "Read-only · Questions and record data go to Anthropic"}</small>
    </footer>
  </>;
}

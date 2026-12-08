"use client";
import { useState, useRef, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./icons";

type Item = { label: string; sub: string; href: string; icon: string; kind: string };

const INTEGRATIONS_PATH = "/admin/integrations";

const PAGES: Item[] = [
  { label: "Assistants", sub: "Connect an AI assistant and start a sales workflow", href: "/o/assistant", icon: "sparkles", kind: "Page" },
  { label: "Dashboard", sub: "Outreach overview", href: "/o", icon: "dashboard", kind: "Page" },
  { label: "My tasks", sub: "Call tasks & follow-ups", href: "/o/tasks", icon: "check", kind: "Page" },
  { label: "Leads", sub: "Enriched, then worked", href: "/o/leads", icon: "users", kind: "Page" },
  { label: "Enrichment", sub: "Prospeo & Vendor 2", href: "/o/enrichment", icon: "sparkles", kind: "Page" },
  { label: "Sequences", sub: "Sent by GTM Engine", href: "/o/outreach", icon: "send", kind: "Page" },
  { label: "Sending accounts", sub: "Connect Gmail or Microsoft 365 for sequences", href: "/o/outreach/mailboxes", icon: "mail", kind: "Page" },
  { label: "Settings", sub: "Connections, team, catalog", href: "/o/settings", icon: "gear", kind: "Page" },
  { label: "Docs", sub: "MCP server & API reference", href: "/o/docs", icon: "file", kind: "Page" },
  { label: "Integrations", sub: "Connect sales tools, APIs and webhooks", href: INTEGRATIONS_PATH, icon: "link", kind: "Page" },
  { label: "Warm leads", sub: "Engine — who to reach today", href: "/e", icon: "bolt", kind: "Page" },
  { label: "Content", sub: "Engine — LinkedIn content calendar", href: "/e/content", icon: "calendar", kind: "Page" },
  { label: "Deals dashboard", sub: "Pipeline overview", href: "/d", icon: "dashboard", kind: "Page" },
  { label: "Opportunities", sub: "Board or list, the pipeline", href: "/d/opportunities", icon: "handshake", kind: "Page" },
  { label: "Accounts", sub: "Companies you have a deal with", href: "/d/accounts", icon: "building", kind: "Page" },
  { label: "Deal contacts", sub: "The people behind the deals", href: "/d/contacts", icon: "users", kind: "Page" },
  { label: "Products", sub: "The price book", href: "/d/products", icon: "box", kind: "Page" },
  { label: "Quote", sub: "Quote → Invoice → Receipt", href: "/d/quote", icon: "file", kind: "Page" },
  { label: "MSAs", sub: "Master service agreements", href: "/d/msas", icon: "file", kind: "Page" },
];

/* Mounted only while open (parent conditionally renders it), so state starts fresh each time. */
export default function CommandPalette({ onClose, canManageIntegrations }: { onClose: () => void; canManageIntegrations: boolean }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [dbItems, setDbItems] = useState<Item[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  // Live DB results (real leads/accounts/contacts/opportunities) — debounced so every
  // keystroke doesn't fire a request. The page destinations are also searchable.
  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setDbItems([]);
      return;
    }
    const id = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(term)}`)
        .then((r) => (r.ok ? r.json() : { items: [] }))
        .then((data) => setDbItems(data.items ?? []))
        .catch(() => setDbItems([]));
    }, 200);
    return () => clearTimeout(id);
  }, [q]);

  const results = useMemo(() => {
    const term = q.trim().toLowerCase();
    const visiblePages = canManageIntegrations ? PAGES : PAGES.filter((item) => item.href !== INTEGRATIONS_PATH);
    if (!term) return visiblePages;
    const pages = visiblePages.filter((it) => (it.label + " " + it.sub + " " + it.kind).toLowerCase().includes(term));
    const seen = new Set<string>();
    const merged: Item[] = [];
    for (const it of [...dbItems, ...pages]) {
      const key = it.href + it.label;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(it);
    }
    return merged.slice(0, 8);
  }, [q, dbItems, canManageIntegrations]);

  // focus the input once on mount (DOM side-effect only — no state changes)
  useEffect(() => {
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, []);

  const active = Math.min(sel, Math.max(results.length - 1, 0));

  function go(item?: Item) {
    if (!item) return;
    onClose();
    router.push(item.href);
  }

  return (
    <div className="cmdk-overlay" onClick={onClose}>
      <div className="cmdk" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Search">
        <div className="cmdk-in">
          <Icon name="grid" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            placeholder="Search leads, contacts, accounts, pages…"
            aria-label="Search records"
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel(Math.min(active + 1, results.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel(Math.max(active - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                go(results[active]);
              } else if (e.key === "Escape") {
                onClose();
              }
            }}
          />
          <span className="kbd">Esc</span>
        </div>
        <div className="cmdk-list">
          {results.length ? (
            results.map((it, i) => (
              <button
                key={it.href + it.label}
                className={"cmdk-row" + (i === active ? " sel" : "")}
                onMouseEnter={() => setSel(i)}
                onClick={() => go(it)}
              >
                <span className="cmdk-ic">
                  <Icon name={it.icon} />
                </span>
                <span className="cmdk-txt">
                  <span className="cmdk-lb">{it.label}</span>
                  <span className="cmdk-sub">{it.sub}</span>
                </span>
                <span className="cmdk-kind">{it.kind}</span>
              </button>
            ))
          ) : (
            <div className="empty">No matches for “{q}”.</div>
          )}
        </div>
      </div>
    </div>
  );
}

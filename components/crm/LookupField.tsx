"use client";
/* M157 Phase 6 — the "lookup" custom-field type: link a field to another Lead/Account/Contact/
   Opportunity record instead of typing a value. Two exports sharing one id→label resolver:
   LookupValue (read-only, used by CustomFieldsCard's renderValue) and LookupPicker (editable
   search-and-select, used by FieldInput.tsx and CustomFieldInputs.tsx). Mirrors CommandPalette's
   debounced-fetch pattern against /api/search (now entity-scoped via ?entity=) for search, and a
   small dedicated /api/lookup endpoint for resolving an id already on hand to its display label. */
import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";

type Result = { id: string; label: string };

function useLookupLabel(entityType: string, id: string | null): string | null {
  // Compare-during-render (same idiom as RecordLayoutDesigner.tsx's prevSpan/liveSpan) resets the
  // stale label the instant `id` changes, instead of a synchronous setState at the top of the
  // effect body — keeps the effect itself doing only the async fetch + its own setState calls.
  const [prevId, setPrevId] = useState(id);
  const [label, setLabel] = useState<string | null>(null);
  if (id !== prevId) {
    setPrevId(id);
    setLabel(null);
  }
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    fetch(`/api/lookup?entity=${entityType}&id=${id}`)
      .then((r) => (r.ok ? r.json() : { label: null }))
      .then((data) => {
        if (!cancelled) setLabel(data.label ?? null);
      })
      .catch(() => {
        if (!cancelled) setLabel(null);
      });
    return () => {
      cancelled = true;
    };
  }, [entityType, id]);
  return label;
}

export function LookupValue({ id, entityType }: { id: string; entityType: string }) {
  const label = useLookupLabel(entityType, id);
  return <>{label ?? "…"}</>;
}

export function LookupPicker({
  name,
  entityType,
  defaultValue,
  required,
  disabled,
}: {
  name: string;
  entityType: string;
  defaultValue?: string;
  required?: boolean;
  disabled?: boolean;
}) {
  const [selectedId, setSelectedId] = useState(defaultValue ?? "");
  const resolvedLabel = useLookupLabel(entityType, selectedId || null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  // Same compare-during-render reset as useLookupLabel above — stale results shouldn't linger
  // once the query changes, but that reset doesn't belong at the top of the debounce effect body.
  const [prevQuery, setPrevQuery] = useState(query);
  if (query !== prevQuery) {
    setPrevQuery(query);
    setResults([]);
  }

  useEffect(() => {
    const term = query.trim();
    if (!term) return;
    const t = setTimeout(() => {
      fetch(`/api/search?entity=${entityType}&q=${encodeURIComponent(term)}`)
        .then((r) => (r.ok ? r.json() : { items: [] }))
        .then((data) => setResults((data.items ?? []).map((it: Result) => ({ id: it.id, label: it.label }))))
        .catch(() => setResults([]));
    }, 200);
    return () => clearTimeout(t);
  }, [query, entityType]);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  return (
    <div ref={boxRef} style={{ position: "relative" }}>
      <input type="hidden" name={name} value={selectedId} required={required} />
      {selectedId ? (
        <div
          style={{
            display: "flex", alignItems: "center", gap: 6, border: "1px solid var(--hair)",
            borderRadius: "var(--r-md)", padding: "7px 10px", fontSize: 13,
          }}
        >
          <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {resolvedLabel ?? "…"}
          </span>
          {!disabled && (
            <button
              type="button"
              onClick={() => setSelectedId("")}
              aria-label="Clear selection"
              style={{ background: "none", border: "none", cursor: "pointer", color: "var(--t55)", padding: 2, display: "flex" }}
            >
              <Icon name="x" />
            </button>
          )}
        </div>
      ) : (
        <input
          type="search"
          placeholder="Search…"
          value={query}
          disabled={disabled}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
        />
      )}
      {open && !selectedId && results.length > 0 && (
        <div
          className="card"
          style={{ position: "absolute", top: "100%", left: 0, right: 0, zIndex: 10, marginTop: 4, padding: 6, maxHeight: 220, overflow: "auto" }}
        >
          {results.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => {
                setSelectedId(r.id);
                setQuery("");
                setResults([]);
                setOpen(false);
              }}
              style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: "none", cursor: "pointer", padding: "6px 8px", fontSize: 13, borderRadius: "var(--r-sm)" }}
            >
              {r.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

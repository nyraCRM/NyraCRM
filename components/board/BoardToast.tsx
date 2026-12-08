"use client";
import { useEffect } from "react";

/** Minimal self-dismissing toast, local to the Kanban boards — no toast system exists elsewhere
 *  in the app and this doesn't need one. */
export default function BoardToast({
  tone,
  text,
  onDismiss,
}: {
  tone: "error" | "info";
  text: string;
  onDismiss: () => void;
}) {
  useEffect(() => {
    const t = setTimeout(onDismiss, 5000);
    return () => clearTimeout(t);
  }, [text, onDismiss]);

  return (
    <div className="board-toast" role="status">
      <span style={{ color: tone === "error" ? "var(--red)" : "var(--text)" }}>{text}</span>
      <button type="button" onClick={onDismiss} aria-label="Dismiss" className="board-toast-x">
        ×
      </button>
    </div>
  );
}

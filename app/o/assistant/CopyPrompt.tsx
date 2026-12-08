"use client";

import { useState } from "react";

export default function CopyPrompt({ text, label = "Copy prompt" }: { text: string; label?: string }) {
  const [status, setStatus] = useState("");
  return (
    <button type="button" className="pillbtn" onClick={async () => {
      try {
        await navigator.clipboard.writeText(text);
        setStatus("Copied");
      } catch {
        setStatus("Select text to copy");
      }
    }}>
      <span aria-live="polite">{status || label}</span>
    </button>
  );
}

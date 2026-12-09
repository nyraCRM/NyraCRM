"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateCredential } from "@/app/admin/integrations/credential-actions";

export function CredentialForm({ name, status }: { name: string; status: "admin" | "environment" | "missing" }) {
  const [value, setValue] = useState("");
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  function submit(remove: boolean) {
    setMessage("");
    start(async () => {
      try {
        const result = await updateCredential(name, value, remove);
        if (!result.ok) { setMessage(result.error ?? "Could not save."); return; }
        setValue("");
        setMessage(remove ? "Saved key removed." : "API key saved.");
        router.refresh();
      } catch { setMessage("Could not save. Please try again."); }
    });
  }
  return <div style={{ padding: "0 18px 18px" }}>
    <form onSubmit={(event) => { event.preventDefault(); submit(false); }} style={{ display: "flex", flexWrap: "wrap", alignItems: "end", gap: 8 }}>
      <label style={{ flex: "1 1 220px", fontSize: 12 }}>API key
        <input type="password" autoComplete="off" value={value} onChange={(event) => setValue(event.target.value)} placeholder={status === "missing" ? "Enter API key" : "Enter a new key to replace it"} style={{ display: "block", width: "100%", marginTop: 5 }} />
      </label>
      <button className="pillbtn dark" disabled={pending || !value.trim()}>{pending ? "Saving…" : "Save key"}</button>
      {status === "admin" && <button className="pillbtn" type="button" disabled={pending} onClick={() => submit(true)}>Remove saved key</button>}
    </form>
    <div style={{ fontSize: 12, color: "var(--t55)", marginTop: 8 }}>{status === "admin" ? "Saved in the admin console. Removing it falls back to the deployment setting, if present." : status === "environment" ? "Using the deployment setting. Save a key here to replace it." : "No key configured."}</div>
    {message && <p role="status" style={{ fontSize: 12 }}>{message}</p>}
  </div>;
}

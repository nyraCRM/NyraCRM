"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { approveProvider, connectProvider, disconnectProvider } from "@/app/o/integrations/actions";

type Provider = { id: string; name: string; domain: string; description: string; docs: string };
export function ProviderTile({ provider, approved, connected, admin, canConnect }: { provider: Provider; approved: boolean; connected: boolean; admin: boolean; canConnect: boolean }) {
  const [key, setKey] = useState("");
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  function run(action: () => Promise<{ error?: string }>) {
    setMessage("");
    start(async () => { try { const result = await action(); if (result.error) setMessage(result.error); else { setKey(""); setEditing(false); router.refresh(); } } catch { setMessage("Something went wrong. Please try again."); } });
  }
  return <article className="card integration-tile">
    <div className="integration-tile-top">
      {/* Provider-hosted marks are fetched at favicon resolution and have a text fallback. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`https://www.google.com/s2/favicons?domain=${provider.domain}&sz=128`} width="44" height="44" alt="" />
      <div className="integration-status">{approved && connected ? <><span aria-hidden="true">✓</span> API verified</> : approved ? "Available" : "Needs approval"}</div>
    </div>
    <h2>{provider.name}</h2><p>{provider.description}</p>
    {approved && connected && <p className="integration-note">API key verified. Lead and activity sync is not set up yet.</p>}
    {admin && <button className="pillbtn" disabled={pending} onClick={() => run(() => approveProvider(provider.id, !approved))}>{approved ? "Revoke approval" : "Approve for workspace"}</button>}
    {approved && canConnect && !editing && <button className="pillbtn dark" disabled={pending} onClick={() => setEditing(true)}>{connected ? "Replace API key" : "Connect"}</button>}
    {connected && canConnect && <button className="pillbtn" disabled={pending} onClick={() => run(() => disconnectProvider(provider.id))}>Disconnect</button>}
    {approved && editing && <form onSubmit={e => { e.preventDefault(); run(() => connectProvider(provider.id, key)); }}>
      <label htmlFor={`key-${provider.id}`}>API key</label>
      <input id={`key-${provider.id}`} type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} required />
      <div><button className="pillbtn dark" disabled={pending || !key.trim()}>{pending ? "Verifying…" : "Verify and connect"}</button> <button className="pillbtn" type="button" onClick={() => { setEditing(false); setKey(""); }}>Cancel</button></div>
    </form>}
    {message && <p role="alert" className="integration-error">{message}</p>}
    <a href={provider.docs} target="_blank" rel="noreferrer">Provider setup guide ↗</a>
  </article>;
}

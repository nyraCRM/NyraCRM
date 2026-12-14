import type { ProviderId } from "./providers";

/** A read-only credential check; never send the key to a user-supplied URL. */
export async function verifyProviderKey(provider: ProviderId, key: string): Promise<boolean> {
  const abort = AbortSignal.timeout(12000);
  if (provider === "apollo") {
    const r = await fetch("https://api.apollo.io/api/v1/auth/health", { headers: { "x-api-key": key }, signal: abort, cache: "no-store" });
    if (!r.ok) return false;
    const data = await r.json();
    return data.healthy === true && data.is_logged_in === true;
  }
  if (provider === "lemlist" || provider === "pumpgtm") {
    const url = provider === "lemlist" ? "https://api.lemlist.com/api/campaigns?version=v2&limit=1" : "https://app.pumpgtm.com/api/v1/workspaces";
    const authorization = provider === "lemlist" ? `Basic ${Buffer.from(`:${key}`).toString("base64")}` : `Bearer ${key}`;
    const r = await fetch(url, { headers: { Authorization: authorization }, signal: abort, cache: "no-store", redirect: "error" });
    return r.ok;
  }
  // Both providers publish an authenticated MCP endpoint. Initialize confirms the key and protocol.
  const url = provider === "dripify" ? "https://app.dripify.com/api/v1/mcp" : "https://mcp.gojiberry.ai";
  const auth: Record<string, string> = provider === "dripify" ? { "X-Api-Key": key } : { Authorization: `Bearer ${key}` };
  const r = await fetch(url, { method: "POST", headers: { ...auth, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "nyra", version: "1.0" } } }), signal: abort, cache: "no-store", redirect: "error" });
  if (!r.ok) return false;
  const raw = await r.text();
  const line = raw.startsWith("data:") ? raw.split("\n").find(l => l.startsWith("data:"))?.slice(5) : raw;
  try { const data = JSON.parse(line ?? ""); return Boolean(data.result?.protocolVersion && !data.error); } catch { return false; }
}

import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST as retiredClaude } from "../app/api/claude/route";
import { POST as telnyxWebhook } from "../app/api/telnyx/webhook/route";
import { readTelnyxCallState, signTelnyxCallState } from "../lib/telnyx/call-state";
import { config, proxy } from "../proxy";

async function main() {
  process.env.DATABASE_URL = "postgres://fixture@localhost:5432/unused";
  delete process.env.SESSION_SECRET;
  assert.equal((await proxy(new NextRequest("http://localhost/d"))).status, 503);
  assert.ok(config.matcher.includes("/admin/:path*"));
  assert.equal((await proxy(new NextRequest("http://localhost/admin/agents/access"))).status, 503);
  assert.equal(retiredClaude().status, 410);

  delete process.env.TELNYX_PUBLIC_KEY;
  const request = new Request("http://localhost/api/telnyx/webhook", { method: "POST", body: "{}" });
  assert.equal((await telnyxWebhook(request)).status, 503);
  process.env.TELNYX_PUBLIC_KEY = Buffer.alloc(32, 1).toString("base64");
  assert.equal((await telnyxWebhook(request)).status, 401);

  process.env.SESSION_SECRET = "workspace-fixture-secret";
  const signedOutAdmin = await proxy(new NextRequest("http://localhost/admin/integrations"));
  assert.equal(signedOutAdmin.status, 307);
  assert.equal(signedOutAdmin.headers.get("location"), "http://localhost/login");
  const state = { pd: 1 as const, uid: "fixture-user" };
  const signed = await signTelnyxCallState("agent", state);
  assert.deepEqual(await readTelnyxCallState("agent", signed), state);
  assert.equal(await readTelnyxCallState("pstn", signed), null);
  assert.equal(await readTelnyxCallState("agent", undefined), null);
  console.log("Security checks passed.");
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

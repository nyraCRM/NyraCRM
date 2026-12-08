/* Checks the lemlist campaign layer (Phase 2 of docs/lemlist-parity.md) against a stubbed fetch —
   no lemlist account is touched, nothing is started or sent.

   Covers: v2 campaign paging, batch stats replacing the per-campaign loop, 429 retry and give-up,
   402 (plan) / dynamic-strategy sender pools as states rather than crashes, and the MCP campaign
   tools' Manager gate on start/pause.

   Run: npm run lemlist:campaigns-smoke */
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as schema from "../lib/db/schema";
import { seedReference } from "../lib/db/seed";
import { registerGtmTools } from "../lib/mcp/tools";
import { listCampaigns, getBatchCampaignStats, lemlistFetch, LemlistError } from "../lib/lemlist/client";
import { getSenderPool, setSenderChannel, WEEKDAYS } from "../lib/lemlist/campaigns";
import { listLinkedLemlistCampaignIds } from "../lib/db/linked-lemlist-campaigns";

type Call = { method: string; path: string; body?: unknown };
let calls: Call[] = [];
let route: (c: Call) => Response = () => new Response("{}");
const realFetch = globalThis.fetch;

function stub() {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const c = { method: init?.method ?? "GET", path: url.pathname.replace(/^\/api/, "") + url.search, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    return route(c);
  }) as typeof fetch;
}
const json = (v: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json", ...headers } });
const camp = (i: number, status = "running") => ({ _id: `cam_${i}`, name: `Campaign ${i}`, status });

async function main() {
  process.env.LEMLIST_API_KEY = "test-key";
  stub();
  try {
    // ---- paging: 100 + 30 campaigns over two calls, both with version=v2 -------------------
    calls = [];
    route = (c) => {
      if (c.path.startsWith("/campaigns?")) {
        const offset = Number(new URL("http://x" + c.path).searchParams.get("offset"));
        return json(offset === 0 ? Array.from({ length: 100 }, (_, i) => camp(i)) : Array.from({ length: 30 }, (_, i) => camp(100 + i)));
      }
      return json({});
    };
    const all = await listCampaigns();
    assert.equal(all.length, 130, "paging stopped early");
    assert.ok(calls.every((c) => c.path.includes("version=v2")), "version=v2 missing");
    console.log("✓ listCampaigns pages past 100 with version=v2");

    // ---- batch stats: 130 ids → 2 POSTs of ≤100, errors[] skipped ---------------------------
    calls = [];
    route = (c) => {
      const ids = (c.body as { campaignIds: string[] }).campaignIds;
      return json({
        results: ids.filter((id) => id !== "cam_5").map((id) => ({ campaignId: id, nbLeads: 10, replied: 2, delivered: 8, steps: [{ index: 1, taskType: "email", sent: 5 }] })),
        errors: ids.includes("cam_5") ? [{ campaignId: "cam_5", error: "boom" }] : [],
      });
    };
    const stats = await getBatchCampaignStats(all.map((c) => c.id), "2020-01-01", "2026-10-24");
    assert.equal(calls.length, 2, "expected 2 batch calls");
    assert.ok(calls.every((c) => c.method === "POST" && c.path === "/v2/campaigns/stats/batch" && (c.body as { campaignIds: string[] }).campaignIds.length <= 100));
    assert.equal(Object.keys(stats).length, 129, "errored campaign should be left out");
    assert.equal(stats.cam_1.nbLeads, 10);
    assert.equal(stats.cam_1.steps[0].label, "Email");
    console.log("✓ batch stats: 2 calls for 130 campaigns, per-campaign errors skipped");

    // ---- batch route unavailable → per-campaign fallback ------------------------------------
    calls = [];
    route = (c) => (c.path.startsWith("/v2/campaigns/stats/batch") ? json({ error: "not found" }, 404) : json({ nbLeads: 3, steps: [] }));
    const fb = await getBatchCampaignStats(["cam_a", "cam_b"], "2020-01-01", "2026-10-24");
    assert.deepEqual(Object.keys(fb).sort(), ["cam_a", "cam_b"]);
    assert.equal(fb.cam_a.nbLeads, 3);
    assert.equal(calls.filter((c) => c.path.startsWith("/v2/campaigns/cam_")).length, 2, "fallback should GET each campaign");
    console.log("✓ batch failure falls back to per-campaign stats");

    // ---- 429: retried after Retry-After, then succeeds; gives up after 3 ---------------------
    let n = 0;
    route = () => (++n < 2 ? json({ error: "slow down" }, 429, { "retry-after": "1" }) : json({ ok: true }));
    const t0 = Date.now();
    assert.deepEqual(await lemlistFetch("/team"), { ok: true });
    assert.equal(n, 2);
    assert.ok(Date.now() - t0 >= 900, "did not wait for Retry-After");
    n = 0;
    route = () => (++n, json({ error: "slow down" }, 429, { "retry-after": "1" }));
    await assert.rejects(lemlistFetch("/team"), (e: unknown) => e instanceof LemlistError && e.status === 429);
    assert.equal(n, 3, "should stop after 3 attempts");
    console.log("✓ 429 retried after Retry-After, gives up after 3 attempts");

    // ---- sender pool states ------------------------------------------------------------------
    route = () => json({ error: "route is available starting emailPro plan" }, 402);
    assert.deepEqual(await getSenderPool("cam_1"), { state: "plan" });
    route = () => json({ data: { senderStrategy: "contactOwner", requiredChannelTypes: ["email"], senders: [{ userId: "u1", name: "Ann", email: "a@x.io", inPool: true, channels: [] }] } });
    const pool = await getSenderPool("cam_1");
    assert.ok(pool.state === "ok" && pool.readOnly && pool.senders[0].inPool);
    route = () => json({ data: { senderStrategy: "random", senders: [] } });
    const pool2 = await getSenderPool("cam_1");
    assert.ok(pool2.state === "ok" && !pool2.readOnly);
    console.log("✓ sender pool: 402 → plan state, dynamic strategy → read-only");

    // ---- spec conventions the UI depends on --------------------------------------------------
    assert.deepEqual(WEEKDAYS.map(([n]) => n), [1, 2, 3, 4, 5, 6, 7], "lemlist weekdays are 1=Mon … 7=Sun");
    assert.equal(new Map(WEEKDAYS).get(7), "Sun");
    calls = [];
    route = () => json({ data: {} });
    await setSenderChannel("cam_1", "u1", { type: "email", id: "usm_1" }, false);
    assert.deepEqual(calls[0].body, { channels: [{ type: "email", id: "usm_1", enabled: false }] }, "disable must not send alias");
    await assert.rejects(setSenderChannel("cam_1", "u1", { type: "linkedin", id: "u1" }, false), /LinkedIn/);
    assert.equal(calls.length, 1, "LinkedIn-off must not reach lemlist");
    console.log("✓ weekdays 1–7, channel disable sends no alias, LinkedIn can't be switched off alone");

    // ---- MCP: start/pause need Manager; create is audited -------------------------------------
    const db = drizzle(new PGlite(), { schema });
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seedReference(db);
    assert.equal((await listLinkedLemlistCampaignIds(db)).size, 0);
    const [status] = await db.select({ id: schema.leadStatuses.id }).from(schema.leadStatuses).limit(1);
    await db.insert(schema.leads).values([
      { firstName: "First", email: "first@example.com", statusId: status.id, lemlistCampaignId: "cam_linked" },
      { firstName: "Second", email: "second@example.com", statusId: status.id, lemlistCampaignId: "cam_linked" },
      { firstName: "Archived", email: "archived@example.com", statusId: status.id, lemlistCampaignId: "cam_deleted", deletedAt: new Date() },
      { firstName: "Unlinked", email: "unlinked@example.com", statusId: status.id },
      { firstName: "Blank", email: "blank@example.com", statusId: status.id, lemlistCampaignId: " " },
    ]);
    await db.insert(schema.contacts).values([
      { firstName: "Converted", lemlistCampaignId: "cam_linked" },
      { firstName: "Contact", lemlistCampaignId: "cam_contact" },
      { firstName: "Deleted", lemlistCampaignId: "cam_deleted_contact", deletedAt: new Date() },
    ]);
    assert.deepEqual(await listLinkedLemlistCampaignIds(db), new Set(["cam_linked", "cam_contact"]));
    console.log("✓ CRM campaign controls use distinct campaigns linked to leads or contacts");
    const connect = async (email: string) => {
      const server = new McpServer({ name: "t", version: "1" });
      registerGtmTools(server, db, email);
      const client = new Client({ name: "t", version: "1" });
      const [a, b] = InMemoryTransport.createLinkedPair();
      await Promise.all([server.connect(b), client.connect(a)]);
      return client;
    };
    const text = (r: unknown) => (r as { content: { text: string }[] }).content.map((c) => c.text).join("");
    calls = [];
    route = (c) => (c.path === "/campaigns" && c.method === "POST" ? json({ _id: "cam_new" }) : json({ _id: "cam_1", state: "running" }));

    const member = await connect("daniel@example.com");
    const denied = (await member.callTool({ name: "start_campaign", arguments: { campaign_id: "cam_1" } })) as { isError?: boolean };
    assert.equal(denied.isError, true, "a Member must not start a campaign");
    assert.match(text(denied), /Manager/);
    assert.ok(!calls.some((c) => c.path.endsWith("/start")), "lemlist was called despite the role check");
    const created = (await member.callTool({ name: "create_campaign", arguments: { name: "Smoke" } })) as { isError?: boolean };
    assert.notEqual(created.isError, true, text(created));
    assert.equal(JSON.parse(text(created)).campaign_id, "cam_new");

    const sendDenied = (await member.callTool({ name: "send_lemlist_message", arguments: { channel: "linkedin", sender_user_id: "usr_1", contact_id: "ctc_1", lead_id: "lea_1", message: "hi" } })) as { isError?: boolean };
    assert.equal(sendDenied.isError, true, "a Member must not send messages");
    assert.ok(!calls.some((c) => c.path.startsWith("/inbox/")), "lemlist inbox was called despite the role check");

    const manager = await connect("amelia@example.com");
    const started = (await manager.callTool({ name: "start_campaign", arguments: { campaign_id: "cam_1" } })) as { isError?: boolean };
    assert.notEqual(started.isError, true, text(started));
    assert.ok(calls.some((c) => c.method === "POST" && c.path === "/campaigns/cam_1/start"));
    const audit = await db.select().from(schema.auditLogs);
    assert.deepEqual(audit.map((a) => a.action).sort(), ["campaign.created", "campaign.started"]);
    assert.ok(audit.every((a) => (a.meta as { lemlistCampaignId?: string }).lemlistCampaignId?.startsWith("cam_")), "campaign id missing from audit meta");
    console.log("✓ MCP: Member can create but not start or send; Manager can start; both audited");

    delete process.env.LEMLIST_API_KEY;
    const off = (await manager.callTool({ name: "list_campaigns", arguments: {} })) as { isError?: boolean };
    assert.equal(off.isError, true);
    assert.match(text(off), /isn't connected/);
    console.log("✓ MCP: clear error when Lemlist isn't connected");
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log("\nAll lemlist campaign checks passed (fetch stubbed — no lemlist account touched).");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

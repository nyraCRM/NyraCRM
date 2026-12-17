/* End-to-end check for the MCP toolset (lib/mcp/tools.ts), run entirely in-process against PGlite
   (an embedded Postgres) and driven through a real MCP client over a linked in-memory transport —
   no database to provision and nothing written to a real one.

   Covers the full lead lifecycle (add → find → move → disqualify → delete) plus rule CRUD, and
   asserts the guards this layer adds on top of lib/db/*: unknown status labels, duplicate emails,
   missing ids and already-applied moves must report back rather than silently succeeding.

   Run: npm run mcp:smoke */
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as schema from "../lib/db/schema";
import { leads, users, interactions, customFieldDefs } from "../lib/db/schema";
import { appendTranscriptLine } from "../lib/db/call-transcripts";
import { seedReference } from "../lib/db/seed";
import { objectNames, storeObjectAccess } from "../lib/mcp/object-access";
import { registerGtmTools } from "../lib/mcp/tools";
import { createMcpKey, verifyMcpKey, revokeMcpKey, listMcpKeys } from "../lib/mcp/keys";
import { handleCrmQuery } from "../lib/mcp/http-query";

const ACTOR = "admin@example.com"; // seeded by seedReference (SEED_USERS, lib/db/seed.ts)

const EXPECTED_TOOLS = [
  "add_lead", "add_lemlist_note", "add_sequence_step", "check_lemlist_unsubscribe", "complete_lemlist_task", "complete_my_task", "create_campaign", "create_custom_field", "create_follow_up_task", "create_lemlist_task", "create_rule", "delete_lead", "delete_rule", "describe_crm_object", "disqualify_lead", "duplicate_campaign", "enrich_person", "enroll_in_engine_sequence", "find_leads", "get_call_transcript", "get_campaign", "get_campaign_sequence", "get_engine_sequence", "get_enrichment", "get_lead_activity", "get_lead_engine_sequences", "get_lemlist_contact", "get_lemlist_conversation", "get_lemlist_lead", "get_lemlist_workspace", "list_calls", "list_campaigns", "list_crm_objects", "list_crm_records", "list_disqualify_reasons", "list_engine_sequences", "list_lead_fields", "list_lead_research", "list_lead_statuses", "list_lemlist_inbox", "list_lemlist_tasks", "list_message_templates", "list_my_opportunities", "list_my_tasks", "list_rules", "list_signals", "mark_signals", "pause_campaign", "pause_lemlist_lead", "reassign_leads", "rename_campaign", "report_crm_counts", "resume_lemlist_lead", "save_lead_research", "search_lemlist_contacts", "search_people_database", "send_lemlist_message", "set_lead_status", "set_lemlist_lead_interest", "start_campaign", "stop_engine_enrollment", "unsubscribe_in_lemlist", "update_lead", "update_rule", "update_sequence_step",
];

type ToolResult = { isError?: boolean; content: { type: string; text?: string }[] };
const text = (r: ToolResult) => r.content.map((c) => c.text ?? "").join("");

async function main() {
  const db = drizzle(new PGlite(), { schema });
  await migrate(db, { migrationsFolder: "./drizzle" });
  await seedReference(db);

  const server = new McpServer({ name: "gtm-engine", version: "1.0.0" });
  delete process.env.LEMLIST_API_KEY;
  const core = new McpServer({ name: "standalone", version: "1" });
  registerGtmTools(core, db, ACTOR);
  const coreClient = new Client({ name: "standalone-test", version: "1" });
  const [coreSide, corePeer] = InMemoryTransport.createLinkedPair();
  await Promise.all([core.connect(coreSide), coreClient.connect(corePeer)]);
  const coreNames = (await coreClient.listTools()).tools.map((tool) => tool.name);
  assert.ok(coreNames.includes("list_engine_sequences"));
  assert.ok(!coreNames.includes("list_campaigns"));
  assert.ok(!coreNames.some((name) => name.includes("lemlist")));
  await coreClient.close();
  process.env.LEMLIST_API_KEY = "registration-only";
  registerGtmTools(server, db, ACTOR);
  delete process.env.LEMLIST_API_KEY;

  const client = new Client({ name: "gtm-engine-smoke", version: "1.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as ToolResult;
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await call(name, args);
    assert.notEqual(r.isError, true, `${name} unexpectedly failed: ${text(r)}`);
    return JSON.parse(text(r));
  };
  const fails = async (name: string, args: Record<string, unknown>, match: RegExp) => {
    const r = await call(name, args);
    assert.equal(r.isError, true, `${name} should have errored but returned: ${text(r)}`);
    assert.match(text(r), match, `${name} errored with unexpected text: ${text(r)}`);
  };

  // ---- registration -------------------------------------------------------
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), EXPECTED_TOOLS, "registered tools differ from the expected set");
  for (const t of tools) assert.ok(t.description, `${t.name} has no description`);
  assert.equal(tools.find((t) => t.name === "delete_lead")?.annotations?.destructiveHint, true, "delete_lead must be flagged destructive");
  assert.equal(tools.find((t) => t.name === "find_leads")?.annotations?.readOnlyHint, true, "find_leads must be flagged read-only");
  console.log(`✓ ${tools.length} tools registered, with read-only/destructive hints`);

  // ---- reference reads ----------------------------------------------------
  const [rep] = await db.select({ id: users.id }).from(users).where(eq(users.email, ACTOR));
  assert.ok(rep);
  const createdField = await ok("create_custom_field", { label: "MCP Priority", field_type: "select", entity_types: ["lead", "contact"], options: ["High", "Low"], min_role: "Manager" });
  assert.equal(createdField.field.key, "mcp_priority");
  assert.equal(createdField.field.createdBy, rep.id);
  assert.ok((await ok("describe_crm_object", { object: "leads" })).fields.some((field: { name: string }) => field.name === "custom.mcp_priority"));
  assert.equal((await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, createdField.field.id))).length, 1);
  await fails("create_custom_field", { label: "Bad choice", field_type: "select", entity_types: ["lead"] }, /at least one option/);
  const [otherTask] = await db.insert(schema.tasks).values({ title: "Unassigned task" }).returning();
  const task = await ok("create_follow_up_task", { title: "Follow up tomorrow", due_at: "2026-12-05T10:00:00-05:00" });
  const mine = await ok("list_my_tasks");
  assert.ok(mine.items.some((row: { id: string }) => row.id === task.id));
  assert.ok(!mine.items.some((row: { id: string }) => row.id === otherTask.id));
  await fails("complete_my_task", { task_id: otherTask.id }, /assigned tasks/);
  assert.equal((await ok("complete_my_task", { task_id: task.id })).done, true);
  assert.equal((await ok("complete_my_task", { task_id: task.id })).done, true);
  assert.ok((await ok("list_my_tasks", { done: true })).items.some((row: { id: string }) => row.id === task.id));
  const [account] = await db.insert(schema.accounts).values({ name: "MCP Smoke Account" }).returning();
  const [stage] = await db.select().from(schema.opportunityStages).limit(1);
  assert.ok(stage);
  const [deal] = await db.insert(schema.opportunities).values({ name: "Owned deal", accountId: account.id, stageId: stage.id, ownerId: rep.id }).returning();
  const [otherDeal] = await db.insert(schema.opportunities).values({ name: "Unassigned deal", accountId: account.id, stageId: stage.id }).returning();
  const pipeline = await ok("list_my_opportunities", { include_closed: true });
  assert.ok(pipeline.items.some((row: { id: string }) => row.id === deal.id));
  assert.ok(!pipeline.items.some((row: { id: string }) => row.id === otherDeal.id));
  console.log("✓ rep tasks and pipeline stay scoped to the connected user");

  const newObject = "custom_field_definitions";
  assert.deepEqual((await ok("list_crm_objects")).objects, objectNames.filter((name) => ![newObject, "custom_object_types", "custom_object_records"].includes(name)));
  await fails("describe_crm_object", { object: newObject }, /cannot read/);
  await fails("list_crm_records", { object: newObject }, /cannot read/);
  await assert.rejects(storeObjectAccess(db, newObject, { minRole: "Admin", fields: {} }, rep.id), /Choose all MCP permissions/);
  await storeObjectAccess(db, newObject, {
    minRole: "Admin", createRole: "Disabled", editRole: "Disabled", deleteRole: "Disabled",
    fields: {}, reviewed: true,
  }, rep.id);
  for (const name of ["custom_object_types", "custom_object_records"] as const) {
    await storeObjectAccess(db, name, { minRole: "Read-only", createRole: "Disabled", editRole: "Disabled", deleteRole: "Disabled", fields: {}, reviewed: true }, rep.id);
  }
  assert.deepEqual((await ok("list_crm_objects")).objects, objectNames);
  for (const object of objectNames) {
    const catalog = await ok("describe_crm_object", { object });
    assert.ok(catalog.fields.length && catalog.identity_fields.length, object);
    await ok("list_crm_records", { object, limit: 1 });
  }
  const [customType] = await db.insert(schema.customObjects).values({ key: "smoke_custom", singularLabel: "Smoke", pluralLabel: "Smokes" }).returning();
  await db.insert(schema.customObjectRecords).values({ objectId: customType.id, name: "Custom smoke", customFields: { secret: "test" } });
  assert.ok((await ok("describe_crm_object", { object: "custom_object_records" })).fields.some((field: { name: string }) => field.name === "custom.secret"));
  await storeObjectAccess(db, "custom_object_records", { minRole: "Read-only", createRole: "Disabled", editRole: "Disabled", deleteRole: "Disabled", fields: { "custom.secret": "Manager" }, reviewed: true }, rep.id);
  await db.update(users).set({ role: "Member" }).where(eq(users.id, rep.id));
  await fails("list_crm_records", { object: "custom_object_records", fields: ["custom.secret"] }, /unavailable/);
  await fails("report_crm_counts", { object: "custom_object_records", group_by: "custom.secret" }, /unavailable/);
  await db.update(users).set({ role: "Admin" }).where(eq(users.id, rep.id));
  const userFields = (await ok("describe_crm_object", { object: "users" })).fields.map((field: { name: string }) => field.name);
  assert.ok(!userFields.includes("passwordHash") && !userFields.includes("googleSub"));
  await fails("list_crm_records", { object: "sending_accounts", fields: ["refreshTokenEnc"] }, /unavailable/);
  await db.insert(customFieldDefs).values({ key: "mcp_sector", label: "MCP sector", fieldType: "text", entityTypes: ["account"] });
  await db.update(schema.accounts).set({ customFields: { mcp_sector: "Software", imported_region: "Ontario" } }).where(eq(schema.accounts.id, account.id));
  const accountLookup = { object: "accounts", fields: ["name", "custom.mcp_sector", "custom.imported_region"], filters: [{ field: "custom.mcp_sector", equals: "Software" }] };
  const accountResult = await ok("list_crm_records", accountLookup);
  assert.equal(accountResult.records[0]["custom.mcp_sector"], "Software");
  assert.equal(accountResult.records[0]["custom.imported_region"], "Ontario");
  await storeObjectAccess(db, "accounts", { minRole: "Read-only", fields: { "custom.mcp_sector": "Manager" } }, rep.id);
  await storeObjectAccess(db, "agreements", { minRole: "Manager", fields: {} }, rep.id);
  await storeObjectAccess(db, "tasks", { minRole: "Read-only", writeRole: "Manager", fields: {} }, rep.id);
  await db.update(users).set({ role: "Member" }).where(eq(users.id, rep.id));
  assert.ok(!(await ok("list_crm_objects")).objects.includes("agreements"));
  await fails("describe_crm_object", { object: "agreements" }, /cannot read/);
  const restrictedAccount = await ok("list_crm_records", { object: "accounts", filters: [{ field: "id", equals: account.id }] });
  assert.ok(!Object.hasOwn(restrictedAccount.records[0], "custom.mcp_sector"));
  await fails("list_crm_records", accountLookup, /unavailable/);
  await fails("list_crm_records", { object: "accounts", filters: [{ field: "custom.mcp_sector", equals: "Software" }] }, /unavailable/);
  await fails("report_crm_counts", { object: "accounts", group_by: "custom.mcp_sector" }, /unavailable/);
  await fails("report_crm_counts", { object: "accounts", group_by: "name", filters: [{ field: "custom.mcp_sector", equals: "Software" }] }, /unavailable/);
  const counts = await ok("report_crm_counts", { object: "accounts", group_by: "name" });
  assert.ok(counts.groups.some((group: { value: string; count: number }) => group.value === "MCP Smoke Account" && group.count === 1));
  assert.equal((await ok("report_crm_counts", { object: "accounts", group_by: "name", filters: [{ field: "name", equals: "MCP Smoke Account" }] })).groups.length, 1);
  assert.equal(counts.next_offset, null);
  await fails("list_my_opportunities", {}, /MCP access restriction on accounts/);
  await ok("find_leads");
  await ok("list_my_tasks");
  await fails("create_follow_up_task", { title: "Blocked write" }, /MCP access restriction on tasks/);
  await db.update(users).set({ role: "Admin" }).where(eq(users.id, rep.id));
  assert.equal((await ok("list_crm_records", accountLookup)).records[0]["custom.mcp_sector"], "Software");
  console.log("✓ all CRM objects query successfully, and live role policies constrain schemas, projections, filters and legacy tools");
  for (const object of ["accounts", "agreements", "tasks"] as const) {
    await storeObjectAccess(db, object, { minRole: "Read-only", fields: {} }, rep.id);
  }


  const statuses = await ok("list_lead_statuses");
  assert.ok(statuses.length > 0 && statuses[0].label, "no lead statuses seeded");
  const reasons = await ok("list_disqualify_reasons");
  assert.ok(reasons.length > 0, "no disqualify reasons seeded");
  console.log(`✓ ${statuses.length} statuses, ${reasons.length} disqualify reasons`);

  // ---- add ----------------------------------------------------------------
  const added = await ok("add_lead", {
    first_name: "Smoke",
    email: "smoke.test@example.com",
    source: "Traxio",
    verified_phone: "4155552671", // bare national number — asserts E.164 normalization below
    custom_fields: { last_name: "Test", organisation: "Smoke Co" },
  });
  assert.ok(added.lead_id, "add_lead returned no id");
  const leadId: string = added.lead_id;
  console.log(`✓ add_lead → ${leadId}`);

  await storeObjectAccess(db, "leads", {
    minRole: "Read-only", createRole: "Disabled", editRole: "Admin", deleteRole: "Disabled",
    fields: {}, reviewed: true,
  }, rep.id);
  await fails("add_lead", { first_name: "Denied create" }, /MCP access restriction on leads/);
  await ok("update_lead", { lead_id: leadId, first_name: "Smoke" });
  await fails("delete_lead", { lead_id: leadId }, /MCP access restriction on leads/);
  await storeObjectAccess(db, "leads", { minRole: "Read-only", editRole: "Disabled", fields: {} }, rep.id);
  await fails("update_lead", { lead_id: leadId, first_name: "Denied edit" }, /MCP access restriction on leads/);
  await fails("create_rule", { name: "Denied workflow", entity_type: "lead", message: "Follow up" }, /MCP access restriction on leads/);
  await ok("find_leads", { query: "Smoke" });
  await storeObjectAccess(db, "leads", { minRole: "Read-only", fields: {} }, rep.id);
  console.log("✓ unpublished objects stay hidden until reviewed, and create, edit and delete are checked independently");


  // ---- call activity + transcript -----------------------------------------
  await db.insert(interactions).values({
    leadId, channel: "call", direction: "outbound", kind: "call", source: "dialer",
    subject: "Connected — Interested", dialerCallSid: "CA_smoke", meta: { disposition: "connected", sentiment: "positive" },
  });
  await appendTranscriptLine(db, "CA_smoke", leadId, { track: "inbound_track", text: "Hi, it's Alex", at: new Date().toISOString() });
  const calls = await ok("list_calls", { lead_id: leadId });
  assert.equal(calls.count, 1, "list_calls should return the seeded call");
  assert.equal(calls.calls[0].callSid, "CA_smoke");
  assert.equal(calls.calls[0].disposition, "connected");
  await db.insert(interactions).values({
    leadId, channel: "call", direction: "outbound", kind: "aircallDone", source: "lemlist",
    occurredAt: new Date("2026-01-05T15:00:00Z"),
  });
  const day = await ok("list_calls", { lead_id: leadId, from: "2026-01-05T00:00:00-05:00", to: "2026-01-06T00:00:00-05:00" });
  assert.equal(day.count, 1, "from/to should isolate one day");
  assert.equal(day.calls[0].kind, "aircallDone");
  const page1 = await ok("list_calls", { lead_id: leadId, from: "2026-01-01T00:00:00Z", limit: 1 });
  assert.equal(page1.has_more, true);
  const page2 = await ok("list_calls", { lead_id: leadId, from: "2026-01-01T00:00:00Z", limit: 1, offset: page1.next_offset });
  assert.equal(page2.has_more, false);
  assert.notEqual(page1.calls[0].id, page2.calls[0].id);
  const dialer = await ok("list_calls", { lead_id: leadId, from: "2026-01-01T00:00:00Z", source: "dialer" });
  assert.equal(dialer.count, 1, "source=dialer should drop the lemlist echo");
  const activity = await ok("get_lead_activity", { lead_id: leadId, limit: 1 });
  assert.equal(activity.items.length, 1);
  assert.equal(activity.next_offset, 1);
  assert.ok(!Object.hasOwn(activity.items[0], "excerpt"));
  const withContent = await ok("get_lead_activity", { lead_id: leadId, include_content: true });
  assert.ok(Object.hasOwn(withContent.items[0], "excerpt"));

  const brief = await ok("save_lead_research", { lead_id: leadId, findings: [{ finding: "A call took place", source: "Call activity", activity_id: calls.calls[0].id }] });
  assert.ok(brief.id);
  const research = await ok("list_lead_research", { lead_id: leadId });
  assert.match(research.records[0].summary, /A call took place/);
  await fails("save_lead_research", { lead_id: leadId, findings: [{ finding: "Unverified", source: "Unknown" }] }, /source URL or CRM activity ID/i);
  const tx = await ok("get_call_transcript", { call_sid: "CA_smoke" });
  assert.equal(tx.transcript, "Rep: Hi, it's Alex");
  await fails("get_call_transcript", { call_sid: "CA_none" }, /No transcript/);
  console.log("✓ list_calls + get_call_transcript");

  // Attribution and phone normalization are the two things that silently degrade if this server is
  // wired up wrong (a null actor locks the record from inline editing; an un-normalized phone is
  // un-dialable), so assert both on the stored row rather than trusting the tool's own reply.
  const [stored] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  const [actorRow] = await db.select({ id: users.id }).from(users).where(eq(users.email, ACTOR)).limit(1);
  assert.equal(stored.createdBy, actorRow.id, "createdBy was not attributed to the actor email");
  assert.equal(stored.verifiedPhone, "+14155552671", `phone not normalized to E.164 (got ${stored.verifiedPhone})`);
  console.log("✓ write attributed to actor, phone normalized to E.164");

  await fails("add_lead", { first_name: "Dupe", email: "smoke.test@example.com" }, /already exists/);
  console.log("✓ duplicate email rejected");

  // ---- find ---------------------------------------------------------------
  const found = await ok("find_leads", { query: "smoke.test" });
  assert.equal(found.count, 1, `expected 1 match, got ${found.count}`);
  assert.equal(found.leads[0].id, leadId, "find_leads returned the wrong lead");
  console.log(`✓ find_leads located it (status ${found.leads[0].status})`);

  assert.equal(found.leads[0].source, "Traxio", "find_leads did not return the source");
  const bySource = await ok("find_leads", { source: "traxio" });
  assert.equal(bySource.count, 1, `expected 1 Traxio lead, got ${bySource.count}`);
  await fails("find_leads", { source: "No Such Source" }, /Valid:/);
  console.log("✓ find_leads filters by source (case-insensitive), unknown source rejected");

  // ---- every field, generic filters -----------------------------------------
  assert.equal(found.leads[0].customFields.organisation, "Smoke Co", "custom fields not returned");
  assert.ok("icpScore" in found.leads[0] && "enrichmentStatus" in found.leads[0], "built-in columns not all returned");
  const byCustom = await ok("find_leads", { filters: [{ field: "organisation", op: "contains", value: "smoke" }] });
  assert.equal(byCustom.count, 1, "custom-field filter missed");
  await db.update(leads).set({ icpScore: 80 }).where(eq(leads.id, leadId));
  assert.equal((await ok("find_leads", { filters: [{ field: "icpScore", op: "gte", value: 75 }] })).count, 1, "numeric gte missed");
  assert.equal((await ok("find_leads", { filters: [{ field: "icpScore", op: "gt", value: 80 }] })).count, 0, "numeric gt matched");
  assert.equal((await ok("find_leads", { filters: [{ field: "source", op: "one_of", value: ["traxio", "lemlist"] }, { field: "doNotContact", value: false }] })).count, 1, "label/boolean filter missed");
  const fields = await ok("list_lead_fields");
  const names = [...fields.builtin, ...fields.custom, ...fields.undefinedCustomKeys].map((f: { name: string }) => f.name);
  for (const n of ["icpScore", "source", "organisation"]) assert.ok(names.includes(n), `list_lead_fields missing ${n}`);

  // A minRole-restricted custom field is hidden from, and unfilterable by, an under-privileged actor.
  await db.insert(customFieldDefs).values({ key: "secret_note", label: "Secret", fieldType: "text", entityTypes: ["lead"], minRole: "Admin" });
  await db.update(leads).set({ customFields: { organisation: "Smoke Co", secret_note: "x" } }).where(eq(leads.id, leadId));
  const anonServer = new McpServer({ name: "gtm-engine-anon", version: "1.0.0" });
  registerGtmTools(anonServer, db, null, "read");
  const anon = new Client({ name: "smoke-anon", version: "1.0.0" });
  const [ac, as] = InMemoryTransport.createLinkedPair();
  await Promise.all([anonServer.connect(as), anon.connect(ac)]);
  const anonFind = (await anon.callTool({ name: "find_leads", arguments: { query: "smoke.test" } })) as ToolResult;
  assert.ok(!("secret_note" in JSON.parse(text(anonFind)).leads[0].customFields), "restricted field leaked");
  const anonFilter = (await anon.callTool({ name: "find_leads", arguments: { filters: [{ field: "secret_note", value: "x" }] } })) as ToolResult;
  assert.equal(anonFilter.isError, true, "restricted field was filterable");
  assert.ok("secret_note" in (await ok("find_leads", { query: "smoke.test" })).leads[0].customFields, "admin actor lost the field");
  await anon.close();
  console.log("✓ all fields returned; custom/numeric/label filters work; restricted fields hidden by role");

  const [member] = await db.insert(users).values({ name: "Example Member", email: "mcp-member@example.test", role: "Member" }).returning();
  const memberServer = new McpServer({ name: "gtm-engine-member", version: "1.0.0" });
  registerGtmTools(memberServer, db, { userId: member.id }, "write");
  const memberClient = new Client({ name: "smoke-member", version: "1.0.0" });
  const [memberSide, memberPeer] = InMemoryTransport.createLinkedPair();
  await Promise.all([memberServer.connect(memberPeer), memberClient.connect(memberSide)]);
  const memberCall = async (name: string, args: Record<string, unknown>) =>
    (await memberClient.callTool({ name, arguments: args })) as ToolResult;

  assert.match(text(await memberCall("delete_lead", { lead_id: leadId })), /requires the Admin role/);
  assert.match(text(await memberCall("create_custom_field", { label: "Forbidden", field_type: "text", entity_types: ["lead"] })), /requires the Admin role/);
  assert.match(text(await memberCall("update_lead", { lead_id: leadId, first_name: "Example" })), /permission to edit/);
  assert.match(text(await memberCall("add_lead", { first_name: "Example", custom_fields: { secret_note: "restricted" } })), /permission to write/);
  const owned = await memberCall("add_lead", { first_name: "Member-owned fixture" });
  assert.notEqual(owned.isError, true, text(owned));
  const ownId = JSON.parse(text(owned)).lead_id;
  const edited = await memberCall("update_lead", { lead_id: ownId, first_name: "Renamed fixture" });
  assert.notEqual(edited.isError, true, text(edited));
  await db.update(users).set({ role: "Read-only" }).where(eq(users.id, member.id));
  assert.match(text(await memberCall("update_lead", { lead_id: ownId, first_name: "Example" })), /requires the Member role/);
  await memberClient.close();
  console.log("✓ MCP enforces role, ownership, field permissions and current role changes");

  await fails("find_leads", { status: "No Such Status" }, /Valid:/);
  console.log("✓ unknown status rejected, valid labels listed");

  // ---- move ---------------------------------------------------------------
  const target = statuses.find((s: { label: string }) => s.label !== found.leads[0].status)!.label;
  const moved = await ok("set_lead_status", { lead_id: leadId, status: target });
  assert.equal(moved.moved, true, "set_lead_status did not move the lead");
  const again = await ok("set_lead_status", { lead_id: leadId, status: target });
  assert.equal(again.moved, false, "re-moving to the same status should report moved:false, not a silent success");
  console.log(`✓ moved to "${target}"; repeat move reported as a no-op`);

  await fails("set_lead_status", { lead_id: leadId, status: "Nope" }, /Unknown status/);
  await fails("set_lead_status", { lead_id: "not-a-uuid", status: target }, /uuid|invalid|expected/i);
  console.log("✓ bad status and malformed id rejected");

  // ---- update -------------------------------------------------------------
  await ok("update_lead", { lead_id: leadId, first_name: "Smoked" });
  const renamed = await ok("find_leads", { query: "smoke.test" });
  assert.equal(renamed.leads[0].firstName, "Smoked", "update_lead did not persist");
  console.log("✓ update_lead persisted");

  // ---- reassign -----------------------------------------------------------
  await fails("reassign_leads", { lead_ids: [leadId], new_owner_email: "nobody@example.com" }, /No user with email/);
  await fails(
    "reassign_leads",
    { lead_ids: [leadId, "00000000-0000-0000-0000-000000000000"], new_owner_email: ACTOR },
    /unknown or deleted/
  );
  const reassigned = await ok("reassign_leads", { lead_ids: [leadId], new_owner_email: ACTOR });
  assert.equal(reassigned.reassigned, 1, "reassign_leads count wrong");
  console.log("✓ reassign_leads: bad owner and partial-id batch both refused, valid batch applied");

  // ---- disqualify ---------------------------------------------------------
  const dq = await ok("disqualify_lead", { lead_id: leadId, category: reasons[0].category, reason: reasons[0].reason });
  assert.equal(dq.disqualified, true, "disqualify_lead failed");
  console.log(`✓ disqualified (${reasons[0].category} / ${reasons[0].reason})`);

  // ---- delete -------------------------------------------------------------
  await fails("delete_lead", { lead_id: "00000000-0000-0000-0000-000000000000" }, /No lead with id/);
  const deleted = await ok("delete_lead", { lead_id: leadId });
  assert.equal(deleted.deleted, true, "delete_lead failed");
  const afterDelete = await ok("find_leads", { query: "smoke.test" });
  assert.equal(afterDelete.count, 0, "soft-deleted lead still shows up in find_leads");
  await fails("delete_lead", { lead_id: leadId }, /is deleted/);
  console.log("✓ soft delete hides the lead; second delete refused");

  // ---- rules --------------------------------------------------------------
  const before = (await ok("list_rules")).length;
  const created = await ok("create_rule", {
    name: "Smoke rule",
    entity_type: "lead",
    message: "Smoke test rule",
    trigger_type: "status_reached",
    to_status: statuses[0].label,
    action_type: "notify_owner",
  });
  assert.ok(created.rule.id, "create_rule returned no rule");
  assert.equal(created.rule.enabled, true, "new rule should default to enabled");
  const ruleId: string = created.rule.id;

  await fails(
    "create_rule",
    { name: "No status", entity_type: "lead", message: "x", trigger_type: "status_reached" },
    /status to trigger on/
  );
  await fails(
    "create_rule",
    { name: "Empty conditions", entity_type: "lead", message: "x", trigger_type: "field_condition" },
    /at least one condition/
  );
  console.log("✓ create_rule works; missing to_status and empty field_condition both refused");

  const paused = await ok("update_rule", { rule_id: ruleId, enabled: false });
  assert.equal(paused.rule.enabled, false, "update_rule did not pause the rule");
  assert.equal((await ok("list_rules")).length, before + 1, "rule count wrong after create");

  await ok("delete_rule", { rule_id: ruleId });
  assert.equal((await ok("list_rules")).length, before, "rule was not deleted");
  await fails("delete_rule", { rule_id: ruleId }, /No rule with id/);
  console.log("✓ rule paused, deleted; second delete refused");


  // ---- API keys + scope gating ------------------------------------------
  // The remote endpoint (app/api/mcp/route.ts) trusts verifyMcpKey to decide who a caller is and
  // what it may do, and trusts registerGtmTools to make a read key physically unable to reach a
  // write tool. Both are asserted here because both are security boundaries, not conveniences.
  const minted = await createMcpKey(db, { name: "Smoke agent", userEmail: ACTOR, scope: "read" }, null);
  const apiQuery = (body: unknown, key = minted.key) => handleCrmQuery(new Request("https://example.test/api/v1/query", {
    method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body),
  }), db);
  assert.equal((await apiQuery({ operation: "objects" }, "invalid")).status, 401);
  assert.equal((await apiQuery({ operation: "invalid" })).status, 400);
  assert.ok((await (await apiQuery({ operation: "objects" })).json()).objects.includes("accounts"));
  assert.ok((await (await apiQuery({ operation: "count_by", object: "accounts", group_by: "name" })).json()).groups.some((group: { value: string }) => group.value === "MCP Smoke Account"));
  await db.insert(schema.accounts).values(Array.from({ length: 101 }, (_, i) => ({ name: `Pagination ${i.toString().padStart(3, "0")}` })));
  const firstPage = await (await apiQuery({ operation: "count_by", object: "accounts", group_by: "name" })).json();
  assert.equal(firstPage.groups.length, 100);
  assert.equal(firstPage.next_offset, 100);
  const secondPage = await (await apiQuery({ operation: "count_by", object: "accounts", group_by: "name", offset: firstPage.next_offset })).json();
  assert.ok(secondPage.groups.length > 0);
  assert.equal(secondPage.next_offset, null);
  await storeObjectAccess(db, "accounts", { minRole: "Read-only", fields: { "custom.mcp_sector": "Manager" } }, actorRow.id);
  await db.update(users).set({ role: "Member" }).where(eq(users.id, actorRow.id));
  assert.equal((await apiQuery({ operation: "count_by", object: "accounts", group_by: "custom.mcp_sector" })).status, 403);
  await db.update(users).set({ role: "Admin" }).where(eq(users.id, actorRow.id));
  assert.equal((await apiQuery({ operation: "count_by", object: "accounts", group_by: "custom.mcp_sector" })).status, 200);
  assert.match(minted.key, /^gtm_[0-9a-f]{48}$/, `minted key has the wrong shape: ${minted.key.slice(0, 8)}…`);
  assert.equal(minted.scope, "read");

  const verified = await verifyMcpKey(db, minted.key);
  assert.equal(verified?.userEmail, ACTOR, "key did not resolve to its user");
  assert.equal(verified?.scope, "read", "key did not resolve to its scope");
  assert.equal(await verifyMcpKey(db, "gtm_" + "0".repeat(48)), null, "an unknown key must not verify");
  assert.equal(await verifyMcpKey(db, ""), null, "an empty key must not verify");
  console.log("✓ key minted, verified, and resolves to the right user + scope");

  await assert.rejects(
    () => createMcpKey(db, { name: "Orphan", userEmail: "nobody@example.com", scope: "read" }, null),
    /No user with email/,
    "a key must not be mintable for a nonexistent user"
  );

  const [summary] = await listMcpKeys(db);
  assert.equal(summary.lastUsedAt instanceof Date, true, "verify should stamp lastUsedAt");

  assert.equal(verified?.userId, actorRow.id, "key must be bound to the user's immutable ID");
  await db.update(users).set({ active: false }).where(eq(users.id, actorRow.id));
  assert.equal(await verifyMcpKey(db, minted.key), null, "disabled users must lose MCP access");
  await db.update(users).set({ active: true }).where(eq(users.id, actorRow.id));

  await revokeMcpKey(db, minted.id);
  assert.equal((await apiQuery({ operation: "objects" })).status, 401);
  assert.equal(await verifyMcpKey(db, minted.key), null, "a revoked key must stop verifying immediately");
  console.log("✓ orphan key refused; revoked key stops verifying");

  // A read-scoped registration must expose the read tools and NOT register the write ones — an
  // agent set to run tools without approval then cannot reach them even by name.
  const readServer = new McpServer({ name: "gtm-engine", version: "1.0.0" });
  process.env.LEMLIST_API_KEY = "registration-only";
  registerGtmTools(readServer, db, ACTOR, "read");
  delete process.env.LEMLIST_API_KEY;
  const readClient = new Client({ name: "smoke-read", version: "1.0.0" });
  const [rc, rs] = InMemoryTransport.createLinkedPair();
  await Promise.all([readServer.connect(rs), readClient.connect(rc)]);

  const readTools = (await readClient.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(
    readTools,
    ["check_lemlist_unsubscribe", "describe_crm_object", "find_leads", "get_call_transcript", "get_campaign", "get_campaign_sequence", "get_engine_sequence", "get_enrichment", "get_lead_activity", "get_lead_engine_sequences", "get_lemlist_contact", "get_lemlist_conversation", "get_lemlist_lead", "get_lemlist_workspace", "list_calls", "list_campaigns", "list_crm_objects", "list_crm_records", "list_disqualify_reasons", "list_engine_sequences", "list_lead_fields", "list_lead_research", "list_lead_statuses", "list_lemlist_inbox", "list_lemlist_tasks", "list_message_templates", "list_my_opportunities", "list_my_tasks", "list_rules", "list_signals", "report_crm_counts", "search_lemlist_contacts", "search_people_database"],
    `read scope exposed unexpected tools: ${readTools.join(", ")}`
  );
  for (const w of ["create_custom_field", "create_follow_up_task", "complete_my_task", "add_lead", "update_lead", "set_lead_status", "disqualify_lead", "reassign_leads", "delete_lead", "create_rule", "update_rule", "delete_rule", "start_campaign", "pause_campaign", "create_campaign"]) {
    assert.ok(!readTools.includes(w), `${w} must not be registered for a read key`);
  }
  const blocked = (await readClient.callTool({
    name: "delete_lead",
    arguments: { lead_id: "00000000-0000-0000-0000-000000000000" },
  }).catch((e: unknown) => ({ isError: true, content: [{ type: "text", text: String(e) }] }))) as ToolResult;
  assert.equal(blocked.isError, true, "a read key calling delete_lead must fail");
  console.log(`✓ read scope exposes only ${readTools.length} read tools; delete_lead unreachable`);
  await readClient.close();


  // ---- the HTTP endpoint fails closed -----------------------------------
  // app/api/mcp/route.ts guards in this order: no DB -> 503, no key -> 401, bad key -> 401. The
  // keyless path returns before getDb() is ever called, so it is assertable here without a real
  // Postgres behind it — and it is the property that matters most, since /api/* is not covered by
  // proxy.ts's auth matcher and this route is reachable from the public internet.
  process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://u:p@127.0.0.1:5432/none";
  const { POST } = await import("../app/api/mcp/route");
  const body = JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id: 1 });
  const hdrs = { "content-type": "application/json", accept: "application/json, text/event-stream" };

  const noKey = await POST(new Request("https://x.test/api/mcp", { method: "POST", headers: hdrs, body }));
  assert.equal(noKey.status, 401, `a keyless request must be 401, got ${noKey.status}`);
  assert.match(noKey.headers.get("www-authenticate") ?? "", /Bearer/, "401 should carry a WWW-Authenticate challenge");
  assert.match(JSON.stringify(await noKey.json()), /unauthorized/, "401 body should say why");
  console.log("✓ HTTP endpoint: keyless request refused with 401 before any DB access");

  await client.close();
  console.log("\nAll MCP checks passed (PGlite — no real database touched).");
}

main().catch((err) => {
  console.error("\n✗ MCP smoke test failed:", err instanceof Error ? (err.stack ?? err.message) : err);
  process.exit(1);
});

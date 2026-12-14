import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { accounts, interactions, orgSettings, opportunities, opportunityStages } from "../lib/db/schema";
import { searchRecords } from "../lib/ask-nyra/search";
import { recordSources, targetSchema } from "../lib/ask-nyra/record";
import { citedAnswer, generateAnswer, unknownAnswer } from "../lib/ask-nyra/answer";

async function main() {
  const pg = new PGlite();
  const db = drizzle(pg);
  try {
    await migrate(db, { migrationsFolder: "./drizzle" });
    const user = { id: crypto.randomUUID(), role: "Member" as const };
    const [a,b] = await db.insert(accounts).values([
      { name: "Visible", domain: "hidden.test", customFields: { region: "North" } },
      { name: "Unrelated" },
    ]).returning();
    await db.insert(interactions).values([a,b].map(row => ({
      accountId: row.id, channel: "email", direction: "inbound", kind: "reply", body: row.name + " email", meta: { token: "secret" },
    })));
    await db.insert(orgSettings).values({ key: "mcp_access:accounts", value: JSON.stringify({ minRole: "Read-only", fields: { domain: "Admin" } }) });
    assert.equal((await searchRecords(db, user, "visible"))[0].id, a.id);
    assert.equal((await searchRecords(db, user, b.id))[0].name, "Unrelated");
    await pg.exec("INSERT INTO tasks (title) VALUES ('Restricted task')");
    assert.deepEqual(await searchRecords(db, user, "Restricted task"), []);
    const [task] = await searchRecords(db, { ...user, role: "Manager" }, "Restricted task");
    assert.equal(task.object, "tasks");
    assert.deepEqual(await recordSources(db, user, task), []);
    assert.deepEqual(await searchRecords(db, user, "hidden.test"), []);
    assert.deepEqual(await searchRecords(db, user, "%"), []);
    const target = targetSchema.parse({ object: "accounts", id: a.id });
    assert(!targetSchema.safeParse({ ...target, filters: [] }).success);
    const sources = await recordSources(db, user, target);
    const text = JSON.stringify(sources);
    assert.match(text, /Visible email/);
    assert.match(text, /North/);
    assert.doesNotMatch(text, /secret|Unrelated|hidden.test/);
    assert.deepEqual(citedAnswer('{"answer":"Unknown","citations":[999]}',sources), unknownAnswer);
    assert.deepEqual(citedAnswer('{"answer":"Unknown","citations":[]}',sources), unknownAnswer);
    assert.deepEqual(citedAnswer('{"answer":"Visible","citations":[0]}',sources).sources, [sources[0]]);
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        assert.equal(body.output_config.format.type, "json_schema");
        assert.equal(body.tools, undefined);
        assert.doesNotMatch(body.messages[0].content, /Unrelated|hidden.test|secret/);
        return Response.json({ type: "message", stop_reason: "end_turn", usage: { input_tokens: 50, output_tokens: 10 },
          content: [{ type: "text", text: JSON.stringify({ answer: "Visible", citations: [0] }) }] });
      };
      const result = await generateAnswer("test-only", sources, ["What is the account name?"]);
      assert.equal(result.answer, "Visible");
      assert.equal(result.sources[0].text, "Visible");
    } finally { globalThis.fetch = originalFetch; }
    const [stage] = await db.insert(opportunityStages).values({ label: "Test stage", position: 1000 }).returning();
    const [deal] = await db.insert(opportunities).values({ name: "One deal", accountId: a.id, stageId: stage.id }).returning();
    const dealText = JSON.stringify(await recordSources(db, user, { object: "opportunities", id: deal.id }));
    assert.match(dealText, /Test stage/);
    assert.doesNotMatch(dealText, /Visible email/);
    await db.insert(orgSettings).values({ key: "mcp_access:opportunities", value: JSON.stringify({ minRole:"Disabled", fields:{} }) });
    assert.deepEqual(await recordSources(db, user, { object:"opportunities", id:deal.id }), []);
    assert.deepEqual(await searchRecords(db, user, "One deal"), []);
    console.log("Ask Nyra record isolation, access and citation checks passed.");
  } finally { await pg.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

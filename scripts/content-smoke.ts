/* Checks Engine → Content (lib/engine/content.ts): publishDue / publishNow
   on PGlite with a fake LinkedIn. Run: npm run content:smoke */
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../lib/db/schema";
import { publishDue, publishNow, type Publisher } from "../lib/engine/content";

process.env.MAILBOX_TOKEN_KEY ||= Buffer.alloc(32, 7).toString("base64");

async function main() {
  const { encryptSecret } = await import("../lib/outreach/crypto");
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  const [ann] = await d.insert(schema.users).values({ name: "Ann", email: "ann@x.test" }).returning();
  const [bob] = await d.insert(schema.users).values({ name: "Bob", email: "bob@x.test" }).returning();
  const now = new Date("2026-10-28T12:00:00Z");
  await d.insert(schema.linkedinAccounts).values({ userId: ann.id, personUrn: "urn:li:person:ann", accessTokenEnc: encryptSecret("tok-ann"), expiresAt: new Date("2026-12-01") });

  const sent: string[] = [];
  const fake: Publisher = async (token, urn, text) => {
    assert.equal(token, "tok-ann");
    assert.equal(urn, "urn:li:person:ann");
    if (text === "boom") throw new Error("LinkedIn said 422.");
    sent.push(text);
    return `https://www.linkedin.com/feed/update/urn:li:share:${sent.length}/`;
  };
  const post = async (authorId: string, body: string, status: string, scheduledAt: Date | null) =>
    (await d.insert(schema.contentPosts).values({ authorId, body, status, scheduledAt }).returning())[0];
  const due = await post(ann.id, "due", "scheduled", new Date("2026-10-28T11:59:00Z"));
  const later = await post(ann.id, "later", "scheduled", new Date("2026-10-28T13:00:00Z"));
  await post(ann.id, "draft", "draft", null);
  const noAcct = await post(bob.id, "bob's", "scheduled", new Date("2026-10-28T10:00:00Z"));
  const boom = await post(ann.id, "boom", "scheduled", new Date("2026-10-28T11:00:00Z"));

  assert.deepEqual(await publishDue(d, fake, now), { posted: 1, failed: 2 });
  assert.deepEqual(sent, ["due"]);
  const get = async (id: string) => (await d.select().from(schema.contentPosts).where(eq(schema.contentPosts.id, id)))[0];
  assert.equal((await get(due.id)).status, "posted");
  assert.match((await get(due.id)).postUrl!, /urn:li:share:1/);
  assert.equal((await get(later.id)).status, "scheduled");
  assert.match((await get(noAcct.id)).lastError!, /hasn't connected/);
  assert.equal((await get(boom.id)).lastError, "LinkedIn said 422.");
  assert.deepEqual(await publishDue(d, fake, now), { posted: 0, failed: 0 }, "a second tick re-sent something");
  console.log("✓ publishDue: only due posts, once; missing account and API errors recorded");

  assert.equal(await publishNow(d, later.id, fake, now), true);
  await assert.rejects(publishNow(d, later.id, fake, now), /already posted/);
  assert.deepEqual(sent, ["due", "later"]);
  console.log("✓ publishNow: posts once, refuses a second time");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});

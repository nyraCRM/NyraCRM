/* Checks Engine → Warm leads (lib/engine/warm-leads.ts): the ranking, then the query on PGlite.
   Run: npm run warm-leads:smoke */
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../lib/db/schema";
import { seedReference } from "../lib/db/seed";
import { rankWarmLeads, queryWarmLeads, type SignalRow } from "../lib/engine/warm-leads";

const at = (h: number) => new Date(Date.UTC(2026, 9, 28, h));
const row = (leadId: string, kind: string, h: number, direction = "inbound"): SignalRow => ({ leadId, kind, direction, channel: "email", body: `${kind} body`, occurredAt: at(h) });

const ranked = rankWarmLeads([
  row("click", "clicked", 10),
  row("ask", "clicked", 1),
  row("ask", "meeting_request", 2),
  row("opens", "opened", 11),
  row("no", "clicked", 9),
  row("no", "not_interested", 10),
  row("booked", "interested", 3),
  row("booked", "meeting_booked", 4),
  row("done", "interested", 5),
  row("done", "sent", 6, "outbound"),
  row("li", "gojiberry_lead_created", 12),
]);
const ids = ranked.map((r) => r.leadId);
assert.deepEqual(ids, ["ask", "click", "li", "done"], `order was ${ids.join(",")}`);
assert.equal(ranked[0].signal, "Asked for a call");
assert.equal(ranked[0].signals, 2);
assert.equal(ranked.at(-1)!.followedUp, true);
console.log("✓ strongest signal first; opens ignored; no / booked dropped; followed-up last");

async function db() {
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  await seedReference(d);
  const statuses = await d.select().from(schema.leadStatuses);
  const open = statuses.find((x) => x.systemRole === "open") ?? statuses[0];
  const dq = statuses.find((x) => x.systemRole === "disqualified")!;
  const lead = async (firstName: string, extra: Partial<typeof schema.leads.$inferInsert> = {}) =>
    (await d.insert(schema.leads).values({ firstName, statusId: open.id, email: `${firstName}@x.test`, customFields: { organisation: "Acme", job_title: "CTO", linkedin: "https://linkedin.com/in/x" }, ...extra }).returning())[0];
  const now = new Date("2026-10-28T12:00:00Z");
  const hit = (leadId: string, kind: string, hoursAgo: number) =>
    d.insert(schema.interactions).values({ leadId, channel: "email", direction: "inbound", kind, body: "hello", source: "engine", occurredAt: new Date(now.getTime() - hoursAgo * 3_600_000) });
  const ann = await lead("Ann");
  const bob = await lead("Bob", { doNotContact: true });
  const cat = await lead("Cat", { statusId: dq.id });
  const dan = await lead("Dan");
  await hit(ann.id, "interested", 2);
  await hit(bob.id, "interested", 2);
  await hit(cat.id, "clicked", 2);
  await hit(dan.id, "clicked", 24 * 10); // outside 7 days
  const week = await queryWarmLeads(d, 7, 50, now);
  assert.deepEqual(week.map((r) => r.name), ["Ann"], "DNC / disqualified / out-of-window leads leaked in");
  assert.equal(week[0].company, "Acme");
  assert.equal(week[0].linkedin, "https://linkedin.com/in/x");
  assert.equal((await queryWarmLeads(d, 30, 50, now)).length, 2);
  console.log("✓ query on PGlite: window, DNC and disqualified respected; company and LinkedIn read");
}
db().catch((e) => {
  console.error(e);
  process.exit(1);
});

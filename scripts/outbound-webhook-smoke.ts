/* Smoke test for outbound webhooks (PGlite + a throwaway localhost receiver, no real DB, no
   outside network). Covers the two bits of actual logic in lib/webhooks/outbound.ts: which
   subscriptions a given event matches, and what the delivery itself looks like. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../lib/db/schema";
import { leadStatuses, leads, outboundWebhooks } from "../lib/db/schema";
import { createOutboundWebhook, emitWebhook, signPayload } from "../lib/webhooks/outbound";

let failures = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log("  ✓ " + name);
  else {
    failures++;
    console.log("  ✗ " + name, extra ?? "");
  }
}

type Received = { event: string; signature: string; body: string };

async function main() {
  const received: Received[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      received.push({
        event: String(req.headers["x-gtm-event"] ?? ""),
        signature: String(req.headers["x-gtm-signature"] ?? ""),
        body,
      });
      res.writeHead(200).end("ok");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;

  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "./drizzle" });

  const [status] = await db.insert(leadStatuses).values({ label: "Open", position: 0 }).returning();
  const [lead] = await db.insert(leads).values({ firstName: "Ada", email: "ada@example.com", statusId: status.id }).returning();

  console.log("URL validation");
  await createOutboundWebhook(db, { name: "http is rejected", targetUrl: "http://example.com/x", events: [] }, null)
    .then(() => check("plain http on a remote host is rejected", false))
    .catch(() => check("plain http on a remote host is rejected", true));

  console.log("Event matching");
  const all = await createOutboundWebhook(db, { name: "catch-all", targetUrl: url, events: [] }, null);
  await createOutboundWebhook(db, { name: "leads only", targetUrl: url, events: ["lead.created"] }, null);
  await createOutboundWebhook(db, { name: "opps only", targetUrl: url, events: ["opportunity.updated"] }, null);
  const paused = await createOutboundWebhook(db, { name: "paused", targetUrl: url, events: [] }, null);
  await db.update(outboundWebhooks).set({ active: false }).where(eq(outboundWebhooks.id, paused.id));

  await emitWebhook(db, "lead", "created", lead.id);
  check("a lead.created reaches the catch-all and the lead.created sub, not the opp one or the paused one", received.length === 2, received.length);

  const payload = JSON.parse(received[0].body);
  check("payload names the event", payload.event === "lead.created", payload.event);
  check("payload carries the record id", payload.id === lead.id);
  check("payload resolves the status label, not just the UUID", payload.data?.status === "Open", payload.data?.status);
  check("payload carries the record's own fields", payload.data?.email === "ada@example.com");
  check("signature verifies against the subscription secret", received[0].signature === signPayload(all.secret, received[0].body));

  received.length = 0;
  await emitWebhook(db, "opportunity", "updated", lead.id); // no such opportunity: data is null, delivery still happens
  check("an event with no matching record still delivers (data null)", received.length === 2 && JSON.parse(received[0].body).data === null, received.length);

  console.log("Delivery failures are recorded, not thrown");
  const [row] = await db.select().from(outboundWebhooks).where(eq(outboundWebhooks.id, all.id));
  check("a successful delivery records its status", row.lastStatus === 200, row.lastStatus);
  check("a successful delivery clears the error", row.lastError === null, row.lastError);

  server.close();
  const dead = await createOutboundWebhook(db, { name: "dead receiver", targetUrl: url, events: [] }, null);
  await emitWebhook(db, "lead", "updated", lead.id); // server is down — must not throw
  const [deadRow] = await db.select().from(outboundWebhooks).where(eq(outboundWebhooks.id, dead.id));
  check("an unreachable receiver records an error instead of throwing", !!deadRow.lastError, deadRow.lastError);

  console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

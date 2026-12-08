/* Smoke test for the Traxio inbound webhook (PGlite, no real DB / no network): signature check,
   create-from-LinkedIn, match-on-LinkedIn, event-id idempotency, reply promotion. */
import { createHmac } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../lib/db/schema";
import { leadStatuses, leads, interactions } from "../lib/db/schema";
import { ingestTraxioEvent, validTraxioSignature } from "../lib/traxio/ingest";

let failures = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log("  ✓ " + name);
  else {
    failures++;
    console.log("  ✗ " + name, extra ?? "");
  }
}

// The exact test payload Traxio's dashboard sends.
const sent = {
  id: "evt_example170c962c1024bb3ffa7ffe97bb6b75",
  event: "message.sent",
  campaign_id: "b22ad9e2-1364-4a89-afb3-1796828f3bee",
  message: { text: "Hey Nirav, this is a Traxio webhook test.", timestamp: "2026-10-19T17:54:01.226Z", platform_message_id: "test-platform-message-id" },
  prospect: { evangelist_id: "00000000-0000-0000-0000-000000000001", name: "Nirav Mehta", linkedin_url: "https://www.linkedin.com/in/example" },
};

async function main() {
  console.log("Signature");
  const body = JSON.stringify(sent);
  const sig = "sha256=" + createHmac("sha256", "s3cret").update(body).digest("hex");
  check("valid signature accepted", validTraxioSignature(body, sig, "s3cret"));
  check("wrong secret rejected", !validTraxioSignature(body, sig, "other"));
  check("tampered body rejected", !validTraxioSignature(body + " ", sig, "s3cret"));
  check("missing header rejected", !validTraxioSignature(body, null, "s3cret"));
  check("unset secret fails closed", !validTraxioSignature(body, sig, undefined));

  const db = drizzle(new PGlite(), { schema });
  await migrate(db, { migrationsFolder: "./drizzle" });
  await db.insert(leadStatuses).values({ label: "Open", position: 0 });
  await db.insert(leadStatuses).values({ label: "Working", position: 1 });

  console.log("message.sent for an unknown prospect");
  const r1 = await ingestTraxioEvent(db, sent);
  check("created", r1.ok && r1.status === "created", r1);
  const lead = r1.ok ? (await db.select().from(leads).where(eq(leads.id, r1.leadId)))[0] : undefined;
  check("first name split from prospect.name", lead?.firstName === "Nirav", lead);
  check("linkedin stored", (lead?.customFields as Record<string, unknown>)?.linkedin === sent.prospect.linkedin_url, lead);

  console.log("same event redelivered");
  const r2 = await ingestTraxioEvent(db, sent);
  check("duplicate", r2.ok && r2.status === "duplicate", r2);

  console.log("reply from the same prospect (trailing slash, different case)");
  const r3 = await ingestTraxioEvent(db, {
    ...sent,
    id: "evt_reply1",
    event: "message.received",
    prospect: { ...sent.prospect, linkedin_url: "https://www.LinkedIn.com/in/example/" },
  });
  check("matched existing lead", r3.ok && r1.ok && r3.status === "matched" && r3.leadId === r1.leadId, r3);
  const rows = r1.ok ? await db.select().from(interactions).where(eq(interactions.leadId, r1.leadId)) : [];
  check("two timeline rows (sent + reply)", rows.length === 2, rows.length);
  check("reply is inbound", rows.some((r) => r.kind === "reply" && r.direction === "inbound"), rows);

  console.log("payload with no linkedin_url");
  const r4 = await ingestTraxioEvent(db, { id: "evt_x", event: "message.sent", prospect: { name: "X" } });
  check("rejected, not thrown", !r4.ok, r4);

  console.log(failures ? `\n${failures} failure(s)` : "\nall passed");
  process.exit(failures ? 1 : 0);
}
main();

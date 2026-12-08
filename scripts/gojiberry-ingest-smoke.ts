/* Smoke test for the Gojiberry inbound ingest path (PGlite, no real DB / no network).
   Drives ingestGojiberryLeadCreated() / ingestGojiberryLeadReply() the way the webhook receiver
   does, against Gojiberry's real confirmed Contact field names (see docs/gojiberry-sync.md and
   lib/gojiberry/ingest.ts's own header) — id-first matching (Gojiberry's permanent Contact id,
   numeric), email as fallback since it's not guaranteed present, and content-hash idempotency
   (never the Contact id itself — see ingest.ts for why that would be a real bug). */
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq, and } from "drizzle-orm";
import * as schema from "../lib/db/schema";
import { leadStatuses, leads, interactions, tasks } from "../lib/db/schema";
import { ingestGojiberryLeadCreated, ingestGojiberryLeadReply } from "../lib/gojiberry/ingest";

let failures = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log("  ✓ " + name);
  else {
    failures++;
    console.log("  ✗ " + name, extra ?? "");
  }
}

async function main() {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "./drizzle" });

  await db.insert(leadStatuses).values({ label: "Open", position: 0 }).returning();
  await db.insert(leadStatuses).values({ label: "Working", position: 1 }).returning();

  console.log("Scenario A — brand-new lead created from a lead_created webhook (real Contact fields)");
  const r1 = await ingestGojiberryLeadCreated(db, {
    id: 101,
    email: "sam@northwind.io",
    firstName: "Sam",
    lastName: "Okafor",
    company: "Northwind",
    website: "northwind.io",
    jobTitle: "VP Sales",
    profileUrl: "https://linkedin.com/in/samokafor",
  });
  check("ok", r1.ok === true);
  check("status created", r1.ok && r1.status === "created", r1);
  const leadA = r1.ok ? (await db.select().from(leads).where(eq(leads.id, r1.leadId)))[0] : undefined;
  check("gojiberryLeadId stored as string of the numeric Contact id", leadA?.gojiberryLeadId === "101", leadA);
  check(
    "lead has customFields.organisation",
    Boolean(leadA?.customFields && (leadA.customFields as Record<string, unknown>).organisation === "Northwind"),
    leadA
  );
  check("lead source is GojiberryAI", await sourceIsGojiberry(db, leadA!.id), leadA);

  console.log("Scenario B — Contact with no email yet (id-first match, email not guaranteed)");
  const r2 = await ingestGojiberryLeadCreated(db, { id: 102, firstName: "Priya", lastName: "Rao", company: "Acme" });
  check("ok", r2.ok === true);
  check("status created", r2.ok && r2.status === "created", r2);
  const leadB = r2.ok ? (await db.select().from(leads).where(eq(leads.id, r2.leadId)))[0] : undefined;
  check("lead has no email", leadB?.email == null, leadB);

  console.log("Scenario C — payload with neither Contact id nor email is rejected, not thrown");
  const r3 = await ingestGojiberryLeadCreated(db, { firstName: "No Identity Person" });
  check("rejected cleanly", r3.ok === false, r3);

  console.log("Scenario C2 — Contact id present but no firstName is rejected, not thrown");
  const r3b = await ingestGojiberryLeadCreated(db, { id: 999 });
  check("rejected cleanly", r3b.ok === false, r3b);

  console.log("Scenario D — reply (Unibox-shaped, lastMessage) matches by id, promotes, creates task");
  const replyPayload = { id: 101, email: "sam@northwind.io", lastMessage: "Interesting, let's set up time next week." };
  const r4 = await ingestGojiberryLeadReply(db, replyPayload);
  check("ok", r4.ok === true);
  check("status matched (existing lead from scenario A)", r4.ok && r4.status === "matched", r4);
  const rows4 = await db.select().from(interactions).where(and(eq(interactions.leadId, leadA!.id), eq(interactions.kind, "reply")));
  check("one reply interaction, inbound, body = lastMessage", rows4.length === 1 && rows4[0].direction === "inbound" && rows4[0].body === replyPayload.lastMessage, rows4);
  check("channel inferred as linkedin (lastMessage present)", rows4[0]?.channel === "linkedin", rows4);
  const leadAAfter = (await db.select().from(leads).where(eq(leads.id, leadA!.id)))[0];
  const workingStatus = (await db.select().from(leadStatuses).where(eq(leadStatuses.label, "Working")))[0];
  check("lead promoted to Working", leadAAfter?.statusId === workingStatus?.id, leadAAfter);
  const taskRows = await db.select().from(tasks).where(eq(tasks.leadId, leadA!.id));
  check("follow-up task created", taskRows.length === 1 && taskRows[0].title.includes("replied"), taskRows);

  console.log("Scenario E — identical reply payload replayed is an idempotent no-op (content hash)");
  const r5 = await ingestGojiberryLeadReply(db, replyPayload);
  check("ok", r5.ok === true);
  check("status duplicate", r5.ok && r5.status === "duplicate", r5);
  const rows5 = await db.select().from(interactions).where(and(eq(interactions.leadId, leadA!.id), eq(interactions.kind, "reply")));
  check("still exactly one reply interaction", rows5.length === 1, rows5);
  const taskRows2 = await db.select().from(tasks).where(eq(tasks.leadId, leadA!.id));
  check("still exactly one follow-up task (no dupe on replay)", taskRows2.length === 1, taskRows2);

  console.log("Scenario F — interested:true reply is logged with kind 'interested', not 'reply'");
  const r6 = await ingestGojiberryLeadReply(db, { id: 102, lastMessage: "Yes let's talk", interested: true });
  check("ok", r6.ok === true);
  const rows6 = await db.select().from(interactions).where(and(eq(interactions.leadId, leadB!.id), eq(interactions.kind, "interested")));
  check("interested interaction row", rows6.length === 1, rows6);

  console.log(`\n${failures === 0 ? "All checks passed." : `${failures} check(s) failed.`}`);
  process.exit(failures === 0 ? 0 : 1);
}

async function sourceIsGojiberry(db: ReturnType<typeof drizzle>, leadId: string): Promise<boolean> {
  const [row] = await db
    .select({ label: schema.leadSources.label })
    .from(leads)
    .leftJoin(schema.leadSources, eq(leads.sourceId, schema.leadSources.id))
    .where(eq(leads.id, leadId));
  return row?.label === "GojiberryAI";
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

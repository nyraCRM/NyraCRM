/* Smoke test for the S9N Power Dialer inbound ingest path (PGlite, no real DB / no network).
   Drives ingestDialerCall() the way the webhook receiver (app/api/webhooks/dialer) does. */
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../lib/db/schema";
import { leadStatuses, leads, contacts, interactions } from "../lib/db/schema";
import { ingestDialerCall, mapDialerOutcome, syncDialerQueueContacts } from "../lib/dialer/ingest";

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

  const [status] = await db.insert(leadStatuses).values({ label: "Open", position: 0 }).returning();
  const [lead] = await db
    .insert(leads)
    .values({
      firstName: "Dana",
      email: "dana@acme.io",
      verifiedPhone: "+12129876543",
      statusId: status.id,
      lemlistLeadId: "lem_lead_1",
      lemlistCampaignId: "cam_1",
      customFields: { last_name: "Reeve", organisation: "Acme" },
    })
    .returning();

  console.log("Scenario A — kind mapping covers every disposition/sentiment combo the dialer sends");
  check("connected + meeting_scheduled -> call_positive", mapDialerOutcome("connected", "meeting_scheduled") === "call_positive");
  check("connected + demo_scheduled -> call_positive", mapDialerOutcome("connected", "demo_scheduled") === "call_positive");
  check("connected + interested -> call_positive", mapDialerOutcome("connected", "interested") === "call_positive");
  check("connected + no_interest -> not_interested", mapDialerOutcome("connected", "no_interest") === "not_interested");
  check("connected + do_not_contact -> do_not_contact", mapDialerOutcome("connected", "do_not_contact") === "do_not_contact");
  check("connected + callback -> connected", mapDialerOutcome("connected", "callback") === "connected");
  check("left_voicemail -> voicemail", mapDialerOutcome("left_voicemail", null) === "voicemail");
  check("no_answer -> no_answer", mapDialerOutcome("no_answer", null) === "no_answer");
  check("busy -> no_answer", mapDialerOutcome("busy", null) === "no_answer");
  check("wrong_number -> bad_number", mapDialerOutcome("wrong_number", null) === "bad_number");

  console.log("Scenario B — call matched by lemlist lead id, first CallSid insert");
  const r1 = await ingestDialerCall(db, {
    callSid: "CA_1",
    phone: "+12129876543",
    firstName: "Dana",
    lastName: "Reeve",
    email: "dana@acme.io",
    disposition: "connected",
    sentiment: "meeting_scheduled",
    notes: "Booked for Thursday 3pm",
    lemlistLeadId: "lem_lead_1",
    lemlistCampaignId: "cam_1",
  });
  check("ingest ok", r1.ok === true);
  check("status inserted", r1.ok && r1.status === "inserted", r1);
  check("kind call_positive", r1.ok && r1.kind === "call_positive", r1);
  check("leadMatched true", r1.ok && r1.leadMatched === true, r1);
  const rows1 = await db.select().from(interactions).where(eq(interactions.dialerCallSid, "CA_1"));
  check("one interaction row", rows1.length === 1);
  check("linked to local lead", rows1[0]?.leadId === lead.id);
  check("channel/direction/source", rows1[0]?.channel === "call" && rows1[0]?.direction === "outbound" && rows1[0]?.source === "dialer");
  check("notes captured as body", rows1[0]?.body === "Booked for Thursday 3pm");

  console.log("Scenario B2 — the matched lead was auto-promoted from Open to Working by that call");
  const [danaAfterCall] = await db.select().from(leads).where(eq(leads.id, lead.id)).limit(1);
  const [danaStatus] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, danaAfterCall.statusId!)).limit(1);
  check("lead promoted from Open to Working", danaStatus?.label === "Working", danaStatus);

  console.log("Scenario C — replaying the same CallSid is idempotent");
  const r2 = await ingestDialerCall(db, { callSid: "CA_1", disposition: "connected", sentiment: "meeting_scheduled", lemlistLeadId: "lem_lead_1" });
  check("status duplicate", r2.ok && r2.status === "duplicate", r2);
  const rows1b = await db.select().from(interactions).where(eq(interactions.dialerCallSid, "CA_1"));
  check("still one row (no dup)", rows1b.length === 1);

  console.log("Scenario D — call matched by verified phone (no lemlistLeadId on this contact)");
  const r3 = await ingestDialerCall(db, {
    callSid: "CA_2",
    phone: "(212) 987-6543", // formatted differently — must still normalise-match
    disposition: "left_voicemail",
    notes: "",
  });
  check("ingest ok", r3.ok === true);
  check("matched by phone", r3.ok && r3.leadMatched === true, r3);
  const rows2 = await db.select().from(interactions).where(eq(interactions.dialerCallSid, "CA_2"));
  check("linked to the same lead via phone", rows2[0]?.leadId === lead.id);
  check("kind voicemail", rows2[0]?.kind === "voicemail");

  console.log("Scenario E — call matched by email fallback for a post-conversion contact");
  const [contact] = await db
    .insert(contacts)
    .values({ firstName: "Milo", lastName: "Kade", email: "milo@vector.io", lemlistLeadId: "lem_lead_conn" })
    .returning();
  const r4 = await ingestDialerCall(db, {
    callSid: "CA_3",
    email: "milo@vector.io",
    disposition: "connected",
    sentiment: "no_interest",
  });
  check("ingest ok", r4.ok === true);
  check("kind not_interested", r4.ok && r4.kind === "not_interested", r4);
  const rows3 = await db.select().from(interactions).where(eq(interactions.dialerCallSid, "CA_3"));
  check("linked to contact by email", rows3[0]?.contactId === contact.id);

  console.log("Scenario F — unmatched call is still recorded, not dropped");
  const r5 = await ingestDialerCall(db, {
    callSid: "CA_4",
    phone: "+19995550000",
    firstName: "Stranger",
    disposition: "no_answer",
  });
  check("ingest ok", r5.ok === true);
  check("leadMatched false", r5.ok && r5.leadMatched === false, r5);
  const rows4 = await db.select().from(interactions).where(eq(interactions.dialerCallSid, "CA_4"));
  check("row stored with null leadId/contactId", rows4.length === 1 && rows4[0].leadId === null && rows4[0].contactId === null);

  console.log("Scenario G — AMD-drop batch entries with no CallSid never collide on the unique constraint");
  const r6 = await ingestDialerCall(db, { disposition: "no_answer", notes: "Dropped by AMD" });
  const r7 = await ingestDialerCall(db, { disposition: "no_answer", notes: "Dropped by AMD" });
  check("both inserted (nulls never conflict)", r6.ok && r6.status === "inserted" && r7.ok && r7.status === "inserted");

  console.log("Scenario H — queue sync creates a Lead for a brand-new phone-only CSV contact (no email)");
  const s1 = await syncDialerQueueContacts(db, [
    { firstName: "Priya", lastName: "Shah", phone: "+1 (212) 999-0001", company: "Vantage", title: "COO", website: "vantage.io" },
  ]);
  check("one created", s1.created === 1 && s1.matched === 0 && s1.skipped === 0, s1);
  const [priya] = await db.select().from(leads).where(eq(leads.verifiedPhone, "+12129990001"));
  check(
    "lead created with verifiedPhone + custom fields",
    Boolean(priya) &&
      Boolean(priya.customFields) &&
      (priya.customFields as { organisation?: string; website?: string }).organisation === "Vantage" &&
      (priya.customFields as { organisation?: string; website?: string }).website === "vantage.io"
  );

  console.log("Scenario I — re-queueing the same contact (e.g. a re-import) matches, doesn't duplicate");
  const s2 = await syncDialerQueueContacts(db, [{ firstName: "Priya", lastName: "Shah", phone: "+1 (212) 999-0001" }]);
  check("matched, not created again", s2.matched === 1 && s2.created === 0, s2);
  const priyaRows = await db.select().from(leads).where(eq(leads.verifiedPhone, "+12129990001"));
  check("still exactly one lead", priyaRows.length === 1, priyaRows);

  console.log("Scenario J — a queued contact matching an existing lead by email backfills a missing verifiedPhone");
  const [robin] = await db.insert(leads).values({ firstName: "Robin", email: "robin@fenwick.io", statusId: status.id }).returning();
  const s3 = await syncDialerQueueContacts(db, [{ firstName: "Robin", phone: "+1 212 777 8888", email: "robin@fenwick.io" }]);
  check("matched the existing lead by email, not created", s3.matched === 1 && s3.created === 0, s3);
  const [robinAfter] = await db.select().from(leads).where(eq(leads.id, robin.id));
  check("verifiedPhone backfilled on the existing lead", robinAfter.verifiedPhone === "+12127778888");

  console.log("Scenario J2 — a queued contact matching an existing lead by lemlist id backfills a missing website");
  const [morgan] = await db
    .insert(leads)
    .values({ firstName: "Morgan", email: "morgan@fenwick.io", statusId: status.id, lemlistLeadId: "lem_lead_morgan", customFields: { organisation: "Fenwick" } })
    .returning();
  const s3b = await syncDialerQueueContacts(db, [
    { firstName: "Morgan", lemlistLeadId: "lem_lead_morgan", company: "Fenwick Legal", website: "fenwick.io" },
  ]);
  check("matched the existing lead by lemlist id, not created", s3b.matched === 1 && s3b.created === 0, s3b);
  const [morganAfter] = await db.select().from(leads).where(eq(leads.id, morgan.id));
  const morganCf = morganAfter.customFields as { organisation?: string; website?: string };
  check("website backfilled on the matched lead", morganCf.website === "fenwick.io", morganCf);
  check("pre-existing organisation was not clobbered by the dialer's payload", morganCf.organisation === "Fenwick", morganCf);

  console.log("Scenario K — duplicate contacts within the same batch (two campaign pages overlapping) only create one lead");
  const s4 = await syncDialerQueueContacts(db, [
    { firstName: "Nora", phone: "+12122223333" },
    { firstName: "Nora", phone: "+12122223333" },
  ]);
  check("one created, one deduped within the batch", s4.created === 1 && s4.matched === 1, s4);

  console.log("Scenario L — a contact with no first name is skipped, not created");
  const s5 = await syncDialerQueueContacts(db, [{ phone: "+12124445555" }]);
  check("skipped", s5.skipped === 1 && s5.created === 0, s5);

  console.log("Scenario M — a call against a lead already past Open does not move it backwards or sideways");
  const [demoBookedStatus] = await db.insert(leadStatuses).values({ label: "Demo Booked", position: 2 }).returning();
  const [advancedLead] = await db
    .insert(leads)
    .values({ firstName: "Talia", email: "talia@advanced.io", verifiedPhone: "+12126667777", statusId: demoBookedStatus.id })
    .returning();
  const s6 = await ingestDialerCall(db, {
    callSid: "CA_ADVANCED",
    phone: "+12126667777",
    disposition: "connected",
    sentiment: "callback",
  });
  check("ingest ok", s6.ok === true);
  const [advancedAfter] = await db.select().from(leads).where(eq(leads.id, advancedLead.id)).limit(1);
  check("lead already past Open (Demo Booked) is left on its own status", advancedAfter.statusId === demoBookedStatus.id, advancedAfter);

  if (failures) {
    console.log(`\n${failures} CHECK(S) FAILED ✗`);
    process.exit(1);
  }
  console.log("\nALL CHECKS PASSED ✓");
}

main();

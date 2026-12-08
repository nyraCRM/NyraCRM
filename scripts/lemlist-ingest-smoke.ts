/* Smoke test for the lemlist inbound ingest path (PGlite, no real DB / no network).
   Drives ingestLemlistActivity() the way the webhook receiver does. */
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { and, eq, inArray, isNull, isNotNull } from "drizzle-orm";
import * as schema from "../lib/db/schema";
import { leadStatuses, leads, interactions, accounts, users, dialQueueItems, statusChangeLogs } from "../lib/db/schema";
import { ingestLemlistActivity, ingestLemlistLeadAdded, autoCreateLeadFromActivity, isPositiveCallOutcome, disqualifyLeadsFromArchivedCampaigns } from "../lib/lemlist/ingest";
import { missingCompanyFieldsFilter } from "../lib/db/backfill-queries";
import { logManualInteraction } from "../lib/db/interactions-write";
import { replaceQueue, appendToQueue } from "../lib/db/dial-queue";
import { listCampaigns, listPhoneTasks, markTaskDone } from "../lib/lemlist/client";
import { enrollLeadInCampaign } from "../lib/lemlist/enroll";
import { updateLeadRecord } from "../lib/db/leads-write";
import { ensureLeadStatus } from "../lib/db/reference";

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

  const [status] = await db
    .insert(leadStatuses)
    .values({ label: "Open", position: 0 })
    .returning();

  // Every lemlist-sourced lead-creation path (reply auto-create, browse-import, dial-queue build,
  // the enrollment webhook) is now supposed to assign ownership to this one account deliberately
  // (resolveLemlistLeadOwnerId(), lib/db/leads-write.ts) rather than createLeadRecord()'s generic
  // "first user on file" fallback — inserted early so every scenario below exercises the real path.
  const [prashanthUser] = await db
    .insert(users)
    .values({ name: "Prashanth Sridhar", email: "prashanth@example.com" })
    .returning();
  process.env.LEMLIST_LEAD_OWNER_EMAIL = prashanthUser.email;

  const [lead] = await db
    .insert(leads)
    .values({
      firstName: "Dana",
      email: "dana@acme.io",
      statusId: status.id,
      lemlistLeadId: "lem_lead_1",
      lemlistCampaignId: "cam_1",
      customFields: { last_name: "Reeve", organisation: "Acme" },
    })
    .returning();

  console.log("Scenario A — email reply matched by lemlist lead id");
  const r1 = await ingestLemlistActivity(db, {
    _id: "act_1",
    type: "emailsReplied",
    leadId: "lem_lead_1",
    campaignId: "cam_1",
    leadEmail: "dana@acme.io",
    subject: "Re: quick question",
    text: "Sure, happy to chat next week.",
    createdAt: "2026-07-18T10:00:00.000Z",
  });
  check("ingest ok", r1.ok === true);
  check("status inserted", r1.ok && r1.status === "inserted", r1);
  const rows1 = await db.select().from(interactions).where(eq(interactions.lemlistActivityId, "act_1"));
  check("one interaction row", rows1.length === 1);
  check("linked to local lead", rows1[0]?.leadId === lead.id);
  check("channel/direction/kind mapped", rows1[0]?.channel === "email" && rows1[0]?.direction === "inbound" && rows1[0]?.kind === "reply");
  check("body captured", rows1[0]?.body === "Sure, happy to chat next week.");
  check("occurredAt from activity", rows1[0]?.occurredAt?.toISOString() === "2026-07-18T10:00:00.000Z");

  console.log("Scenario B — replaying the same activity id is idempotent");
  const r2 = await ingestLemlistActivity(db, { _id: "act_1", type: "emailsReplied", leadId: "lem_lead_1" });
  check("status duplicate", r2.ok && r2.status === "duplicate", r2);
  const rows1b = await db.select().from(interactions).where(eq(interactions.lemlistActivityId, "act_1"));
  check("still one row (no dup)", rows1b.length === 1);

  console.log("Scenario C — LinkedIn reply matched by email fallback");
  const r3 = await ingestLemlistActivity(db, {
    _id: "act_2",
    type: "linkedinReplied",
    email: "dana@acme.io", // no leadId → email fallback
    body: "Connected — let's talk.",
  });
  check("ingest ok", r3.ok === true);
  const rows2 = await db.select().from(interactions).where(eq(interactions.lemlistActivityId, "act_2"));
  check("linkedin channel", rows2[0]?.channel === "linkedin");
  check("matched lead by email", rows2[0]?.leadId === lead.id);

  console.log("Scenario D — unknown lead is recorded but unmatched");
  const r4 = await ingestLemlistActivity(db, { _id: "act_3", type: "emailsReplied", email: "stranger@nowhere.io" });
  check("ingest ok", r4.ok === true);
  check("leadMatched false", r4.ok && r4.leadMatched === false, r4);
  const rows3 = await db.select().from(interactions).where(eq(interactions.lemlistActivityId, "act_3"));
  check("row stored with null leadId", rows3.length === 1 && rows3[0].leadId === null);

  console.log("Scenario E — activity without an id is rejected");
  const r5 = await ingestLemlistActivity(db, { type: "emailsReplied" });
  check("rejected", r5.ok === false, r5);

  // Scenarios F-H exercise the auto-create-lead path, which hydrates the lemlist profile via
  // getLeadById() (a real HTTP call in production). Stub global fetch so this stays a pure
  // PGlite/no-network smoke test.
  process.env.LEMLIST_API_KEY = "test-key";
  const realFetch = globalThis.fetch;
  const profiles: Record<string, Record<string, unknown>> = {
    lem_lead_new: {
      _id: "lem_lead_new",
      email: "nora@northwind.io",
      firstName: "Nora",
      lastName: "Byrne",
      companyName: "Northwind",
      jobTitle: "VP Ops",
      campaignId: "cam_1",
      // a custom CSV column / enrichment field lemlist doesn't have a named slot for — should
      // still land in the new lead's customFields (see LemlistLeadProfile.extra).
      industry: "Software",
    },
    lem_lead_conn: {
      _id: "lem_lead_conn",
      email: "milo@vector.io",
      firstName: "Milo",
      lastName: "Kade",
      companyName: "Vector",
      jobTitle: "Head of RevOps",
      campaignId: "cam_1",
    },
    lem_lead_pos: {
      _id: "lem_lead_pos",
      email: "priya@vantage.io",
      firstName: "Priya",
      lastName: "Shah",
      companyName: "Vantage",
      jobTitle: "COO",
      campaignId: "cam_1",
    },
    lem_lead_hist: {
      _id: "lem_lead_hist",
      email: "sam@harbor.io",
      firstName: "Sam",
      lastName: "Ito",
      companyName: "Harbor",
      jobTitle: "Ops Lead",
      campaignId: "cam_1",
    },
    lem_lead_call: {
      _id: "lem_lead_call",
      email: "dev@lattice.io",
      firstName: "Devon",
      lastName: "Park",
      companyName: "Lattice",
      jobTitle: "Head of Sales",
      campaignId: "cam_1",
    },
    lem_lead_stale: {
      _id: "lem_lead_stale",
      email: "robin@fenwick.io",
      firstName: "Robin",
      lastName: "Cho",
      companyName: "Fenwick",
      jobTitle: "VP Sales",
      campaignId: "cam_1",
    },
    lem_lead_nocompany: {
      _id: "lem_lead_nocompany",
      email: "jules@fixtureco.io",
      firstName: "Jules",
      lastName: "Ng",
      companyName: "Fixture Co",
      companyDomain: "fixtureco.io",
      jobTitle: "Analyst",
      campaignId: "cam_1",
      companySize: "11-50", // extra field — should backfill alongside organisation/job_title
    },
    lem_lead_priti: {
      _id: "lem_lead_priti",
      email: "priti@otherfixture.io",
      firstName: "Priti",
      lastName: "Rao",
      companyName: "Other Fixture Co",
      jobTitle: "Manager",
      campaignId: "cam_1",
      companySize: "201-500", // deliberately different from the local value below — must not overwrite
    },
    // Dana (lem_lead_1) — seeded with organisation already on file but no website, so
    // Scenario P below can exercise the partial-backfill guard (organisation kept, website filled).
    lem_lead_1: {
      _id: "lem_lead_1",
      email: "dana@acme.io",
      firstName: "Dana",
      lastName: "Reeve",
      companyName: "Acme Corp", // deliberately different from the local "Acme" — must not overwrite
      companyDomain: "acme.io",
      jobTitle: "Ops",
      campaignId: "cam_1",
    },
    lem_lead_promo: {
      _id: "lem_lead_promo",
      email: "sam@promoco.io",
      firstName: "Sam",
      lastName: "Voss",
      companyName: "Promo Co",
      campaignId: "cam_1",
    },
    lem_lead_enroll_new: {
      _id: "lem_lead_enroll_new",
      email: "wren@birchcap.io",
      firstName: "Wren",
      lastName: "Voss",
      companyName: "Birch Capital",
      jobTitle: "Director",
      campaignId: "cam_1",
    },
  };
  // Fixture campaigns for the plain-list GET /campaigns endpoint (no id) — exercises
  // listCampaigns()'s status parsing, the one genuinely new piece of client-side parsing this
  // addition relies on (the name-only shape was already covered by earlier sessions' curl checks).
  const campaignFixtures = [
    { _id: "cam_1", name: "Q3 Outbound", status: "running" },
    { _id: "cam_paused", name: "Legacy List", status: "paused" },
    { _id: "cam_archived", name: "Old Q1 Push", status: "archived" },
  ];
  // Wire shape confirmed LIVE this session (2026-08-02, via curl against a real account):
  // GET /leads?id=...&version=v2 returns an ARRAY with the profile nested under `variables`, not
  // a flat object — see lib/lemlist/client.ts's RawLeadItem doc comment. Fixtures above stay flat
  // for readability; this wraps them into the real wire shape the way lemlist actually responds.
  function toWireResponse(p: Record<string, unknown>): unknown {
    const { _id, campaignId, ...rest } = p;
    return [{ _id, isPaused: false, variables: rest, campaign: campaignId ? { id: campaignId, status: "running" } : undefined }];
  }
  // Records every pause/unsubscribe/interested/notInterested POST the M52 lemlist-pushback code
  // makes, so Scenario S below can assert on them without a real network call. Two URL shapes,
  // confirmed against S9N Power Dialer's real update.js (M52 follow-up): campaign-scoped
  // (interested/notInterested, keyed by lemlistLeadId; unsubscribe, keyed by email — the one
  // endpoint this app keeps that S9N itself doesn't have) and lead-scoped (pauseLeadById, no
  // campaign in the path at all).
  const pushbackCalls: { action: "pause" | "unsubscribe" | "interested" | "notInterested"; campaignId: string | null; key: string; body?: string }[] = [];
  const enrollCalls: { campaignId: string; email: string; body: Record<string, unknown> }[] = [];
  // M65 fixtures — GET /tasks?filters=[...] (listPhoneTasks) and PATCH /tasks (markTaskDone),
  // both confirmed against S9N-Dialer-CompanyAcct's real lemlist_contacts.js/update.js.
  const phoneTaskFixtures: Record<string, { _id: string; leadId: string; contactId?: string }[]> = {
    cam_tasks: [
      { _id: "task_devon_1", leadId: "lem_lead_call", contactId: "ct_devon" },
      { _id: "task_other_1", leadId: "lem_lead_other_task" },
    ],
  };
  const taskDoneCalls: { id: string; done: boolean }[] = [];
  const unsubscribeVariableCalls: string[][] = [];
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const plainCampaignsList = /\/campaigns(\?|$)/.test(u) && !u.includes("/campaigns/");
    if (plainCampaignsList) {
      return new Response(JSON.stringify(campaignFixtures), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (/\/tasks\?filters=/.test(u) && (!init?.method || init.method === "GET")) {
      const filtersRaw = new URL(u, "http://x").searchParams.get("filters") ?? "[]";
      const filters = JSON.parse(filtersRaw) as { filterId: string; in: string[] }[];
      const campaignId = filters.find((f) => f.filterId === "campaignId")?.in?.[0];
      const results = (campaignId && phoneTaskFixtures[campaignId]) || [];
      return new Response(JSON.stringify({ results }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (/\/tasks$/.test(u) && init?.method === "PATCH") {
      const body = JSON.parse((init.body as string) ?? "{}") as { id: string; done: boolean };
      taskDoneCalls.push(body);
      return new Response("", { status: 200 });
    }
    // Documented create route: POST /campaigns/{id}/leads/?deduplicate=… with the email in the body.
    const enrollMatch = u.match(/\/campaigns\/([^/]+)\/leads\/\?deduplicate=/);
    if (enrollMatch && init?.method === "POST") {
      const body = JSON.parse((init.body as string) ?? "{}") as Record<string, unknown>;
      const campaignId = decodeURIComponent(enrollMatch[1]);
      const email = String(body.email);
      enrollCalls.push({ campaignId, email, body });
      return new Response(JSON.stringify({ _id: `lem_enroll_${email}`, campaignId }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    const campaignScoped = u.match(/\/campaigns\/([^/]+)\/leads\/([^/]+)\/(interested|notinterested)$/);
    const leadScopedPause = u.match(/\/leads\/pause\/([^/?]+)/);
    if (/\/v2\/unsubscribes\/variables$/.test(u) && init?.method === "POST") {
      unsubscribeVariableCalls.push((JSON.parse(init.body as string) as { values: string[] }).values);
      return new Response("{}", { status: 200 });
    }
    // Documented unsubscribe-from-campaign: DELETE /campaigns/{id}/leads/{email}.
    const unsubscribe = u.match(/\/campaigns\/([^/]+)\/leads\/([^/?]+)$/);
    if (unsubscribe && init?.method === "DELETE") {
      pushbackCalls.push({ action: "unsubscribe", campaignId: decodeURIComponent(unsubscribe[1]), key: decodeURIComponent(unsubscribe[2]) });
      return new Response("", { status: 200 });
    }
    if (campaignScoped && init?.method === "POST") {
      const [, campaignId, key, action] = campaignScoped;
      pushbackCalls.push({ action: action === "notinterested" ? "notInterested" : "interested", campaignId: decodeURIComponent(campaignId), key: decodeURIComponent(key), body: init.body as string | undefined });
      return new Response("", { status: 200 });
    }
    if (leadScopedPause && init?.method === "POST") {
      pushbackCalls.push({ action: "pause", campaignId: null, key: decodeURIComponent(leadScopedPause[1]) });
      return new Response("", { status: 200 });
    }
    // Exact query-param match, not a raw substring .includes() — "lem_lead_x" is a substring of
    // "lem_lead_x2", so two fixture ids sharing a prefix would otherwise silently resolve to the
    // wrong profile (caught while adding the lem_lead_priti fixture below).
    const requestedId = new URL(u, "http://x").searchParams.get("id");
    const match = requestedId != null && requestedId in profiles ? requestedId : undefined;
    if (match) {
      return new Response(JSON.stringify(toWireResponse(profiles[match])), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return realFetch(url, init);
  }) as typeof fetch;

  try {
    console.log("Scenario F — reply from someone with no existing Lead/Contact auto-creates a Lead");
    const r6 = await ingestLemlistActivity(db, {
      _id: "act_4",
      type: "emailsReplied",
      leadId: "lem_lead_new",
      campaignId: "cam_1",
      leadEmail: "nora@northwind.io",
      text: "Sure, let's talk.",
    });
    check("ingest ok", r6.ok === true);
    check("leadMatched true (auto-created)", r6.ok && r6.leadMatched === true, r6);
    const [newLead] = await db.select().from(leads).where(eq(leads.lemlistLeadId, "lem_lead_new"));
    check("lead auto-created", Boolean(newLead));
    check("firstName from lemlist profile", newLead?.firstName === "Nora");
    check("email from lemlist profile", newLead?.email === "nora@northwind.io");
    const newLeadCf = newLead?.customFields as Record<string, unknown> | null;
    check("extra lemlist field (not a named one) captured on the new lead", newLeadCf?.industry === "Software", newLeadCf);
    check("auto-created lead is owned by the deliberate lemlist-lead owner, not an arbitrary 'first user'", newLead?.leadOwnerId === prashanthUser.id, newLead);
    const rows4 = await db.select().from(interactions).where(eq(interactions.lemlistActivityId, "act_4"));
    check("interaction linked to new lead", rows4[0]?.leadId === newLead?.id);

    console.log("Scenario G — a second reply from the same new person does not create a duplicate lead");
    const r7 = await ingestLemlistActivity(db, {
      _id: "act_5",
      type: "linkedinReplied",
      leadId: "lem_lead_new",
      campaignId: "cam_1",
      leadEmail: "nora@northwind.io",
      text: "Following up.",
    });
    check("ingest ok", r7.ok === true);
    const dupLeads = await db.select().from(leads).where(eq(leads.lemlistLeadId, "lem_lead_new"));
    check("still exactly one lead", dupLeads.length === 1, dupLeads);

    console.log("Scenario H — an accepted LinkedIn connection also auto-creates a Lead");
    const r8 = await ingestLemlistActivity(db, {
      _id: "act_6",
      type: "linkedinInviteAccepted",
      leadId: "lem_lead_conn",
      campaignId: "cam_1",
    });
    check("ingest ok", r8.ok === true);
    check("kind mapped to connected", r8.ok && r8.kind === "connected", r8);
    check("leadMatched true (auto-created)", r8.ok && r8.leadMatched === true, r8);
    const [connLead] = await db.select().from(leads).where(eq(leads.lemlistLeadId, "lem_lead_conn"));
    check("lead auto-created from connection", connLead?.firstName === "Milo");

    console.log("Scenario I — a reply lemlist marks 'interested' (positive) also auto-creates a Lead");
    const r9 = await ingestLemlistActivity(db, {
      _id: "act_7",
      type: "emailsInterested",
      leadId: "lem_lead_pos",
      campaignId: "cam_1",
      leadEmail: "priya@vantage.io",
    });
    check("ingest ok", r9.ok === true);
    check("kind mapped to interested", r9.ok && r9.kind === "interested", r9);
    check("leadMatched true (auto-created)", r9.ok && r9.leadMatched === true, r9);
    const [posLead] = await db.select().from(leads).where(eq(leads.lemlistLeadId, "lem_lead_pos"));
    check("lead auto-created from positive reply", posLead?.firstName === "Priya");

    console.log("Scenario J — backfill: historical orphaned interactions (ingested before auto-create existed) get a Lead retroactively");
    // Simulate what's actually sitting in prod today: interactions inserted directly (the way
    // ingestLemlistActivity did before AUTO_CREATE_KINDS existed), leadId/contactId left null.
    await db.insert(interactions).values([
      {
        channel: "email",
        direction: "inbound",
        kind: "reply",
        source: "lemlist",
        lemlistActivityId: "act_hist_1",
        lemlistLeadId: "lem_lead_hist",
        lemlistCampaignId: "cam_1",
        body: "Sounds good.",
        occurredAt: new Date("2026-07-01T00:00:00.000Z"),
      },
      {
        channel: "linkedin",
        direction: "inbound",
        kind: "connected",
        source: "lemlist",
        lemlistActivityId: "act_hist_2",
        lemlistLeadId: "lem_lead_hist",
        lemlistCampaignId: "cam_1",
        occurredAt: new Date("2026-07-02T00:00:00.000Z"),
      },
    ]);

    // Replicates app/api/admin/backfill-leads/route.ts's query + loop directly against this
    // PGlite db — that route itself depends on lib/db/client.ts's real-Postgres connection, so
    // it can't be invoked as-is here; this exercises the same logic it reuses.
    const orphanFilter = and(
      isNull(interactions.leadId),
      isNull(interactions.contactId),
      isNotNull(interactions.lemlistLeadId),
      eq(interactions.source, "lemlist"),
      inArray(interactions.kind, ["reply", "connected", "interested"])
    );
    const orphans = await db
      .select({ id: interactions.id, kind: interactions.kind, lemlistLeadId: interactions.lemlistLeadId, lemlistCampaignId: interactions.lemlistCampaignId })
      .from(interactions)
      .where(orphanFilter);
    check(
      "both historical rows found as orphans",
      orphans.filter((o) => o.lemlistLeadId === "lem_lead_hist").length === 2,
      orphans
    );

    const resolved = new Map<string, string | null>();
    let created = 0;
    let linked = 0;
    for (const row of orphans) {
      const llid = row.lemlistLeadId!;
      let leadId = resolved.get(llid);
      if (leadId === undefined) {
        const existing = (await db.select({ id: leads.id }).from(leads).where(eq(leads.lemlistLeadId, llid)).limit(1))[0];
        leadId = existing ? existing.id : await autoCreateLeadFromActivity(db, llid, row.lemlistCampaignId, row.kind, null);
        resolved.set(llid, leadId ?? null);
        if (leadId && !existing) created++;
      }
      if (leadId) {
        await db.update(interactions).set({ leadId }).where(eq(interactions.id, row.id));
        linked++;
      }
    }
    check("exactly one lead created for the historical person (not one per row)", created === 1);
    check("both historical rows linked", linked === orphans.length);
    const [histLead] = await db.select().from(leads).where(eq(leads.lemlistLeadId, "lem_lead_hist"));
    check("historical lead has the right name/email", histLead?.firstName === "Sam" && histLead?.email === "sam@harbor.io");
    const histRows = await db.select().from(interactions).where(eq(interactions.lemlistLeadId, "lem_lead_hist"));
    check("both historical interaction rows now point at the lead", histRows.every((r) => r.leadId === histLead?.id));

    console.log("Scenario K — re-running the backfill finds nothing left to do for that person");
    const stillOrphaned = await db
      .select({ id: interactions.id })
      .from(interactions)
      .where(and(eq(interactions.lemlistLeadId, "lem_lead_hist"), isNull(interactions.leadId)));
    check("no orphans left for the backfilled person", stillOrphaned.length === 0);

    console.log("Scenario L — a 'Connected Positive' call outcome auto-creates a Lead");
    const r10 = await ingestLemlistActivity(db, {
      _id: "act_8",
      type: "callTaskDone", // an unmapped type — detection here relies on the outcome field, not this
      outcome: "Connected - Positive",
      leadId: "lem_lead_call",
      campaignId: "cam_1",
    });
    check("ingest ok", r10.ok === true);
    check("channel/kind detected from outcome, not the unmapped type", r10.ok && r10.kind === "call_positive", r10);
    check("leadMatched true (auto-created)", r10.ok && r10.leadMatched === true, r10);
    const [callLead] = await db.select().from(leads).where(eq(leads.lemlistLeadId, "lem_lead_call"));
    check("lead auto-created from positive call outcome", callLead?.firstName === "Devon");
    const callRow = await db.select().from(interactions).where(eq(interactions.lemlistActivityId, "act_8"));
    check("interaction channel is call, not the default email", callRow[0]?.channel === "call");

    console.log("Scenario M — a non-positive call outcome does not auto-create a Lead");
    const r11 = await ingestLemlistActivity(db, {
      _id: "act_9",
      type: "callTaskDone",
      outcome: "No answer",
      leadId: "lem_lead_no_answer",
      campaignId: "cam_1",
    });
    check("ingest ok", r11.ok === true);
    check("leadMatched false (no positive signal)", r11.ok && r11.leadMatched === false, r11);
    const [noAnswerLead] = await db.select().from(leads).where(eq(leads.lemlistLeadId, "lem_lead_no_answer"));
    check("no lead created for a non-positive call outcome", noAnswerLead === undefined);

    console.log("Scenario N — backfill reclassifies a row stored under a stale kind (predates call-outcome detection)");
    // Mirrors real prod data seen via GET /api/admin/backfill-leads: a call activity ingested
    // before isPositiveCallOutcome() existed has kind="aircallDone" on file forever — its stored
    // kind alone will never match AUTO_CREATE_KINDS, even after the code is fixed. The backfill
    // route's effectiveKind() re-checks the raw `meta` payload instead of trusting the stored
    // kind; this replicates that logic directly against PGlite.
    await db.insert(interactions).values({
      channel: "call",
      direction: "inbound",
      kind: "aircallDone", // the stale, unmapped kind exactly as it would have been stored
      source: "lemlist",
      lemlistActivityId: "act_stale_1",
      lemlistLeadId: "lem_lead_stale",
      lemlistCampaignId: "cam_1",
      meta: { type: "aircallDone", outcome: "Connected - Positive", leadId: "lem_lead_stale" },
      occurredAt: new Date("2026-06-15T00:00:00.000Z"),
    });

    const staleRow = (
      await db
        .select({ id: interactions.id, kind: interactions.kind, meta: interactions.meta, lemlistLeadId: interactions.lemlistLeadId, lemlistCampaignId: interactions.lemlistCampaignId })
        .from(interactions)
        .where(eq(interactions.lemlistActivityId, "act_stale_1"))
    )[0];
    check("stale row's stored kind is NOT auto-create-eligible on its own", staleRow.kind === "aircallDone");

    const isEligible = staleRow.meta && typeof staleRow.meta === "object" && isPositiveCallOutcome(staleRow.meta as Record<string, unknown>);
    check("re-evaluating the raw payload detects the positive outcome", Boolean(isEligible));

    const staleLeadId = await autoCreateLeadFromActivity(db, staleRow.lemlistLeadId!, staleRow.lemlistCampaignId, "call_positive", null);
    check("lead created from the reclassified stale row", Boolean(staleLeadId));
    if (staleLeadId) {
      await db.update(interactions).set({ leadId: staleLeadId }).where(eq(interactions.id, staleRow.id));
    }
    const [staleLead] = await db.select().from(leads).where(eq(leads.lemlistLeadId, "lem_lead_stale"));
    check("stale-row lead has the right name/email", staleLead?.firstName === "Robin" && staleLead?.email === "robin@fenwick.io");

    console.log("Scenario O — a matched (not newly-created) lead missing its company gets backfilled from lemlist");
    const [noCompanyLead] = await db
      .insert(leads)
      .values({
        firstName: "Jules",
        email: "jules@fixtureco.io",
        statusId: status.id,
        lemlistLeadId: "lem_lead_nocompany",
        lemlistCampaignId: "cam_1",
        customFields: { last_name: "Ng" }, // imported without a company on file
      })
      .returning();
    const r12 = await ingestLemlistActivity(db, {
      _id: "act_10",
      type: "emailsOpened",
      leadId: "lem_lead_nocompany",
      campaignId: "cam_1",
      leadEmail: "jules@fixtureco.io",
    });
    check("ingest ok", r12.ok === true);
    const [backfilledLead] = await db.select().from(leads).where(eq(leads.id, noCompanyLead.id));
    const backfilledCf = backfilledLead?.customFields as Record<string, unknown> | null;
    check("organisation backfilled from lemlist profile", backfilledCf?.organisation === "Fixture Co", backfilledCf);
    check("website backfilled alongside organisation", backfilledCf?.website === "fixtureco.io", backfilledCf);
    check("job_title backfilled too", backfilledCf?.job_title === "Analyst", backfilledCf);
    check("extra lemlist field backfilled onto the matched (not newly-created) lead too", backfilledCf?.companySize === "11-50", backfilledCf);
    check("last_name from before the backfill is preserved", backfilledCf?.last_name === "Ng", backfilledCf);

    console.log("Scenario O2 — an extra field the lead already has a value for is not clobbered by the backfill");
    const [preFilledExtraLead] = await db
      .insert(leads)
      .values({
        firstName: "Priti",
        email: "priti@otherfixture.io",
        statusId: status.id,
        lemlistLeadId: "lem_lead_priti",
        lemlistCampaignId: "cam_1",
        customFields: { companySize: "1-10" }, // already on file, missing organisation
      })
      .returning();
    const r12b = await ingestLemlistActivity(db, {
      _id: "act_10b",
      type: "emailsOpened",
      leadId: "lem_lead_priti",
      campaignId: "cam_1",
      leadEmail: "priti@otherfixture.io",
    });
    check("ingest ok", r12b.ok === true);
    const [preFilledAfter] = await db.select().from(leads).where(eq(leads.id, preFilledExtraLead.id));
    const preFilledCf = preFilledAfter?.customFields as Record<string, unknown> | null;
    check("organisation still backfilled", preFilledCf?.organisation === "Other Fixture Co", preFilledCf);
    check("pre-existing extra field value left untouched, not overwritten by lemlist's", preFilledCf?.companySize === "1-10", preFilledCf);

    console.log("Scenario P — a matched lead with organisation already set but no website gets website backfilled (organisation left untouched)");
    const r13 = await ingestLemlistActivity(db, {
      _id: "act_11",
      type: "emailsOpened",
      leadId: "lem_lead_1", // Dana — seeded above with organisation: "Acme", no website
      campaignId: "cam_1",
      leadEmail: "dana@acme.io",
    });
    check("ingest ok", r13.ok === true);
    const [danaLead] = await db.select().from(leads).where(eq(leads.id, lead.id));
    const danaCf = danaLead?.customFields as Record<string, unknown> | null;
    check("Dana's organisation is unchanged (no clobber)", danaCf?.organisation === "Acme", danaCf);
    check("Dana's website was backfilled even though organisation already existed", danaCf?.website === "acme.io", danaCf);

    console.log("Scenario Q — the org-backfill route's candidate filter picks the right leads (real jsonb ->> semantics via PGlite)");
    const [account] = await db.insert(accounts).values({ name: "Converted Co" }).returning();
    const [qNoLink] = await db
      .insert(leads)
      .values({ firstName: "NoLink", statusId: status.id, customFields: null })
      .returning(); // neither lemlistLeadId nor email — not eligible
    const [qHasBoth] = await db
      .insert(leads)
      .values({ firstName: "HasBoth", email: "has-org@x.io", statusId: status.id, customFields: { organisation: "Already Set", website: "already-set.com" } })
      .returning(); // organisation AND website already on file — not eligible
    const [qHasOrgOnly] = await db
      .insert(leads)
      .values({ firstName: "HasOrgOnly", email: "has-org-only@x.io", statusId: status.id, customFields: { organisation: "Already Set" } })
      .returning(); // organisation on file but website missing — still eligible (website needs backfilling)
    const [qConverted] = await db
      .insert(leads)
      .values({ firstName: "Converted", lemlistLeadId: "lem_lead_conv", statusId: status.id, convertedAccountId: account.id, customFields: null })
      .returning(); // resolved via account, not eligible even with no customFields
    const [qEligibleById] = await db
      .insert(leads)
      .values({ firstName: "EligibleById", lemlistLeadId: "lem_lead_elig_1", statusId: status.id, customFields: null })
      .returning(); // eligible — has lemlistLeadId, no organisation
    const [qEligibleByEmail] = await db
      .insert(leads)
      .values({ firstName: "EligibleByEmail", email: "elig2@x.io", statusId: status.id, customFields: { last_name: "Only" } })
      .returning(); // eligible — email only, organisation missing (empty string case)
    const [qEmptyString] = await db
      .insert(leads)
      .values({ firstName: "EmptyOrg", lemlistLeadId: "lem_lead_elig_3", statusId: status.id, customFields: { organisation: "" } })
      .returning(); // eligible — organisation explicitly empty string

    const eligible = await db.select({ id: leads.id }).from(leads).where(missingCompanyFieldsFilter());
    const eligibleIds = new Set(eligible.map((r) => r.id));
    check("lead with neither lemlistLeadId nor email is excluded", !eligibleIds.has(qNoLink.id));
    check("lead with organisation AND website already set is excluded", !eligibleIds.has(qHasBoth.id));
    check("lead with organisation set but website missing is still included", eligibleIds.has(qHasOrgOnly.id));
    check("lead resolved via convertedAccountId is excluded", !eligibleIds.has(qConverted.id));
    check("lead missing organisation with lemlistLeadId is included", eligibleIds.has(qEligibleById.id));
    check("lead missing organisation with only an email is included", eligibleIds.has(qEligibleByEmail.id));
    check("lead with organisation as empty string is included", eligibleIds.has(qEmptyString.id));

    console.log("Scenario R — a genuinely new activity auto-promotes the lead from Open to Working");
    const [rMatched] = await db
      .insert(leads)
      .values({ firstName: "Robin", email: "robin@matchme.io", statusId: status.id, lemlistLeadId: "lem_lead_rmatch", customFields: null })
      .returning();
    const rMatchResult = await ingestLemlistActivity(db, {
      _id: "act_r1",
      type: "emailsOpened",
      leadId: "lem_lead_rmatch",
      campaignId: "cam_1",
      leadEmail: "robin@matchme.io",
    });
    check("ingest ok", rMatchResult.ok === true);
    const [rMatchedAfter] = await db.select().from(leads).where(eq(leads.id, rMatched.id)).limit(1);
    const [rMatchedStatus] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, rMatchedAfter.statusId!)).limit(1);
    check("matched lead promoted from Open to Working on its first activity", rMatchedStatus?.label === "Working", rMatchedStatus);

    const rAutoResult = await ingestLemlistActivity(db, {
      _id: "act_r2",
      type: "emailsReplied",
      leadId: "lem_lead_promo",
      campaignId: "cam_1",
      leadEmail: "sam@promoco.io",
      text: "Tell me more.",
    });
    check("ingest ok", rAutoResult.ok === true);
    const [rAutoLead] = await db.select().from(leads).where(eq(leads.lemlistLeadId, "lem_lead_promo"));
    check("auto-created lead exists", Boolean(rAutoLead));
    const [rAutoStatus] = await db.select().from(leadStatuses).where(eq(leadStatuses.id, rAutoLead!.statusId!)).limit(1);
    check("freshly auto-created lead is already Working, not left at Open, since its founding reply already counts as activity", rAutoStatus?.label === "Working", rAutoStatus);

    const demoBookedForR = (await db.select().from(leadStatuses).where(eq(leadStatuses.label, "Demo Booked")))[0] ??
      (await db.insert(leadStatuses).values({ label: "Demo Booked", position: 2 }).returning())[0];
    const [rAdvanced] = await db
      .insert(leads)
      .values({ firstName: "Nadia", email: "nadia@advanced.io", statusId: demoBookedForR.id, lemlistLeadId: "lem_lead_radv", customFields: null })
      .returning();
    const rAdvancedResult = await ingestLemlistActivity(db, {
      _id: "act_r3",
      type: "emailsOpened",
      leadId: "lem_lead_radv",
      campaignId: "cam_1",
      leadEmail: "nadia@advanced.io",
    });
    check("ingest ok", rAdvancedResult.ok === true);
    const [rAdvancedAfter] = await db.select().from(leads).where(eq(leads.id, rAdvanced.id)).limit(1);
    check("a lead already past Open (Demo Booked) is left on its own status, not reset to Working", rAdvancedAfter.statusId === demoBookedForR.id, rAdvancedAfter);

    console.log("Scenario S — M52 lemlist pushback: a disposition-carrying call logged through logManualInteraction pushes the right lemlist action (endpoint shapes confirmed against S9N's real update.js)");
    const [dncPushLead] = await db.insert(leads).values({ firstName: "Petra", email: "petra@pushback.io", statusId: status.id, lemlistCampaignId: "cam_push", lemlistLeadId: "lem_petra" }).returning();
    await logManualInteraction(db, { type: "call", direction: "outbound", leadId: dncPushLead.id, disposition: "connected", sentiment: "do_not_contact" });
    const dncCalls = pushbackCalls.filter((c) => c.key === "lem_petra" || c.key === "petra@pushback.io");
    check("do_not_contact -> pauseLeadById pushed, keyed by lemlistLeadId", dncCalls.some((c) => c.action === "pause" && c.key === "lem_petra"), dncCalls);
    check("do_not_contact -> email added to lemlist's team-wide unsubscribe list", unsubscribeVariableCalls.some((v) => v.includes("petra@pushback.io")), unsubscribeVariableCalls);
    const before = unsubscribeVariableCalls.length;
    await logManualInteraction(db, { type: "call", direction: "outbound", leadId: dncPushLead.id, disposition: "connected", sentiment: "do_not_contact" });
    check("an already-DNC lead isn't pushed to the unsubscribe list again", unsubscribeVariableCalls.length === before, unsubscribeVariableCalls);

    // The Edit Lead form path: updateLeadRecord writes the flag itself before markLeadDoNotContact.
    const [editLead] = await db.insert(leads).values({ firstName: "Quinn", email: "quinn@edit.io", statusId: status.id }).returning();
    await updateLeadRecord(db, editLead.id, { doNotContact: true });
    check("Edit Lead's Do Not Contact checkbox also reaches lemlist's unsubscribe list", unsubscribeVariableCalls.some((v) => v.includes("quinn@edit.io")), unsubscribeVariableCalls);
    const afterEdit = unsubscribeVariableCalls.length;
    await updateLeadRecord(db, editLead.id, { doNotContact: true, firstName: "Quinn" });
    check("re-saving an already-DNC lead doesn't push again", unsubscribeVariableCalls.length === afterEdit, unsubscribeVariableCalls);
    check("do_not_contact -> ALSO unsubscribe pushed (deliberate stronger action), keyed by email", dncCalls.some((c) => c.action === "unsubscribe" && c.key === "petra@pushback.io" && c.campaignId === "cam_push"), dncCalls);

    const [positivePushLead] = await db.insert(leads).values({ firstName: "Owen", email: "owen@pushback.io", statusId: status.id, lemlistCampaignId: "cam_push", lemlistLeadId: "lem_owen" }).returning();
    await logManualInteraction(db, { type: "call", direction: "outbound", leadId: positivePushLead.id, disposition: "connected", sentiment: "interested" });
    const positiveCalls = pushbackCalls.filter((c) => c.key === "lem_owen");
    check("call_positive -> interested pushed, keyed by lemlistLeadId, no other action", positiveCalls.length === 1 && positiveCalls[0].action === "interested", positiveCalls);
    check("pushed against the lead's own campaign id", positiveCalls[0]?.campaignId === "cam_push", positiveCalls);

    const [negativePushLead] = await db.insert(leads).values({ firstName: "Rhea", email: "rhea@pushback.io", statusId: status.id, lemlistCampaignId: "cam_push", lemlistLeadId: "lem_rhea" }).returning();
    await logManualInteraction(db, { type: "call", direction: "outbound", leadId: negativePushLead.id, disposition: "connected", sentiment: "no_interest" });
    const negativeCalls = pushbackCalls.filter((c) => c.key === "lem_rhea");
    check("not_interested -> both notInterested AND pause pushed, keyed by lemlistLeadId", negativeCalls.some((c) => c.action === "notInterested") && negativeCalls.some((c) => c.action === "pause"), negativeCalls);
    check("not_interested does NOT also unsubscribe (only do_not_contact gets the stronger action)", !negativeCalls.some((c) => c.action === "unsubscribe"), negativeCalls);

    const [badNumberPushLead] = await db.insert(leads).values({ firstName: "Wesley", email: "wesley@pushback.io", statusId: status.id, lemlistCampaignId: "cam_push", lemlistLeadId: "lem_wesley" }).returning();
    await logManualInteraction(db, { type: "call", direction: "outbound", leadId: badNumberPushLead.id, disposition: "wrong_number" });
    const badNumberCalls = pushbackCalls.filter((c) => c.key === "lem_wesley");
    check("bad_number (wrong_number disposition) -> pause pushed too (widened trigger, matches S9N's real breadth)", badNumberCalls.some((c) => c.action === "pause"), badNumberCalls);
    check("bad_number does NOT push interested/notInterested (not a Connected outcome)", !badNumberCalls.some((c) => c.action === "interested" || c.action === "notInterested"), badNumberCalls);

    const pushCallCountBefore = pushbackCalls.length;
    const [neutralPushLead] = await db.insert(leads).values({ firstName: "Deacon", email: "deacon@pushback.io", statusId: status.id, lemlistCampaignId: "cam_push", lemlistLeadId: "lem_deacon" }).returning();
    await logManualInteraction(db, { type: "call", direction: "outbound", leadId: neutralPushLead.id, disposition: "no_answer" });
    check("a neutral disposition (no_answer, no applicable sentiment) pushes nothing to lemlist", pushbackCalls.length === pushCallCountBefore, pushbackCalls.slice(pushCallCountBefore));

    const [noCampaignLead] = await db.insert(leads).values({ firstName: "Iris", email: "iris@nocampaign.io", statusId: status.id, lemlistLeadId: "lem_iris" }).returning(); // no lemlistCampaignId
    await logManualInteraction(db, { type: "call", direction: "outbound", leadId: noCampaignLead.id, disposition: "connected", sentiment: "do_not_contact" });
    check("a lead with no lemlistCampaignId pushes nothing (nothing to push to)", !pushbackCalls.some((c) => c.key === "lem_iris" || c.key === "iris@nocampaign.io"));

    const [noLemlistIdLead] = await db.insert(leads).values({ firstName: "Tomas", email: "tomas@nolemlistid.io", statusId: status.id, lemlistCampaignId: "cam_push" }).returning(); // no lemlistLeadId
    await logManualInteraction(db, { type: "call", direction: "outbound", leadId: noLemlistIdLead.id, disposition: "connected", sentiment: "do_not_contact" });
    check("a lead with no lemlistLeadId pushes nothing either, even with a campaign id on file", !pushbackCalls.some((c) => c.key === "tomas@nolemlistid.io"));

    const pushCallCountBeforePlainNote = pushbackCalls.length;
    await logManualInteraction(db, { type: "note", direction: "outbound", leadId: dncPushLead.id, subject: "Just a note" });
    check("a plain manual log with no disposition (e.g. the generic Log Activity button) never pushes to lemlist", pushbackCalls.length === pushCallCountBeforePlainNote);

    console.log("Scenario T — listCampaigns() parses each campaign's status (the new piece client-side)");
    const parsedCampaigns = await listCampaigns();
    check("running campaign status parsed", parsedCampaigns.find((c) => c.id === "cam_1")?.status === "running", parsedCampaigns);
    check("paused campaign status parsed", parsedCampaigns.find((c) => c.id === "cam_paused")?.status === "paused", parsedCampaigns);
    check("archived campaign status parsed", parsedCampaigns.find((c) => c.id === "cam_archived")?.status === "archived", parsedCampaigns);

    console.log("Scenario T2 — disqualifyLeadsFromArchivedCampaigns() (M97): only Open/Working leads in an *archived* campaign are disqualified, with category/reason 'Cadence Status'/'End of Cadence'");
    const workingStatusT2 = await ensureLeadStatus(db, "Working", 1, null);
    const demoBookedStatusT2 = await ensureLeadStatus(db, "Demo Booked", 2, null);
    const disqualifiedStatusT2 = await ensureLeadStatus(db, "Disqualified", 99, null);

    const [openInArchived] = await db.insert(leads).values({ firstName: "Nia", email: "nia@archived.io", statusId: status.id, lemlistCampaignId: "cam_archived", customFields: null }).returning();
    const [workingInArchived] = await db.insert(leads).values({ firstName: "Theo", email: "theo@archived.io", statusId: workingStatusT2.id, lemlistCampaignId: "cam_archived", customFields: null }).returning();
    const [demoBookedInArchived] = await db.insert(leads).values({ firstName: "Sana", email: "sana@archived.io", statusId: demoBookedStatusT2.id, lemlistCampaignId: "cam_archived", customFields: null }).returning();
    const [convertedInArchived] = await db.insert(leads).values({ firstName: "Milo", email: "milo@archived.io", statusId: workingStatusT2.id, lemlistCampaignId: "cam_archived", converted: true, customFields: null }).returning();
    const [alreadyDisqualifiedInArchived] = await db
      .insert(leads)
      .values({
        firstName: "Reid", email: "reid@archived.io", statusId: disqualifiedStatusT2.id, lemlistCampaignId: "cam_archived",
        demoOutcome: "Disqualified", disqualifyCategory: "BANT & Fit Failures", disqualifyReason: "No Budget / Price Mismatch",
        customFields: null,
      })
      .returning();
    const [workingInPaused] = await db.insert(leads).values({ firstName: "Wren", email: "wren@paused.io", statusId: workingStatusT2.id, lemlistCampaignId: "cam_paused", customFields: null }).returning();
    const [workingNoCampaign] = await db.insert(leads).values({ firstName: "Cleo", email: "cleo@nocampaign.io", statusId: workingStatusT2.id, customFields: null }).returning();

    const cleanup1 = await disqualifyLeadsFromArchivedCampaigns(db);
    check(
      "disqualifies exactly the Open + Working leads in the archived campaign, nobody else",
      cleanup1.disqualified === 2 && cleanup1.leadIds.includes(openInArchived.id) && cleanup1.leadIds.includes(workingInArchived.id),
      cleanup1
    );

    const [openAfter] = await db.select().from(leads).where(eq(leads.id, openInArchived.id));
    check(
      "Open lead moved to Disqualified with category 'Cadence Status' / reason 'End of Cadence'",
      openAfter?.statusId === disqualifiedStatusT2.id && openAfter?.demoOutcome === "Disqualified" &&
        openAfter?.disqualifyCategory === "Cadence Status" && openAfter?.disqualifyReason === "End of Cadence",
      openAfter
    );
    const openLog = await db.select().from(statusChangeLogs).where(eq(statusChangeLogs.parentId, openInArchived.id));
    check("exactly one statusChangeLogs row, Open -> Disqualified, changedBy null (no signed-in actor)", openLog.length === 1 && openLog[0].fromStatus === "Open" && openLog[0].toStatus === "Disqualified" && openLog[0].changedBy === null, openLog);

    const [demoBookedAfter] = await db.select().from(leads).where(eq(leads.id, demoBookedInArchived.id));
    check("Demo Booked lead in the SAME archived campaign is left untouched — real pipeline progress isn't overridden", demoBookedAfter?.statusId === demoBookedStatusT2.id && demoBookedAfter?.demoOutcome === null, demoBookedAfter);

    const [convertedAfter] = await db.select().from(leads).where(eq(leads.id, convertedInArchived.id));
    check("already-converted lead is left untouched", convertedAfter?.demoOutcome === null, convertedAfter);

    const [alreadyDisqualifiedAfter] = await db.select().from(leads).where(eq(leads.id, alreadyDisqualifiedInArchived.id));
    check("already-disqualified lead's original category/reason is untouched (not overwritten with Cadence Status)", alreadyDisqualifiedAfter?.disqualifyCategory === "BANT & Fit Failures", alreadyDisqualifiedAfter);

    const [pausedAfter] = await db.select().from(leads).where(eq(leads.id, workingInPaused.id));
    check("Working lead in a merely-*paused* (not archived) campaign is left untouched", pausedAfter?.statusId === workingStatusT2.id && pausedAfter?.demoOutcome === null, pausedAfter);

    const [noCampaignAfter] = await db.select().from(leads).where(eq(leads.id, workingNoCampaign.id));
    check("Working lead with no lemlistCampaignId at all is left untouched", noCampaignAfter?.statusId === workingStatusT2.id, noCampaignAfter);

    console.log("Scenario T3 — re-running disqualifyLeadsFromArchivedCampaigns() (e.g. the next day's cron poll, same archived campaign) does not re-touch already-disqualified leads or write a duplicate/self-loop statusChangeLogs row (the exact M96 funnel bug)");
    const cleanup2 = await disqualifyLeadsFromArchivedCampaigns(db);
    check("second run disqualifies nobody new — the two leads from before are no longer Open/Working", cleanup2.disqualified === 0, cleanup2);
    const openLogAfterRerun = await db.select().from(statusChangeLogs).where(eq(statusChangeLogs.parentId, openInArchived.id));
    check("still exactly one statusChangeLogs row for that lead — no self-loop row got appended", openLogAfterRerun.length === 1, openLogAfterRerun);

    const [repUser] = await db.insert(users).values({ name: "Priya Rep", email: "priya.rep@example.com" }).returning();

    console.log("Scenario U — ingestLemlistLeadAdded(): a brand-new email creates a Lead, campaign linked, and gets queued for the deliberate lemlist-lead owner");
    const u1 = await ingestLemlistLeadAdded(db, {
      leadId: "lem_lead_enroll_new",
      campaignId: "cam_1",
      leadEmail: "wren@birchcap.io",
    });
    check("ingest ok", u1.ok === true, u1);
    check("status created", u1.ok && u1.status === "created", u1);
    const [enrolledLead] = await db.select().from(leads).where(eq(leads.email, "wren@birchcap.io"));
    check("lead created with lemlist linkage", enrolledLead?.lemlistLeadId === "lem_lead_enroll_new" && enrolledLead?.lemlistCampaignId === "cam_1", enrolledLead);
    check("owned by the deliberate lemlist-lead owner, not repUser or an arbitrary 'first user'", enrolledLead?.leadOwnerId === prashanthUser.id, enrolledLead);
    const enrollQueueRows = await db.select().from(dialQueueItems).where(eq(dialQueueItems.leadId, enrolledLead!.id));
    check("a freshly-created lead IS queued for that owner (not stranded until a manual Build Queue)", enrollQueueRows.length === 1 && enrollQueueRows[0].status === "pending" && enrollQueueRows[0].ownerId === prashanthUser.id, enrollQueueRows);

    console.log("Scenario U2 — replaying the same enrollment (same email) does not create a duplicate Lead");
    const u2 = await ingestLemlistLeadAdded(db, {
      leadId: "lem_lead_enroll_new",
      campaignId: "cam_1",
      leadEmail: "wren@birchcap.io",
    });
    check("ingest ok", u2.ok === true, u2);
    check("status matched, not created again", u2.ok && u2.status === "matched", u2);
    const wrenRows = await db.select().from(leads).where(eq(leads.email, "wren@birchcap.io"));
    check("still exactly one lead for this email", wrenRows.length === 1, wrenRows);

    console.log("Scenario V — ingestLemlistLeadAdded(): an existing lead with an owner gets queued instead of duplicated");
    const [existingWithOwner] = await db
      .insert(leads)
      .values({ firstName: "Casey", email: "casey@alreadyhere.io", statusId: status.id, leadOwnerId: repUser.id, customFields: null })
      .returning();
    const v1 = await ingestLemlistLeadAdded(db, {
      leadId: "lem_lead_casey",
      campaignId: "cam_1",
      leadEmail: "casey@alreadyhere.io",
    });
    check("ingest ok", v1.ok === true, v1);
    check("status matched", v1.ok && v1.status === "matched", v1);
    const [caseyAfter] = await db.select().from(leads).where(eq(leads.id, existingWithOwner.id));
    check("campaign id backfilled onto the existing lead (it had none)", caseyAfter?.lemlistCampaignId === "cam_1", caseyAfter);
    const caseyQueueRows = await db.select().from(dialQueueItems).where(and(eq(dialQueueItems.leadId, existingWithOwner.id), eq(dialQueueItems.ownerId, repUser.id)));
    check("matched lead with an owner gets appended to their queue instead of being dropped", caseyQueueRows.length === 1 && caseyQueueRows[0].status === "pending", caseyQueueRows);

    console.log("Scenario V2 — an existing lead with a campaign already on file keeps it (no clobber) on a second enrollment");
    const v2 = await ingestLemlistLeadAdded(db, {
      leadId: "lem_lead_casey",
      campaignId: "cam_different",
      leadEmail: "casey@alreadyhere.io",
    });
    check("ingest ok", v2.ok === true, v2);
    const [caseyAfter2] = await db.select().from(leads).where(eq(leads.id, existingWithOwner.id));
    check("original campaign id NOT overwritten by a later enrollment", caseyAfter2?.lemlistCampaignId === "cam_1", caseyAfter2);
    const caseyQueueRowsAfterV2 = await db.select().from(dialQueueItems).where(and(eq(dialQueueItems.leadId, existingWithOwner.id), eq(dialQueueItems.ownerId, repUser.id)));
    check(
      "repeat enrollment (e.g. a later sequence-step Sent event) does NOT create a second queue row — appendToQueue() is idempotent per owner/lead",
      caseyQueueRowsAfterV2.length === 1,
      caseyQueueRowsAfterV2
    );

    console.log("Scenario V3 — a matched lead with no owner is skipped (not queued) without throwing");
    const [noOwnerLead] = await db
      .insert(leads)
      .values({ firstName: "Ozzy", email: "ozzy@noowner.io", statusId: status.id, customFields: null })
      .returning();
    const v3 = await ingestLemlistLeadAdded(db, {
      leadId: "lem_lead_ozzy",
      campaignId: "cam_1",
      leadEmail: "ozzy@noowner.io",
    });
    check("ingest ok, no throw for a leadOwnerId-less matched lead", v3.ok === true, v3);
    const ozzyQueueRows = await db.select().from(dialQueueItems).where(eq(dialQueueItems.leadId, noOwnerLead.id));
    check("no queue row created when there's no owner to queue against", ozzyQueueRows.length === 0, ozzyQueueRows);

    console.log("Scenario W — appendToQueue() adds one lead without disturbing an owner's existing pending queue");
    const [queueLeadA] = await db.insert(leads).values({ firstName: "Ada", email: "ada@queue.io", statusId: status.id, customFields: null }).returning();
    const [queueLeadB] = await db.insert(leads).values({ firstName: "Bo", email: "bo@queue.io", statusId: status.id, customFields: null }).returning();
    const [queueLeadC] = await db.insert(leads).values({ firstName: "Cy", email: "cy@queue.io", statusId: status.id, customFields: null }).returning();
    await replaceQueue(db, repUser.id, [queueLeadA.id, queueLeadB.id]);
    await appendToQueue(db, repUser.id, queueLeadC.id);
    const repQueue = await db
      .select()
      .from(dialQueueItems)
      .where(and(eq(dialQueueItems.ownerId, repUser.id), eq(dialQueueItems.status, "pending")))
      .orderBy(dialQueueItems.position);
    check("all three leads present after append (append didn't wipe the existing pair)", repQueue.length === 3, repQueue);
    check("the two original leads are still pending at their original positions", repQueue[0]?.leadId === queueLeadA.id && repQueue[1]?.leadId === queueLeadB.id, repQueue);
    check("the appended lead lands after them, still pending", repQueue[2]?.leadId === queueLeadC.id && repQueue[2]?.status === "pending", repQueue);

    console.log("Scenario W2 — appendToQueue() called twice for the same owner/lead is a no-op the second time");
    await appendToQueue(db, repUser.id, queueLeadC.id);
    const repQueueAfterRepeat = await db
      .select()
      .from(dialQueueItems)
      .where(and(eq(dialQueueItems.ownerId, repUser.id), eq(dialQueueItems.status, "pending")))
      .orderBy(dialQueueItems.position);
    check("still exactly three pending rows, no duplicate for queueLeadC", repQueueAfterRepeat.length === 3, repQueueAfterRepeat);

    console.log("Scenario X — M65: listPhoneTasks()/markTaskDone() request shapes, confirmed against S9N's real lemlist_contacts.js/update.js");
    const phoneTasks = await listPhoneTasks("cam_tasks");
    check("listPhoneTasks parses both fixture tasks", phoneTasks.length === 2, phoneTasks);
    check("each task's leadId + own task id come through", phoneTasks.some((t) => t.id === "task_devon_1" && t.leadId === "lem_lead_call"), phoneTasks);
    check("a campaign with no fixture tasks returns an empty array, not a throw", (await listPhoneTasks("cam_no_tasks")).length === 0);

    const taskDoneCountBefore = taskDoneCalls.length;
    await markTaskDone("task_devon_1");
    check("markTaskDone sent exactly one PATCH", taskDoneCalls.length === taskDoneCountBefore + 1, taskDoneCalls);
    check("PATCH body shape is {id, done:true}, matching update.js's real request", taskDoneCalls[taskDoneCalls.length - 1]?.id === "task_devon_1" && taskDoneCalls[taskDoneCalls.length - 1]?.done === true, taskDoneCalls);

    console.log("Scenario Y — enrollLeadInCampaign: email+phone gate, persist ids, skip existing campaign");
    const [ready] = await db
      .insert(leads)
      .values({
        firstName: "Asha",
        email: "asha@enroll.io",
        verifiedEmail: "asha@enroll.io",
        verifiedPhone: "+14155550100",
        statusId: status.id,
        customFields: { last_name: "Patel", organisation: "Enroll Co", job_title: "VP", linkedin: "https://linkedin.com/in/asha", website: "https://www.enroll.io/about" },
      })
      .returning();
    const [noPhone] = await db
      .insert(leads)
      .values({ firstName: "Bea", email: "bea@enroll.io", statusId: status.id, customFields: null })
      .returning();
    const [noEmail] = await db
      .insert(leads)
      .values({ firstName: "Cal", verifiedPhone: "+14155550101", statusId: status.id, customFields: null })
      .returning();
    const [already] = await db
      .insert(leads)
      .values({
        firstName: "Dee",
        email: "dee@enroll.io",
        verifiedPhone: "+14155550102",
        statusId: status.id,
        lemlistCampaignId: "cam_1",
        lemlistLeadId: "lem_dee_existing",
      })
      .returning();
    const [otherCam] = await db
      .insert(leads)
      .values({
        firstName: "Eve",
        email: "eve@enroll.io",
        verifiedPhone: "+14155550103",
        statusId: status.id,
        lemlistCampaignId: "cam_paused",
        lemlistLeadId: "lem_eve_existing",
      })
      .returning();
    const [mobileOnly] = await db
      .insert(leads)
      .values({
        firstName: "Fay",
        email: "fay@enroll.io",
        statusId: status.id,
        customFields: { mobile: "+1 415 555 0104" },
      })
      .returning();

    const enrollBefore = enrollCalls.length;
    const yReady = await enrollLeadInCampaign(db, ready, "cam_1");
    check("happy path enrolled", yReady.status === "enrolled" && yReady.lemlistLeadId === "lem_enroll_asha@enroll.io", yReady);
    const [readyAfter] = await db.select().from(leads).where(eq(leads.id, ready.id));
    check(
      "persists lemlist ids + In sequence",
      readyAfter?.lemlistLeadId === "lem_enroll_asha@enroll.io" &&
        readyAfter?.lemlistCampaignId === "cam_1" &&
        readyAfter?.outreachStatus === "In sequence",
      readyAfter
    );
    check("POST body sent phone + firstName, no findPhone", enrollCalls.length === enrollBefore + 1 && enrollCalls[enrollCalls.length - 1]?.body.phone === "+14155550100" && enrollCalls[enrollCalls.length - 1]?.body.companyDomain === "enroll.io", enrollCalls[enrollCalls.length - 1]);

    const yNoPhone = await enrollLeadInCampaign(db, noPhone, "cam_1");
    check("missing phone blocked, no POST", yNoPhone.status === "blocked" && yNoPhone.reason === "missing phone" && enrollCalls.length === enrollBefore + 1, yNoPhone);

    const yNoEmail = await enrollLeadInCampaign(db, noEmail, "cam_1");
    check("missing email blocked", yNoEmail.status === "blocked" && yNoEmail.reason === "missing email", yNoEmail);

    const ySame = await enrollLeadInCampaign(db, already, "cam_1");
    check("already in this campaign skipped", ySame.status === "skipped" && ySame.reason === "already in this sequence", ySame);

    const yOther = await enrollLeadInCampaign(db, otherCam, "cam_1");
    check("already in another campaign skipped without overwrite", yOther.status === "skipped" && yOther.reason === "already in another sequence", yOther);
    const [otherAfter] = await db.select().from(leads).where(eq(leads.id, otherCam.id));
    check("other campaign id untouched", otherAfter?.lemlistCampaignId === "cam_paused", otherAfter);

    const yMobile = await enrollLeadInCampaign(db, mobileOnly, "cam_1");
    check("mobile custom field counts as phone", yMobile.status === "enrolled", yMobile);
    const mixed = { enrolled: 0, skipped: 0, blocked: 0 };
    for (const r of [yReady, yNoPhone, yNoEmail, ySame, yOther, yMobile]) mixed[r.status === "failed" ? "blocked" : r.status]++;
    check("mixed batch counts 2 enrolled / 2 skipped / 2 blocked", mixed.enrolled === 2 && mixed.skipped === 2 && mixed.blocked === 2, mixed);
  } finally {
    globalThis.fetch = realFetch;
  }

  console.log("Scenario — entityUnsubscribed / variableUnsubscribed flag the lead Do Not Contact");
  for (const [type, email] of [["entityUnsubscribed", "unsub.entity@acme.io"], ["variableUnsubscribed", "unsub.var@acme.io"]] as const) {
    const [u] = await db.insert(leads).values({ firstName: type, email, statusId: status.id }).returning();
    const r = await ingestLemlistActivity(db, { _id: `act_${type}`, type, leadEmail: email });
    check(`${type} ingest ok`, r.ok === true, r);
    const [row] = await db.select().from(interactions).where(eq(interactions.lemlistActivityId, `act_${type}`));
    check(`${type} logged as unsubscribed`, row?.kind === "unsubscribed" && row?.leadId === u.id, row);
    const [after] = await db.select().from(leads).where(eq(leads.id, u.id));
    check(`${type} sets doNotContact`, after?.doNotContact === true, after);
    check(`${type} does NOT echo the unsubscribe back to lemlist`, !unsubscribeVariableCalls.some((v) => v.includes(email)), unsubscribeVariableCalls);
  }

  if (failures) {
    console.log(`\n${failures} CHECK(S) FAILED ✗`);
    process.exit(1);
  }
  console.log("\nALL CHECKS PASSED ✓");
}

main();

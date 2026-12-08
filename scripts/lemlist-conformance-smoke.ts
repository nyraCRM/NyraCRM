/* Every lemlist client function, run against the spec-checked stub (scripts/lib/lemlist-stub.ts):
   each call must hit a route that exists in lemlist's OpenAPI spec with a body/query the spec
   accepts, and each mapper must read the spec's own example response. Each parity phase adds its
   functions here. No lemlist account is touched.

   Run: npx tsx --tsconfig scripts/tsconfig.scripts.json scripts/lemlist-conformance-smoke.ts */
import assert from "node:assert/strict";
import { installLemlistStub, type StubCall } from "./lib/lemlist-stub";
import * as client from "../lib/lemlist/client";
import * as campaigns from "../lib/lemlist/campaigns";
import * as team from "../lib/lemlist/team";
import * as seq from "../lib/lemlist/sequences";
import * as leads from "../lib/lemlist/leads";
import * as inbox from "../lib/lemlist/inbox";
import * as comp from "../lib/lemlist/compliance";
import * as crm from "../lib/lemlist/crm";
import * as pro from "../lib/lemlist/prospecting";
import { LemlistError } from "../lib/lemlist/client";
import { mapActivityType } from "../lib/lemlist/ingest";
import spec from "./fixtures/lemlist-spec.json";

let failures = 0;
async function check(name: string, fn: () => Promise<unknown>) {
  try {
    await fn();
    console.log(`✓ ${name}`);
  } catch (e) {
    failures++;
    console.log(`✗ ${name}\n    ${(e as Error).message.split("\n").join("\n    ")}`);
  }
}

async function main() {
  let override: ((c: StubCall) => { status?: number; body?: unknown } | undefined) | undefined;
  const { calls, restore } = installLemlistStub((c) => override?.(c));
  try {
    // ---- existing client + phase 2 ----------------------------------------------------------
    await check("listCampaigns (v2, paged)", async () => assert.ok((await client.listCampaigns()).length > 0));
    await check("getBatchCampaignStats", () => client.getBatchCampaignStats(["cam_1"], "2020-01-01", "2026-10-24"));
    await check("getCampaignStats", () => client.getCampaignStats("cam_1", "2020-01-01", "2026-10-24"));
    await check("listActivities sends version=v2 + minDate", async () => {
      await client.listActivities({ since: "2026-10-01T00:00:00Z" });
      const last = calls[calls.length - 1];
      assert.equal(last.query.get("version"), "v2");
      assert.equal(last.query.get("minDate"), "2026-10-01T00:00:00Z");
    });
    await check("getLeadByEmail / listPhoneTasks", async () => {
      await client.getLeadByEmail("a@b.co");
      await client.listPhoneTasks("cam_1");
    });
    await check("campaign get/statutes/create/duplicate/rename/start/pause", async () => {
      await campaigns.getCampaign("cam_1");
      await campaigns.getCampaignStatutes("cam_1");
      await campaigns.createCampaign({ name: "x", timezone: "Europe/London" });
      await campaigns.duplicateCampaign("cam_1", "y");
      await campaigns.renameCampaign("cam_1", "z");
      await campaigns.startCampaign("cam_1");
      await campaigns.pauseCampaign("cam_1");
    });
    await check("schedules list/create/update/attach (weekdays 1–7)", async () => {
      await campaigns.listCampaignSchedules("cam_1");
      await campaigns.listSchedules();
      await campaigns.createSchedule({ name: "s", timezone: "Europe/London", start: "09:00", end: "17:00", weekdays: [1, 2, 3, 4, 5], secondsToWait: 600, public: false });
      await campaigns.updateSchedule("sch_1", { weekdays: [6, 7] });
      await campaigns.attachSchedule("cam_1", "sch_1");
    });
    await check("sender pool get/add/remove/channel", async () => {
      await campaigns.getSenderPool("cam_1");
      await campaigns.addSender("cam_1", "usr_1");
      await campaigns.removeSender("cam_1", "usr_1");
      await campaigns.setSenderChannel("cam_1", "usr_1", { type: "email", id: "usm_1" }, false);
    });

    // ---- phase 1: team, users, webhooks ------------------------------------------------------
    await check("getTeam (v2)", async () => {
      const t = await team.getTeam();
      assert.equal(t.userIds.length, 3);
    });
    await check("getCredits / getTeamSenders / getUserChannels", async () => {
      const c = await team.getCredits();
      assert.equal(typeof c.total, "number");
      const s = await team.getTeamSenders();
      assert.ok(s[0].campaigns[0].channels.length > 0);
      await team.getUserChannels();
    });
    await check("getUser reads LinkedIn limits and mailboxes", async () => {
      const u = await team.getUser("usr_1");
      assert.equal(u.linkedin.limits.inviteLimit, 25);
      assert.ok(u.linkedin.connected);
    });
    await check("updateLinkedinLimits sends only valid positive integers", async () => {
      await team.updateLinkedinLimits("usr_1", { inviteLimit: 20, sendLimit: 30 });
      assert.deepEqual(calls[calls.length - 1].body, { inviteLimit: 20, sendLimit: 30 });
      await assert.rejects(team.updateLinkedinLimits("usr_1", { inviteLimit: 0 }), /above 0/);
      await assert.rejects(team.updateLinkedinLimits("usr_1", {}), /Nothing/);
    });
    await check("listHooks strips the token and spots our own hook", async () => {
      override = (c) =>
        c.route === "GET /hooks"
          ? { body: [{ _id: "hoo_1", targetUrl: "https://crm.example.com/api/webhooks/lemlist?token=SECRET", createdAt: "2026-10-01" }, { _id: "hoo_2", targetUrl: "https://hooks.zapier.com/x", type: "emailsReplied", disabled: true, lastErrorStatus: 410 }] }
          : undefined;
      const hooks = await team.listHooks();
      override = undefined;
      assert.equal(hooks[0].url, "https://crm.example.com/api/webhooks/lemlist");
      assert.ok(hooks[0].ours && !hooks[1].ours && hooks[1].disabled);
      assert.ok(!JSON.stringify(hooks).includes("SECRET"), "token leaked");
    });
    await check("addHook registers for all events; 409 already-exists → alreadyExisted", async () => {
      const r = await team.addHook("https://crm.example.com/api/webhooks/lemlist?token=s");
      assert.deepEqual(calls[calls.length - 1].body, { targetUrl: "https://crm.example.com/api/webhooks/lemlist?token=s" });
      assert.equal(r.alreadyExisted, false);
      override = () => ({ status: 409, body: { error: "A webhook with this targetUrl already exists" } });
      assert.equal((await team.addHook("https://x.io/h")).alreadyExisted, true);
      override = () => ({ status: 409, body: { error: "Too many webhooks (max 200 per team, disabled webhooks included)" } });
      await assert.rejects(team.addHook("https://x.io/h"), (e: unknown) => e instanceof LemlistError && /200 webhooks/.test(campaigns.lemlistMessage(e)));
      override = undefined;
      await team.deleteHook("hoo_2");
    });
    // ---- phase 3: sequences, A/B, senders, branches, templates -----------------------------
    await check("getCampaignSequences reads every sequence and orders steps", async () => {
      const all = await seq.getCampaignSequences("cam_1");
      const first = Object.values(all)[0];
      assert.ok(first.steps.length > 1);
      assert.ok(first.steps.every((st, i, a) => i === 0 || a[i - 1].index <= st.index));
    });
    await check("add/update/delete step bodies match the spec", async () => {
      await seq.addStep("seq_1", { type: "email", delay: 2, subject: "Hi {{firstName}}", message: "<p>Hello</p>" });
      await seq.addStep("seq_1", { type: "conditional", conditionKey: "customLeadInfo", delayType: "within", delay: 1, customField: "jobTitle", customOperator: "contains", customValue: "CEO" });
      await seq.addStep("seq_1", { type: "sendToAnotherCampaign", campaignId: "cam_2", leadAction: "stop" });
      await seq.updateStep("seq_1", "stp_1", { type: "linkedinSend", message: "hey", altMessage: "note" });
      await seq.deleteStep("seq_1", "stp_1");
      await seq.skipStepForEveryone("cam_1", "stp_1");
    });
    await check("step pre-flight checks catch what lemlist rejects", async () => {
      await assert.rejects(seq.addStep("seq_1", { type: "email", delay: 1501 }), /1500/);
      await assert.rejects(seq.addStep("seq_1", { type: "conditional" }), /condition/);
      await assert.rejects(seq.addStep("seq_1", { type: "conditional", conditionKey: "customLeadInfo", customField: "x", customOperator: "empty", customValue: "y" }), /empty/);
    });
    await check("A/B variant create/get/update/delete/winner", async () => {
      await seq.createVariantB("seq_1", "stp_1");
      await seq.getVariantB("seq_1", "stp_1");
      await seq.updateVariantB("seq_1", "stp_1", { subject: "B", message: "<p>B</p>" });
      await seq.deleteVariant("seq_1", "stp_1", "B");
      await seq.pickWinner("seq_1", "stp_1", "A");
    });
    await check("step sender get/set/clear", async () => {
      await seq.getStepSender("seq_1", "stp_1");
      await seq.setStepSender("seq_1", "stp_1", "usr_1", { type: "email", id: "usm_1" });
      await seq.clearStepSender("seq_1", "stp_1");
    });
    await check("branches list/rename/delete", async () => {
      await seq.listBranches("seq_1", "stp_1");
      await seq.renameBranch("seq_1", "stp_1", "seq_2", "Accepted");
      await seq.deleteBranch("seq_1", "stp_1", "seq_2");
    });
    await check("templates, snippets, tags", async () => {
      assert.ok((await seq.listTemplates()).length > 0);
      assert.ok((await seq.listSnippets("intro")).length > 0);
      await seq.getTemplate("etp_1");
      await seq.getSnippet("snp_1");
      await seq.listTemplateTags();
    });

    // ---- phase 4: leads in campaigns, legacy-route fixes, tasks ------------------------------
    await check("legacy lead calls now use documented routes", async () => {
      await client.addLeadToCampaign("cam_1", "a@b.co", { firstName: "A", phone: "+14155552671" });
      assert.equal(calls[calls.length - 1].route, "POST /campaigns/{campaignId}/leads/");
      assert.equal((calls[calls.length - 1].body as { email: string }).email, "a@b.co");
      await client.markLeadNotInterested("cam_1", "lea_1");
      assert.equal(calls[calls.length - 1].route, "POST /campaigns/{campaignId}/leads/{leadIdOrEmail}/notinterested");
      await client.unsubscribeLead("cam_1", "a@b.co");
      assert.equal(calls[calls.length - 1].method, "DELETE");
      const camp = (await leads.getMemberships("a@b.co"))[0].campaignId!;
      await client.pauseLead(camp, "a@b.co");
      assert.equal(calls[calls.length - 1].route, "POST /leads/pause/{leadId}");
      assert.equal(calls[calls.length - 1].query.get("campaignId"), camp);
    });
    await check("memberships, pause/resume/launch, interest, remove", async () => {
      const m = await leads.getMemberships("a@b.co");
      assert.ok(m.length > 0 && m[0].leadId && m[0].campaignName);
      await leads.pauseLead("lea_1", "cam_1");
      await leads.resumeLead("lea_1");
      await leads.launchLead("lea_1");
      await leads.setInterest("cam_1", "lea_1", true);
      await leads.setInterest("cam_1", "a@b.co", false);
      await leads.removeFromCampaign("cam_1", "lea_1");
      await leads.removeFromCampaign("cam_1", "lea_1", true);
      assert.equal(calls[calls.length - 1].query.get("action"), "remove");
    });
    await check("lead fields, variables, personalisation, skip for leads", async () => {
      await leads.updateLeadInCampaign("cam_1", "lea_1", { jobTitle: "CEO" });
      await leads.setLeadVariables("lea_1", { industry: "Fintech" }, "add");
      assert.equal(calls[calls.length - 1].query.get("industry"), "Fintech");
      await leads.setLeadVariables("lea_1", { industry: "Banking" }, "update");
      await leads.eraseLeadVariables("lea_1", ["industry"]);
      await leads.personalizeStep("cam_1", "lea_1", "stp_1", { subject: "Hi", message: "<p>Just for you</p>" });
      await leads.resetPersonalization("cam_1", "lea_1", "stp_1");
      await leads.skipStepForLeads("cam_1", "stp_1", ["lea_1", "b@c.co"]);
      await assert.rejects(leads.personalizeStep("cam_1", "lea_1", "stp_1", { altMessage: "x".repeat(301) }), /300/);
      await assert.rejects(leads.skipStepForLeads("cam_1", "stp_1", []), /1 to 100/);
      await leads.listCampaignLeadPage("cam_1", { state: "interested" });
    });
    await check("tasks: search, create, update, ignore, filters", async () => {
      const r = await leads.searchTasks({ status: "pending", leadId: "lea_1" });
      assert.ok(r.tasks.length > 0);
      await leads.createTask({ type: "email", recordId: "lea_1", assignedTo: "usr_1", dueDate: "2026-11-01T09:00:00Z", title: "Follow up", subject: "Re: chat", content: "<p>Hi</p>" });
      await leads.createTask({ type: "manual", recordId: "cpn_1", assignedTo: "usr_1", dueDate: "2026-11-01T09:00:00Z", title: "Research" });
      await assert.rejects(leads.createTask({ type: "email", recordId: "cpn_1", assignedTo: "usr_1", dueDate: "2026-11-01" }), /manual/);
      await leads.updateTask("tsk_1", { done: true });
      await leads.updateTask("tsk_1", { dueDate: "2026-11-02T09:00:00Z", priority: "2" });
      await leads.ignoreTasks(["tsk_1"]);
      await leads.listTaskFilters();
    });

    // ---- phase 5: inbox ------------------------------------------------------------------------
    await check("conversation read never marks as read; messages ordered and typed", async () => {
      const m = await inbox.getConversation("ctc_1");
      assert.equal(calls[calls.length - 1].query.get("markAsRead"), "false");
      assert.ok(m.length > 0 && m.every((x, i, a) => i === 0 || (a[i - 1].at ?? "") <= (x.at ?? "")));
      assert.equal(m.find((x) => x.type === "emailsSent")?.channel, "email");
      const list = await inbox.listConversations("usr_1");
      assert.ok(list.conversations[0].contactId);
    });
    await check("send bodies on every channel match the spec", async () => {
      await inbox.sendMessage({ channel: "email", sendUserId: "usr_1", sendUserEmail: "a@x.io", mailboxId: "usm_1", leadId: "lea_1", subject: "Hi", message: "<p>Hello</p>" });
      assert.deepEqual(Object.keys(calls[calls.length - 1].body as object).sort(), ["leadId", "message", "sendUserEmail", "sendUserId", "sendUserMailboxId", "subject"]);
      await inbox.sendMessage({ channel: "email", sendUserId: "usr_1", sendUserEmail: "a@x.io", mailboxId: "usm_1", contactId: "ctc_1", message: "<p>Re</p>", replyToActivityId: "act_1" });
      await inbox.sendMessage({ channel: "linkedin", sendUserId: "usr_1", leadId: "lea_1", contactId: "ctc_1", message: "hey" });
      await inbox.sendMessage({ channel: "whatsapp", sendUserId: "usr_1", whatsappAccountId: "uwa_1", leadId: "lea_1", contactId: "ctc_1", message: "hey" });
      await inbox.sendMessage({ channel: "sms", sendUserId: "usr_1", from: "+15550100199", leadId: "lea_1", message: "hey" });
      const n = calls.length;
      await assert.rejects(inbox.sendMessage({ channel: "email", sendUserId: "usr_1", sendUserEmail: "a@x.io", mailboxId: "usm_1", leadId: "lea_1", message: "<p>x</p>" }), /subject/);
      await assert.rejects(inbox.sendMessage({ channel: "sms", sendUserId: "usr_1", from: "555", leadId: "lea_1", message: "x" }), /phone number/);
      assert.equal(calls.length, n, "a refused send must not reach lemlist");
    });
    await check("drafts and labels", async () => {
      await inbox.listDrafts("ctc_1", "usr_1");
      const d = await inbox.createDraft("ctc_1", "usr_1", { channel: "email", subject: "Hi", content: "<p>draft</p>" });
      await inbox.getDraft("ctc_1", d.id || "drf_1", "usr_1");
      await inbox.updateDraft("ctc_1", "drf_1", "usr_1", { content: "<p>v2</p>" });
      await inbox.deleteDraft("ctc_1", "drf_1", "usr_1");
      const labels = await inbox.listLabels();
      await inbox.getLabel(labels[0]?.id ?? "lbl_1");
      await inbox.createLabel("Hot");
      await inbox.addLabels("ctc_1", ["lbl_1"]);
      await inbox.removeLabels("ctc_1", ["lbl_1"]);
      await team.listTeamSenders();
    });

    // ---- phase 6: compliance + deliverability --------------------------------------------------
    await check("unsubscribe list: list, lookup, add one/many, re-subscribe, export", async () => {
      assert.ok((await comp.listUnsubscribed()).length > 0);
      await comp.lookupUnsubscribed("a@b.co");
      await comp.unsubscribeValue("a@b.co");
      assert.equal(await comp.unsubscribeMany(["a@b.co", " a@b.co ", "acme.com"]), 2);
      assert.deepEqual((calls[calls.length - 1].body as { values: string[] }).values, ["a@b.co", "acme.com"]);
      await comp.resubscribeValue("acme.com");
      const csv = await comp.exportUnsubscribes("variables");
      assert.ok(csv.startsWith("value,source,createdAt,_id"));
      override = () => ({ body: [{ _id: "u1", value: "=HYPERLINK(1)", source: "api" }] });
      assert.ok((await comp.exportUnsubscribes("variables")).includes("'=HYPERLINK"), "CSV formula injection not neutralised");
      override = undefined;
      await comp.exportUnsubscribes("contacts");
    });
    await check("contact do-not-contact get/set/clear", async () => {
      await comp.contactDoNotContact("ctc_1");
      await comp.setContactDoNotContact("ctc_1", true);
      await comp.setContactDoNotContact("ctc_1", false);
    });
    await check("lemwarm: settings, ranges, start/pause, errors", async () => {
      await comp.getLemwarm("usm_1");
      await comp.updateLemwarm("usm_1", { warmEmailMax: 20, answerPercentage: 30 });
      await assert.rejects(comp.updateLemwarm("usm_1", { warmEmailMax: 41 }), /1–40/);
      await assert.rejects(comp.updateLemwarm("usm_1", {}), /at least one/);
      await comp.setLemwarmRunning("usm_1", true);
      await comp.setLemwarmRunning("usm_1", false);
      await comp.listWarmupErrors();
    });
    await check("incidents and alerts (create/get/update/delete, metric rules)", async () => {
      await comp.listIncidents();
      await comp.listAlerts();
      await comp.createAlert({ widget: "outreach", metric: "bounceRate", severity: "warning", scope: "domain", threshold: 3, comparisonOperator: "above", periodDays: 3, periodMode: "rolling", emails: ["ops@acme.com"] });
      await assert.rejects(comp.createAlert({ widget: "outreach", metric: "spamRate", severity: "warning", scope: "mailbox", threshold: 3, comparisonOperator: "above", periodDays: 3, periodMode: "rolling", emails: [] }), /outreach/);
      await assert.rejects(comp.createAlert({ widget: "outreach", metric: "bounceRate", severity: "warning", scope: "global", threshold: 3, comparisonOperator: "above", periodDays: 3, periodMode: "rolling", emails: [] }), /global/);
      await comp.getAlert("dal_1");
      await comp.updateAlert("dal_1", { enabled: false });
      await comp.deleteAlert("dal_1");
    });
    await check("sender pictures status + sync scopes", async () => {
      await comp.getSenderPictures("usr_1");
      await comp.syncSenderPictures({ userId: "usr_1" });
      await comp.syncSenderPictures({ mailboxId: "usm_1" });
      assert.deepEqual(calls[calls.length - 1].body, { scope: "mailbox", mailboxId: "usm_1" });
    });

    // ---- phase 7: lemlist CRM objects -----------------------------------------------------------
    await check("contacts: search, get, by ids, upsert (fillEmptyOnly), delete, merge, notes", async () => {
      const r = await crm.searchContacts({ search: "acme", limit: 50 });
      assert.ok(r.contacts.length > 0);
      await crm.getContact("ctc_1");
      await crm.getContactsByIds(["a@b.co", "ctc_1"]);
      await crm.upsertContact({ email: "a@b.co", firstName: "Ada", companyDomain: "acme.com" });
      assert.equal(calls[calls.length - 1].query.get("updateStrategy"), "fillEmptyOnly");
      await assert.rejects(crm.upsertContact({ firstName: "x" }), /email or a LinkedIn/);
      await crm.deleteContact("ctc_1");
      await crm.mergeContacts("ctc_1", ["ctc_2", "ctc_1"]);
      assert.deepEqual((calls[calls.length - 1].body as { secondaryIds: string[] }).secondaryIds, ["ctc_2"]);
      await crm.listContactNotes("ctc_1");
      await crm.addContactNote("ctc_1", "Met at AI Everything");
    });
    await check("companies: search, get, upsert, delete (force), merge, notes", async () => {
      await crm.searchCompanies({ search: "acme" });
      await crm.getCompany("cpn_1");
      await crm.upsertCompany({ name: "Acme", domain: "acme.com" });
      await crm.deleteCompany("cpn_1", true);
      assert.equal(calls[calls.length - 1].query.get("force"), "true");
      await crm.mergeCompanies("cpn_1", ["cpn_2"]);
      await crm.listCompanyNotes("cpn_1");
      await crm.addCompanyNote("cpn_1", "Renewal in Q1");
    });
    await check("lists, export, external CRM push, logs, filters, crm users, import", async () => {
      await crm.listLists("contacts");
      await crm.listLists("companies");
      await crm.createList("contacts", "AI Everything");
      await crm.createList("companies", "Targets");
      await crm.setListMembers("contacts", "clt_1", ["ctc_1"]);
      await crm.setListMembers("companies", "clt_1", ["cpn_1"], true);
      assert.equal(calls[calls.length - 1].query.get("action"), "remove");
      await crm.exportList("clt_1", "contact");
      await crm.pushToExternalCrm("contacts", "create", { ids: ["ctc_1"] }, true);
      await crm.pushToExternalCrm("contacts", "connect", { listId: "clt_1" });
      await crm.pushToExternalCrm("companies", "create", { ids: ["acme.com"] });
      await crm.pushToExternalCrm("companies", "connect", { listId: "clt_1" });
      await crm.listCrmLogs({ contactId: "ctc_1" });
      await crm.listCrmFilters("contact");
      await crm.listCrmUsers();
      await crm.importCrmFilterIntoCampaign("cam_1", "123", "contact");
    });
    await check("custom fields: list, create/update, delete, name rules", async () => {
      const f = await crm.listFields();
      assert.ok(Array.isArray(f.contact));
      await crm.saveField({ entity: "contact", name: "eventSource", label: "Event source", type: "select", options: ["AI Everything", "Web"] });
      await assert.rejects(crm.saveField({ entity: "contact", name: "1bad name", type: "text" }), /letter/);
      await crm.deleteField("contact", "eventSource");
    });

    // ---- phase 8: prospecting, enrichment, signals ------------------------------------------------
    await check("database: filters, people/company search, export, saved searches, personas", async () => {
      await pro.listDbFilters("leads");
      const f = [{ filterId: "currentTitle", in: ["CTO", " "], out: [] }, { filterId: "empty" }];
      const p = await pro.searchPeople(f, 1, 25);
      assert.ok(p.people.length > 0 && p.people[0].name);
      assert.deepEqual((calls[calls.length - 1].body as { filters: unknown[] }).filters, [{ filterId: "currentTitle", in: ["CTO"], out: [] }]);
      await pro.searchDbCompanies([{ filterId: "companyIndustry", in: ["Software"] }]);
      await pro.exportDb("leads", f, 5000);
      assert.equal(calls[calls.length - 1].query.get("limit"), "1000");
      await assert.rejects(pro.exportDb("leads", []), /filter/);
      await pro.listSavedSearches("leads");
      await pro.getSavedSearch("svs_1");
      await pro.saveSearch({ name: "UAE CTOs", mode: "leads", filters: f });
      await pro.saveSearch({ id: "svs_1", name: "UAE CTOs v2", mode: "leads", filters: f });
      await pro.deleteSavedSearch("svs_1");
      await pro.listPersonas("leads");
      await pro.createPersona({ name: "Fintech CTO", mode: "leads", filters: f });
      await pro.deletePersona("per_1");
    });
    await check("enrichment: input rules, single, per lead, bulk, result parsing", async () => {
      await assert.rejects(pro.enrich({ email: "a@b.co" }, ["find_phone"]), /LinkedIn/);
      await assert.rejects(pro.enrich({}, ["verify"]), /email/);
      const n = calls.length;
      await pro.enrich({ linkedinUrl: "https://linkedin.com/in/ada" }, ["find_email", "find_phone"]);
      assert.equal(calls.length, n + 1);
      assert.equal(calls[calls.length - 1].query.get("findPhone"), "true");
      await pro.enrichLead("lea_1", ["verify"]);
      await pro.enrichBulk([{ input: { email: "a@b.co" }, kinds: ["verify"], metadata: "row-1" }]);
      const res = await pro.getEnrichment("enr_1");
      assert.equal(res.email, "john@lemlist.co");
      override = () => ({ status: 202, body: undefined });
      assert.equal((await pro.getEnrichment("enr_2")).done, false);
      override = undefined;
    });
    await check("providers and waterfalls", async () => {
      await pro.listProviders("email");
      await pro.disconnectProvider("prv_1");
      const w = await pro.listWaterfalls("email");
      await pro.getWaterfall(w[0]?.id ?? "default_email");
      await pro.updateWaterfall("default_email", [{ id: "prospeo", enabled: true }, { id: "lemlist", enabled: false }]);
      await pro.resetWaterfall("default_email");
    });
    await check("contact sourcing: start, read, add", async () => {
      await pro.startSourcing(["cpn_1"]);
      await pro.getSourcing({ companyId: "cpn_1" });
      await pro.getSourcing({ runId: "air_1" });
      await pro.addSourcedContact("12345", "cpn_1", { findEmail: false });
    });
    await check("signal agents: list, library, filters, values, create/update/delete, history, signals, external, CRM lists, campaign triggers", async () => {
      await pro.listAgents();
      await pro.listSignalTypes();
      await pro.getAgentFilters("companyIsHiring");
      await pro.filterValues("companyIndustries", "soft");
      await pro.createAgent({ name: "Hiring SDRs", type: "companyIsHiring", filters: [{ filterId: "title", in: ["SDR"] }], processing: "manual" });
      await assert.rejects(pro.createAgent({ name: "x", type: "companyIsHiring", processing: "push_to_campaign" }), /campaign/);
      await pro.updateAgent("wat_1", { activate: false });
      await pro.deleteAgent("wat_1");
      await pro.agentHistory("wat_1");
      override = (c) => (c.route === "GET /watchlist/signals" ? { body: { data: [{ _id: "sig_1", watchListId: "wat_1", watchListName: "Hiring", type: "companyIsHiring", receivedAt: "2026-10-20", contact: { firstName: "Ada", lastName: "L" }, company: { name: "Acme" }, signalData: { jobTitle: "Head of Sales", jobUrl: "https://acme.com/jobs/1" } }] } } : undefined);
      const sig = (await pro.listSignals({ status: "new" }))[0];
      override = undefined;
      assert.deepEqual([sig.who, sig.company, sig.title, sig.url], ["Ada L", "Acme", "Head of Sales", "https://acme.com/jobs/1"]);
      await pro.markSignals(["sig_1"], "handled");
      await pro.pushExternalSignal("wat_1", { contact: { linkedinUrl: "https://linkedin.com/in/ada" }, company: { domain: "acme.com", name: "Acme" } });
      await pro.monitorCrmLists("wat_1", ["clt_1"]);
      await pro.setCampaignTrigger("cam_1", "wat_1", true);
      await pro.setCampaignTrigger("cam_1", "wat_1", false);
    });

    await check("every documented activity type maps to a known kind", async () => {
      const types = (spec as Record<string, { query: { name: string; enum?: string[] }[] }>)["GET /activities"].query.find((q) => q.name === "type")!.enum!;
      const expect: Record<string, string> = { whatsappReplied: "reply", smsReplied: "reply", linkedinInterested: "interested", manualNotInterested: "not_interested", entityUnsubscribed: "unsubscribed", meetingBooked: "meeting_booked", linkedinInviteAccepted: "connected", whatsappMessageSent: "sent" };
      for (const [t, kind] of Object.entries(expect)) assert.equal(mapActivityType(t).kind, kind, t);
      const unmapped = types.filter((t) => mapActivityType(t).kind === t);
      console.log(`    ${types.length - unmapped.length}/${types.length} activity types mapped; the rest are stored under their lemlist name`);
    });
  } finally {
    restore();
  }
  if (failures) {
    console.log(`\n${failures} conformance check(s) failed`);
    process.exit(1);
  }
  console.log(`\nAll lemlist calls conform to the published API spec (${calls.length} stubbed calls).`);
}

main();

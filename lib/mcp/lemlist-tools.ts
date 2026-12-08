/* lemlist MCP tools (docs/lemlist-parity.md) — registered from registerGtmTools: the read tools
   for every key, the write tools only after the scope check, so a read-scoped key never sees them.
   Roles mirror lib/lemlist/guard.ts (Member edits, Manager sends/spends/starts, Admin deletes);
   every write leaves an audit row with the lemlist id in meta. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolContext } from "./context";
import { z } from "zod";
import { logAudit } from "@/lib/audit";
import { atLeast } from "@/lib/auth/rbac";
import type { Role } from "@/lib/auth/config";
import { lemlistConfigured, listCampaigns, getCampaignStats, getBatchCampaignStats, CAMPAIGN_STATUSES } from "@/lib/lemlist/client";
import {
  getCampaign,
  getCampaignStatutes,
  listCampaignSchedules,
  getSenderPool,
  createCampaign,
  duplicateCampaign,
  renameCampaign,
  startCampaign,
  pauseCampaign,
  lemlistMessage,
} from "@/lib/lemlist/campaigns";
import { getTeam, getCredits, getTeamSenders, listTeamSenders } from "@/lib/lemlist/team";
import { getConversation, listConversations, sendMessage, type SendInput } from "@/lib/lemlist/inbox";
import { lookupUnsubscribed, unsubscribeMany } from "@/lib/lemlist/compliance";
import { searchContacts, getContact, searchCompanies, getCompany, addContactNote, addCompanyNote, listContactNotes } from "@/lib/lemlist/crm";
import { searchPeople, searchDbCompanies, listDbFilters, enrich, getEnrichment, listAgents, listSignals, markSignals } from "@/lib/lemlist/prospecting";
import { getMemberships, searchTasks, pauseLead, resumeLead, setInterest, createTask, updateTask, TASK_STATUSES } from "@/lib/lemlist/leads";
import { getCampaignSequences, listTemplates, listSnippets, addStep, updateStep, STEP_TYPES, CONDITION_KEYS, type StepInput } from "@/lib/lemlist/sequences";

const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const READ = { readOnlyHint: true } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false } as const;
const ALL_TIME = "2020-01-01T00:00:00.000Z";

/** Lemlist calls surface as tool errors in plain words (plan limits, rate limits, not found). */
async function lemlist<T>(fn: () => Promise<T>): Promise<T> {
  if (!lemlistConfigured()) throw new Error("Lemlist isn't connected on this workspace (LEMLIST_API_KEY is not set).");
  try {
    return await fn();
  } catch (e) {
    throw new Error(lemlistMessage(e));
  }
}

export function registerLemlistReadTools(server: McpServer, ctx: ToolContext) {
  void ctx;

  server.registerTool(
    "get_campaign_sequence",
    {
      title: "Get a campaign's sequence",
      description: "Every step of a Lemlist campaign in order — type, delay in days, subject and message (email bodies are HTML) — plus the steps of each condition branch. Step ids feed update_sequence_step.",
      inputSchema: { campaign_id: z.string().min(1) },
      annotations: READ,
    },
    async ({ campaign_id }) =>
      lemlist(async () => {
        const [campaign, sequences] = await Promise.all([getCampaign(campaign_id), getCampaignSequences(campaign_id)]);
        return json({ main_sequence_id: campaign.sequenceId, sequences });
      })
  );

  server.registerTool(
    "get_lemlist_lead",
    {
      title: "Get a person's Lemlist enrolments",
      description: "Every Lemlist campaign an email is enrolled in: lemlist lead id, campaign, state, paused or not, email status and variables. Lead ids feed the lemlist lead tools.",
      inputSchema: { email: z.string().email() },
      annotations: READ,
    },
    async ({ email }) => lemlist(async () => json({ email, enrolments: await getMemberships(email) }))
  );

  server.registerTool(
    "list_lemlist_tasks",
    {
      title: "List Lemlist tasks",
      description: "Lemlist's task list (calls, LinkedIn, emails, manual tasks), soonest due first. Filter by status, assignee (lemlist user id), lead or campaign.",
      inputSchema: {
        status: z.enum(TASK_STATUSES).default("pending"),
        assigned_to: z.string().optional(),
        lead_id: z.string().optional(),
        campaign_id: z.string().optional(),
        page: z.number().int().min(1).default(1),
      },
      annotations: READ,
    },
    async ({ status, assigned_to, lead_id, campaign_id, page }) =>
      lemlist(async () => json(await searchTasks({ status, assignedTo: assigned_to, leadId: lead_id, campaignId: campaign_id, page, limit: 50 })))
  );

  server.registerTool(
    "list_lemlist_inbox",
    {
      title: "List a sender's Lemlist inbox",
      description: "Conversations in one lemlist sender's inbox, newest activity first, with channels, unread and replied flags. Senders (user ids and their channels) come from this tool's `senders` field when user_id is omitted.",
      inputSchema: { user_id: z.string().optional(), page: z.number().int().min(1).default(1) },
      annotations: READ,
    },
    async ({ user_id, page }) =>
      lemlist(async () => {
        const senders = await listTeamSenders();
        const uid = user_id ?? senders[0]?.userId;
        if (!uid) throw new Error("No lemlist senders on this team.");
        return json({ user_id: uid, senders, ...(await listConversations(uid, page)) });
      })
  );

  server.registerTool(
    "get_lemlist_conversation",
    {
      title: "Read a Lemlist conversation",
      description: "Every message with one lemlist contact (ctc_…) across email, LinkedIn, WhatsApp and SMS, oldest first. Does not mark anything as read. Bodies are lemlist's HTML.",
      inputSchema: { contact_id: z.string().min(1) },
      annotations: READ,
    },
    async ({ contact_id }) => lemlist(async () => json({ contact_id, messages: await getConversation(contact_id) }))
  );

  server.registerTool(
    "check_lemlist_unsubscribe",
    {
      title: "Is this on Lemlist's unsubscribe list?",
      description: "Checks an email, domain, LinkedIn URL or phone number against lemlist's team-wide unsubscribe list, and says why it's there.",
      inputSchema: { value: z.string().min(1) },
      annotations: READ,
    },
    async ({ value }) => lemlist(async () => json({ value, unsubscribed: await lookupUnsubscribed(value) }))
  );

  server.registerTool(
    "search_lemlist_contacts",
    {
      title: "Search Lemlist's contacts or companies",
      description: "Searches lemlist's own CRM (separate from this CRM's leads): people by name/email, or companies by name. Returns ids, campaigns and CRM-sync state.",
      inputSchema: { kind: z.enum(["contacts", "companies"]).default("contacts"), search: z.string().min(2), offset: z.number().int().min(0).default(0) },
      annotations: READ,
    },
    async ({ kind, search, offset }) =>
      lemlist(async () => json(kind === "contacts" ? await searchContacts({ search, offset, limit: 50 }) : await searchCompanies({ search, offset, limit: 50 })))
  );

  server.registerTool(
    "get_lemlist_contact",
    {
      title: "Get a Lemlist contact or company",
      description: "One lemlist contact (ctc_… or email) with its fields, campaigns, unsubscribed flag and notes — or a company (cpn_…).",
      inputSchema: { id_or_email: z.string().min(1) },
      annotations: READ,
    },
    async ({ id_or_email }) =>
      lemlist(async () =>
        id_or_email.startsWith("cpn_")
          ? json({ company: await getCompany(id_or_email) })
          : json({ contact: await getContact(id_or_email), notes: await listContactNotes(id_or_email).catch(() => []) })
      )
  );

  const dbFilter = z.object({ filterId: z.string(), in: z.array(z.string()).optional(), out: z.array(z.string()).optional() });

  server.registerTool(
    "search_people_database",
    {
      title: "Search Lemlist's people or company database",
      description: "Searches lemlist's B2B database (free; no credits). Get valid filterIds and values with mode + list_filters=true first. Returns names, titles, companies and LinkedIn URLs — no emails (enrich_person finds those, for credits).",
      inputSchema: {
        mode: z.enum(["leads", "companies"]).default("leads"),
        filters: z.array(dbFilter).default([]),
        page: z.number().int().min(1).default(1),
        keyword: z.string().optional(),
        list_filters: z.boolean().default(false).describe("Return the available filters instead of searching"),
      },
      annotations: READ,
    },
    async ({ mode, filters, page, keyword, list_filters }) =>
      lemlist(async () => (list_filters ? json(await listDbFilters(mode)) : json(mode === "leads" ? await searchPeople(filters, page, 25, keyword) : await searchDbCompanies(filters, page, 25))))
  );

  server.registerTool(
    "get_enrichment",
    {
      title: "Read a Lemlist enrichment result",
      description: "The email/phone an enrich_person run found, by its id. `done: false` while lemlist is still working.",
      inputSchema: { enrichment_id: z.string().min(1) },
      annotations: READ,
    },
    async ({ enrichment_id }) => lemlist(async () => json(await getEnrichment(enrichment_id)))
  );

  server.registerTool(
    "list_signals",
    {
      title: "List Lemlist signals",
      description: "Buying signals (hiring, funding, job changes, website visits…) found by lemlist Signal Agents, newest first, plus the agents themselves.",
      inputSchema: { agent_id: z.string().optional(), status: z.string().optional() },
      annotations: READ,
    },
    async ({ agent_id, status }) => lemlist(async () => json({ agents: await listAgents(), signals: await listSignals({ agentId: agent_id, status }) }))
  );

  server.registerTool(
    "list_message_templates",
    {
      title: "List Lemlist templates and snippets",
      description: "The workspace's saved message templates (name, subject, body, tags) and snippets, to reuse when writing sequence steps.",
      inputSchema: { search: z.string().optional() },
      annotations: READ,
    },
    async ({ search }) =>
      lemlist(async () => {
        const [templates, snippets] = await Promise.all([listTemplates(search), listSnippets(search)]);
        return json({ templates, snippets });
      })
  );

  server.registerTool(
    "get_lemlist_workspace",
    {
      title: "Get the Lemlist workspace",
      description: "The connected Lemlist team: name, member ids, remaining credits, and which member sends in which campaign on which channels.",
      annotations: READ,
    },
    async () =>
      lemlist(async () => {
        const [team, credits, senders] = await Promise.all([getTeam(), getCredits(), getTeamSenders()]);
        return json({ team, credits, senders });
      })
  );

  server.registerTool(
    "list_campaigns",
    {
      title: "List Lemlist campaigns",
      description: "Every Lemlist campaign with its status and lifetime stats (leads, reached, replied, interested, meetings). Pass a campaign_id to get_campaign for detail.",
      inputSchema: {
        status: z.enum(CAMPAIGN_STATUSES).optional().describe("Only campaigns in this status"),
      },
      annotations: READ,
    },
    async ({ status }) =>
      lemlist(async () => {
        const all = (await listCampaigns()).filter((c) => !status || c.status === status);
        const stats = await getBatchCampaignStats(all.map((c) => c.id), ALL_TIME, new Date().toISOString());
        return json({
          count: all.length,
          campaigns: all.map((c) => {
            const st = stats[c.id];
            return {
              campaign_id: c.id,
              name: c.name,
              status: c.status,
              createdAt: c.createdAt,
              leads: st?.nbLeads ?? 0,
              reached: st?.nbLeadsReached ?? 0,
              replied: st?.nbLeadsAnswered ?? 0,
              interested: st?.nbLeadsInterested ?? 0,
              meetings: st?.meetingBooked ?? 0,
            };
          }),
        });
      })
  );

  server.registerTool(
    "get_campaign",
    {
      title: "Get a Lemlist campaign",
      description: "One campaign in full: status, health issues, lifetime stats by channel and by step, schedules and sender pool.",
      inputSchema: { campaign_id: z.string().min(1) },
      annotations: READ,
    },
    async ({ campaign_id }) =>
      lemlist(async () => {
        const campaign = await getCampaign(campaign_id);
        const [statutes, stats, schedules, senders] = await Promise.all([
          getCampaignStatutes(campaign_id).catch(() => []),
          getCampaignStats(campaign_id, ALL_TIME, new Date().toISOString()).catch(() => null),
          listCampaignSchedules(campaign_id).catch(() => []),
          getSenderPool(campaign_id).catch(() => null),
        ]);
        return json({ campaign, statutes, stats, schedules, senders });
      })
  );
}

export function registerLemlistWriteTools(server: McpServer, { db, actor, actorId }: ToolContext) {
  async function requireRole(min: Role, what: string) {
    const { role } = await actor();
    if (!atLeast(role, min)) throw new Error(`${what} needs the ${min} role; this key's user is ${role}.`);
  }

  /** Campaign writes are audited here (no lib/db function owns them) and follow the app's rule:
   *  start/pause change what real people receive, so they need Manager; the rest need write. */
  async function auditCampaign(action: string, entityId: string, summary: string) {
    // audit_logs.entity_id is a uuid and lemlist ids ("cam_…") aren't, so the id rides in meta.
    await logAudit(db, { actorId: await actorId(), action, entityType: "lemlist_campaign", summary, meta: { lemlistCampaignId: entityId } });
  }
  const requireManager = () => requireRole("Manager", "Starting or pausing a campaign");

  const stepShape = {
    type: z.enum(STEP_TYPES),
    delay: z.number().int().min(0).max(1500).optional().describe("Days after the previous step"),
    subject: z.string().max(400).optional().describe("email / linkedinInMail"),
    message: z.string().optional().describe("Step body; HTML for email. {{firstName}}-style variables work"),
    altMessage: z.string().optional().describe("LinkedIn invite: Premium note; LinkedIn message/voice note: out-of-network note"),
    title: z.string().max(400).optional().describe("manual steps"),
    conditionKey: z.enum(CONDITION_KEYS).optional().describe("conditional steps"),
    delayType: z.enum(["within", "waitUntil"]).optional(),
    customField: z.string().optional(),
    customOperator: z.enum(["equal", "contains", "empty", "notEmpty"]).optional(),
    customValue: z.string().optional(),
  };

  server.registerTool(
    "send_lemlist_message",
    {
      title: "Send a message through Lemlist",
      description:
        "Delivers a real message to a person through lemlist's inbox, as a team sender. Needs a Manager key. Email needs mailbox_id + sender_email (from list_lemlist_inbox's senders) and a subject unless reply_to_activity_id is set; LinkedIn needs lead_id + contact_id; WhatsApp needs account_id + lead_id + contact_id; SMS needs `from` (a team number, E.164) and uses SMS credits.",
      inputSchema: {
        channel: z.enum(["email", "linkedin", "whatsapp", "sms"]),
        sender_user_id: z.string().min(1),
        message: z.string().min(1).describe("HTML for email; plain text otherwise"),
        contact_id: z.string().optional(),
        lead_id: z.string().optional(),
        sender_email: z.string().optional(),
        mailbox_id: z.string().optional(),
        subject: z.string().optional(),
        reply_to_activity_id: z.string().optional(),
        account_id: z.string().optional().describe("WhatsApp account id"),
        from: z.string().optional().describe("SMS: the team number to send from, E.164"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (a) =>
      lemlist(async () => {
        await requireRole("Manager", "Sending a message");
        const input: SendInput =
          a.channel === "email"
            ? { channel: "email", sendUserId: a.sender_user_id, sendUserEmail: a.sender_email ?? "", mailboxId: a.mailbox_id ?? "", contactId: a.contact_id, leadId: a.lead_id, subject: a.subject, message: a.message, replyToActivityId: a.reply_to_activity_id }
            : a.channel === "linkedin"
              ? { channel: "linkedin", sendUserId: a.sender_user_id, contactId: a.contact_id ?? "", leadId: a.lead_id ?? "", message: a.message }
              : a.channel === "whatsapp"
                ? { channel: "whatsapp", sendUserId: a.sender_user_id, whatsappAccountId: a.account_id ?? "", contactId: a.contact_id ?? "", leadId: a.lead_id ?? "", message: a.message }
                : { channel: "sms", sendUserId: a.sender_user_id, from: a.from ?? "", contactId: a.contact_id, leadId: a.lead_id, message: a.message };
        await sendMessage(input);
        await logAudit(db, { actorId: await actorId(), action: "lemlist.message_sent", entityType: "lemlist_contact", summary: `Sent a ${a.channel} message via MCP`, meta: { channel: a.channel, sendUserId: a.sender_user_id, contactId: a.contact_id, leadId: a.lead_id } });
        return json({ sent: true, channel: a.channel });
      })
  );

  server.registerTool(
    "unsubscribe_in_lemlist",
    {
      title: "Add to Lemlist's unsubscribe list",
      description: "Adds emails, domains, LinkedIn URLs or phone numbers to lemlist's team-wide unsubscribe list — no campaign contacts them again. Needs a Manager key. Re-subscribing is admin-only in the app, not available here.",
      inputSchema: { values: z.array(z.string().min(1)).min(1).max(10000) },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ values }) =>
      lemlist(async () => {
        await requireRole("Manager", "Unsubscribing people");
        const count = await unsubscribeMany(values);
        await logAudit(db, { actorId: await actorId(), action: "lemlist.unsubscribed", entityType: "lemlist", summary: `Added ${count} value(s) to lemlist's unsubscribe list via MCP`, meta: { count } });
        return json({ unsubscribed: count });
      })
  );

  server.registerTool(
    "add_lemlist_note",
    {
      title: "Add a note in Lemlist",
      description: "Adds a note to a lemlist contact (ctc_… or email) or company (cpn_…).",
      inputSchema: { id_or_email: z.string().min(1), note: z.string().min(1).max(10000) },
      annotations: WRITE,
    },
    async ({ id_or_email, note }) =>
      lemlist(async () => {
        await (id_or_email.startsWith("cpn_") ? addCompanyNote(id_or_email, note) : addContactNote(id_or_email, note));
        await logAudit(db, { actorId: await actorId(), action: "lemlist.note_added", entityType: "lemlist", summary: `Added a note on ${id_or_email} via MCP`, meta: { id: id_or_email } });
        return json({ added: true });
      })
  );

  server.registerTool(
    "enrich_person",
    {
      title: "Find a person's email or phone with Lemlist",
      description: "Starts a lemlist enrichment — spends lemlist credits whether or not it finds anything. Needs a Manager key. Phone needs a LinkedIn URL; email needs a LinkedIn URL or name + company name + domain. Poll get_enrichment with the returned id.",
      inputSchema: {
        find: z.array(z.enum(["find_email", "find_phone", "verify", "linkedin_enrichment"])).min(1),
        linkedin_url: z.string().optional(),
        email: z.string().optional(),
        first_name: z.string().optional(),
        last_name: z.string().optional(),
        company_name: z.string().optional(),
        company_domain: z.string().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (a) =>
      lemlist(async () => {
        await requireRole("Manager", "Spending lemlist credits on enrichment");
        const { id } = await enrich({ linkedinUrl: a.linkedin_url, email: a.email, firstName: a.first_name, lastName: a.last_name, companyName: a.company_name, companyDomain: a.company_domain }, a.find);
        await logAudit(db, { actorId: await actorId(), action: "lemlist.enrich_started", entityType: "lemlist", summary: `Started a lemlist enrichment via MCP (${a.find.join(", ")})`, meta: { enrichmentId: id } });
        return json({ enrichment_id: id });
      })
  );

  server.registerTool(
    "mark_signals",
    {
      title: "Mark Lemlist signals handled or ignored",
      inputSchema: { signal_ids: z.array(z.string()).min(1), status: z.enum(["handled", "ignored"]) },
      description: "Clears signals from lemlist's to-review list.",
      annotations: WRITE,
    },
    async ({ signal_ids, status }) =>
      lemlist(async () => {
        const updated = await markSignals(signal_ids, status);
        await logAudit(db, { actorId: await actorId(), action: "lemlist.signals_marked", entityType: "lemlist", summary: `Marked ${signal_ids.length} signal(s) ${status} via MCP`, meta: { count: signal_ids.length } });
        return json({ updated });
      })
  );

  server.registerTool(
    "pause_lemlist_lead",
    {
      title: "Pause a Lemlist lead",
      description: "Stops sending to one enrolment (with campaign_id) or every enrolment of the lemlist lead. Resumable with resume_lemlist_lead.",
      inputSchema: { lead_id: z.string().min(1), campaign_id: z.string().optional() },
      annotations: WRITE,
    },
    async ({ lead_id, campaign_id }) =>
      lemlist(async () => {
        await pauseLead(lead_id, campaign_id);
        await logAudit(db, { actorId: await actorId(), action: "lemlist.lead_paused", entityType: "lemlist_lead", summary: `Paused lemlist lead ${lead_id} via MCP`, meta: { leadId: lead_id, campaignId: campaign_id } });
        return json({ lead_id, paused: true });
      })
  );

  server.registerTool(
    "resume_lemlist_lead",
    {
      title: "Resume a paused Lemlist lead",
      description: "Lemlist carries on sending the campaign's next steps to this person. Needs a Manager key.",
      inputSchema: { lead_id: z.string().min(1) },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ lead_id }) =>
      lemlist(async () => {
        await requireRole("Manager", "Resuming a lead");
        await resumeLead(lead_id);
        await logAudit(db, { actorId: await actorId(), action: "lemlist.lead_resumed", entityType: "lemlist_lead", summary: `Resumed lemlist lead ${lead_id} via MCP`, meta: { leadId: lead_id } });
        return json({ lead_id, resumed: true });
      })
  );

  server.registerTool(
    "set_lemlist_lead_interest",
    {
      title: "Mark a Lemlist lead interested or not",
      inputSchema: { campaign_id: z.string().min(1), lead_id: z.string().min(1), interested: z.boolean() },
      description: "Sets the lead's interest in that campaign, as the thumbs up/down in Lemlist's inbox does.",
      annotations: WRITE,
    },
    async ({ campaign_id, lead_id, interested }) =>
      lemlist(async () => {
        await setInterest(campaign_id, lead_id, interested);
        await logAudit(db, { actorId: await actorId(), action: "lemlist.lead_interest", entityType: "lemlist_lead", summary: `Marked lemlist lead ${lead_id} ${interested ? "interested" : "not interested"} via MCP`, meta: { leadId: lead_id, campaignId: campaign_id } });
        return json({ lead_id, interested });
      })
  );

  server.registerTool(
    "create_lemlist_task",
    {
      title: "Create a Lemlist task",
      description: "Adds a task to Lemlist's task list for a lemlist lead (lea_…), contact (ctc_…) or company (cpn_…, manual tasks only).",
      inputSchema: {
        type: z.enum(["manual", "phone", "email", "linkedin", "whatsapp"]),
        record_id: z.string().min(1),
        assigned_to: z.string().min(1).describe("lemlist user id"),
        due_date: z.string().describe("ISO 8601"),
        title: z.string().max(400).optional(),
        message: z.string().optional().describe("Instructions"),
        draft_subject: z.string().max(400).optional(),
        draft_content: z.string().optional(),
      },
      annotations: WRITE,
    },
    async (a) =>
      lemlist(async () => {
        const { id } = await createTask({ type: a.type, recordId: a.record_id, assignedTo: a.assigned_to, dueDate: a.due_date, title: a.title, message: a.message, subject: a.draft_subject, content: a.draft_content });
        await logAudit(db, { actorId: await actorId(), action: "lemlist.task_created", entityType: "lemlist_lead", summary: `Created a lemlist ${a.type} task via MCP`, meta: { taskId: id, recordId: a.record_id } });
        return json({ task_id: id });
      })
  );

  server.registerTool(
    "complete_lemlist_task",
    {
      title: "Complete or reschedule a Lemlist task",
      inputSchema: { task_id: z.string().min(1), done: z.boolean().optional(), due_date: z.string().optional() },
      description: "Marks a Lemlist task done, or moves its due date.",
      annotations: WRITE,
    },
    async ({ task_id, done, due_date }) =>
      lemlist(async () => {
        if (!done && !due_date) throw new Error("Pass done: true or a new due_date.");
        await updateTask(task_id, { done, dueDate: due_date });
        await logAudit(db, { actorId: await actorId(), action: done ? "lemlist.task_done" : "lemlist.task_updated", entityType: "lemlist_lead", summary: `${done ? "Completed" : "Rescheduled"} lemlist task ${task_id} via MCP`, meta: { taskId: task_id } });
        return json({ task_id, done: Boolean(done), due_date: due_date ?? null });
      })
  );

  server.registerTool(
    "add_sequence_step",
    {
      title: "Add a step to a Lemlist sequence",
      description: "Appends a step (email, LinkedIn, WhatsApp, SMS, call, manual task, condition…) to a sequence. Use main_sequence_id from get_campaign_sequence, or a branch's sequence id.",
      inputSchema: { campaign_id: z.string().min(1), sequence_id: z.string().min(1), ...stepShape },
      annotations: WRITE,
    },
    async ({ campaign_id, sequence_id, ...step }) =>
      lemlist(async () => {
        const { id } = await addStep(sequence_id, step as StepInput);
        await auditCampaign("campaign.step_added", campaign_id, `Added a ${step.type} step via MCP`);
        return json({ step_id: id, sequence_id });
      })
  );

  server.registerTool(
    "update_sequence_step",
    {
      title: "Edit a Lemlist sequence step",
      description: "Partial update — only fields given change; `type` must match the step's current type. Applies to sends that haven't happened yet.",
      inputSchema: { campaign_id: z.string().min(1), sequence_id: z.string().min(1), step_id: z.string().min(1), ...stepShape },
      annotations: WRITE,
    },
    async ({ campaign_id, sequence_id, step_id, ...step }) =>
      lemlist(async () => {
        await updateStep(sequence_id, step_id, step as StepInput);
        await auditCampaign("campaign.step_updated", campaign_id, `Edited step ${step_id} via MCP`);
        return json({ step_id, updated: true });
      })
  );

  server.registerTool(
    "create_campaign",
    {
      title: "Create a Lemlist campaign",
      description: "Creates a draft campaign with an empty sequence and a default schedule. Nothing sends until steps and leads are added and it is started.",
      inputSchema: {
        name: z.string().trim().min(1).max(120),
        timezone: z.string().optional().describe("IANA timezone for the default schedule, e.g. Europe/London"),
      },
      annotations: WRITE,
    },
    async ({ name, timezone }) =>
      lemlist(async () => {
        const { id } = await createCampaign({ name, ...(timezone && { timezone }) });
        await auditCampaign("campaign.created", id, `Created campaign "${name}" via MCP`);
        return json({ campaign_id: id, status: "draft" });
      })
  );

  server.registerTool(
    "duplicate_campaign",
    {
      title: "Duplicate a Lemlist campaign",
      description: "Copies a campaign's steps, schedules and templates (not CRM settings or leads) into a new draft.",
      inputSchema: { campaign_id: z.string().min(1), name: z.string().trim().max(120).optional() },
      annotations: WRITE,
    },
    async ({ campaign_id, name }) =>
      lemlist(async () => {
        const { id } = await duplicateCampaign(campaign_id, name || undefined);
        await auditCampaign("campaign.duplicated", id, `Duplicated campaign ${campaign_id} via MCP`);
        return json({ campaign_id: id, duplicated_from: campaign_id, status: "draft" });
      })
  );

  server.registerTool(
    "rename_campaign",
    {
      title: "Rename a Lemlist campaign",
      description: "Changes a campaign's name in Lemlist. Nothing else about the campaign changes.",
      inputSchema: { campaign_id: z.string().min(1), name: z.string().trim().min(1).max(120) },
      annotations: WRITE,
    },
    async ({ campaign_id, name }) =>
      lemlist(async () => {
        await renameCampaign(campaign_id, name);
        await auditCampaign("campaign.renamed", campaign_id, `Renamed campaign to "${name}" via MCP`);
        return json({ campaign_id, name });
      })
  );

  server.registerTool(
    "start_campaign",
    {
      title: "Start or resume a Lemlist campaign",
      description: "Starts sending the campaign's steps to its leads on its schedule — real messages go out. Needs a Manager key. No-op if already running.",
      inputSchema: { campaign_id: z.string().min(1) },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ campaign_id }) =>
      lemlist(async () => {
        await requireManager();
        await startCampaign(campaign_id);
        await auditCampaign("campaign.started", campaign_id, `Started campaign ${campaign_id} via MCP`);
        return json({ campaign_id, status: "running" });
      })
  );

  server.registerTool(
    "pause_campaign",
    {
      title: "Pause a Lemlist campaign",
      description: "Stops sending until resumed; leads keep their place in the sequence. Needs a Manager key. No-op if not running.",
      inputSchema: { campaign_id: z.string().min(1) },
      annotations: WRITE,
    },
    async ({ campaign_id }) =>
      lemlist(async () => {
        await requireManager();
        await pauseCampaign(campaign_id);
        await auditCampaign("campaign.paused", campaign_id, `Paused campaign ${campaign_id} via MCP`);
        return json({ campaign_id, status: "paused" });
      })
  );
}

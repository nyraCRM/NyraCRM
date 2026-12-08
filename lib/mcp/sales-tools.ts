import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { atLeast } from "@/lib/auth/rbac";
import { getDefaultCurrency } from "@/lib/db/org-settings";
import { accounts, interactions, leads, opportunities, opportunityStages, tasks } from "@/lib/db/schema";
import { createTaskRecord } from "@/lib/db/tasks-write";
import type { ToolContext } from "./context";
import type { McpScope } from "./keys";

const read = { readOnlyHint: true };
const write = { readOnlyHint: false, destructiveHint: false };
const limit = z.number().int().min(1).max(100).default(20);
const offset = z.number().int().min(0).default(0);
const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }] });

function page<T>(rows: T[], limit: number, offset: number) {
  return { items: rows.slice(0, limit), next_offset: rows.length > limit ? offset + limit : null };
}

export function registerSalesTools(server: McpServer, { db, actor }: ToolContext, scope: McpScope) {
  async function actorId(write = false) {
    const user = await actor();
    if (!user.id || (write && !atLeast(user.role, "Member"))) {
      throw new Error(write ? "A Member or higher is required to change tasks." : "An active workspace user is required.");
    }
    return user.id;
  }

  async function leadExists(id: string) {
    const [lead] = await db.select({ id: leads.id }).from(leads)
      .where(and(eq(leads.id, id), isNull(leads.deletedAt))).limit(1);
    if (!lead) throw new Error("Lead not found. Use find_leads to resolve the record.");
  }

  server.registerTool("list_my_tasks", {
    title: "List my CRM tasks",
    description: "List tasks assigned to the connected user, earliest due first. Open tasks are returned by default. Paginate until next_offset is null. Due times are ISO 8601.",
    inputSchema: { done: z.boolean().default(false), limit, offset },
    annotations: read,
  }, async ({ done, limit, offset }) => {
    const owner = await actorId();
    const rows = await db.select({
      id: tasks.id, title: tasks.title, due_at: tasks.dueAt, done: tasks.done,
      lead_id: tasks.leadId, lead_first_name: leads.firstName, contact_id: tasks.contactId,
      opportunity_id: tasks.opportunityId, opportunity_name: opportunities.name,
    }).from(tasks)
      .leftJoin(leads, and(eq(tasks.leadId, leads.id), isNull(leads.deletedAt)))
      .leftJoin(opportunities, and(eq(tasks.opportunityId, opportunities.id), isNull(opportunities.deletedAt)))
      .where(and(eq(tasks.ownerId, owner), eq(tasks.done, done)))
      .orderBy(sql`${tasks.dueAt} asc nulls last`, asc(tasks.createdAt), asc(tasks.id)).limit(limit + 1).offset(offset);
    return json(page(rows, limit, offset));
  });

  server.registerTool("list_my_opportunities", {
    title: "List my opportunities",
    description: "Review opportunities owned by the connected user. Returns account, stage, next step and close date with value in the workspace currency. Closed deals are excluded by default.",
    inputSchema: { include_closed: z.boolean().default(false), limit, offset },
    annotations: read,
  }, async ({ include_closed, limit, offset }) => {
    const owner = await actorId();
    const [rows, currency] = await Promise.all([
      db.select({
        id: opportunities.id, name: opportunities.name, account: accounts.name, stage: opportunityStages.label,
        stage_role: opportunityStages.systemRole, next_step: opportunities.nextStep, next_step_due: opportunities.nextStepDue,
        expected_close_date: opportunities.expectedCloseDate, value: opportunities.value, estimated_value: opportunities.estimatedValue,
      }).from(opportunities).innerJoin(accounts, eq(accounts.id, opportunities.accountId))
        .innerJoin(opportunityStages, eq(opportunityStages.id, opportunities.stageId))
        .where(and(
          eq(opportunities.ownerId, owner), isNull(opportunities.deletedAt), isNull(accounts.deletedAt),
          include_closed ? undefined : sql`coalesce(${opportunityStages.systemRole}, '') not in ('closed_won', 'closed_lost')`,
        )).orderBy(sql`${opportunities.expectedCloseDate} asc nulls last`, asc(opportunities.id)).limit(limit + 1).offset(offset),
      getDefaultCurrency(db),
    ]);
    return json({ currency, ...page(rows, limit, offset) });
  });

  server.registerTool("get_lead_activity", {
    title: "Read a lead’s recent activity",
    description: "Read recent timeline activity for a lead found with find_leads. Results include email and reply subjects, calls, notes and meetings. Set include_content when you need message or note excerpts.",
    inputSchema: { lead_id: z.string().uuid(), include_content: z.boolean().default(false), limit, offset },
    annotations: read,
  }, async ({ lead_id, include_content, limit, offset }) => {
    await actorId();
    await leadExists(lead_id);
    const rows = await db.select({
      id: interactions.id, occurred_at: interactions.occurredAt, channel: interactions.channel,
      direction: interactions.direction, kind: interactions.kind, subject: interactions.subject,
      ...(include_content ? { excerpt: sql<string | null>`left(${interactions.body}, 2000)` } : {}),
    }).from(interactions).where(eq(interactions.leadId, lead_id))
      .orderBy(desc(interactions.occurredAt), desc(interactions.id)).limit(limit + 1).offset(offset);
    return json(page(rows, limit, offset));
  });

  if (scope !== "write") return;

  server.registerTool("create_follow_up_task", {
    title: "Create my follow-up task",
    description: "Create a task assigned to the connected user. Link a lead using its ID from find_leads. Confirm the title and due time with the user before creating the task.",
    inputSchema: {
      title: z.string().trim().min(1).max(250),
      lead_id: z.string().uuid().optional(),
      due_at: z.iso.datetime({ offset: true }).optional().describe("ISO 8601 timestamp with a time zone, when known"),
    },
    annotations: write,
  }, async ({ title, lead_id, due_at }) => {
    const owner = await actorId(true);
    if (lead_id) await leadExists(lead_id);
    const due = due_at ? new Date(due_at) : null;
    const { id } = await createTaskRecord(db, { title, leadId: lead_id, dueAt: due, ownerId: owner }, owner);
    return json({ id, title, lead_id: lead_id ?? null, due_at: due, done: false });
  });

  server.registerTool("complete_my_task", {
    title: "Complete my CRM task",
    description: "Mark a task assigned to the connected user complete. Use the exact task ID returned by list_my_tasks.",
    inputSchema: { task_id: z.string().uuid() },
    annotations: { ...write, idempotentHint: true },
  }, async ({ task_id }) => {
    const owner = await actorId(true);
    const [task] = await db.update(tasks).set({ done: true })
      .where(and(eq(tasks.id, task_id), eq(tasks.ownerId, owner))).returning({ id: tasks.id, title: tasks.title, done: tasks.done });
    if (!task) throw new Error("Task not found among your assigned tasks.");
    return json(task);
  });
}

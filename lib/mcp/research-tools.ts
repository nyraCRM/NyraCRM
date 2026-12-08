import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { canEditRecord, canWrite, isSystemLocked } from "@/lib/auth/rbac";
import { logAudit } from "@/lib/audit";
import { interactions, leads } from "@/lib/db/schema";
import type { ToolContext } from "./context";

const json = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });

export function registerResearchTools(server: McpServer, { db, actor }: ToolContext, writable: boolean) {
  server.registerTool("list_lead_research", {
    title: "List lead research",
    description: "Read research briefs saved on a lead. Each brief includes the initiating user, findings, and source references.",
    inputSchema: { lead_id: z.string().uuid(), limit: z.number().int().min(1).max(50).default(20) },
    annotations: { readOnlyHint: true },
  }, async ({ lead_id, limit }) => {
    const user = await actor();
    if (!user.id) throw new Error("An active workspace user is required.");
    const [lead] = await db.select({ id: leads.id }).from(leads).where(and(eq(leads.id, lead_id), isNull(leads.deletedAt))).limit(1);
    if (!lead) throw new Error("Lead not found.");
    const records = await db.select({
      id: interactions.id, summary: interactions.body, created_at: interactions.createdAt,
    }).from(interactions).where(and(eq(interactions.leadId, lead_id), eq(interactions.source, "research_agent")))
      .orderBy(desc(interactions.createdAt), desc(interactions.id)).limit(limit);
    return json({ lead_id, records });
  });

  if (!writable) return;
  server.registerTool("save_lead_research", {
    title: "Save a sourced lead research brief",
    description: "Save a reviewable research brief on a lead after the user approves it. Cite each finding with a source label and URL or CRM activity ID. Treat uncertain claims as suggestions. Never update CRM fields from unverified research.",
    inputSchema: {
      lead_id: z.string().uuid(),
      findings: z.array(z.object({
        finding: z.string().trim().min(1).max(1500),
        source: z.string().trim().min(1).max(500),
        source_url: z.url().refine((url) => ["http:", "https:"].includes(new URL(url).protocol), "Source URL must use HTTP or HTTPS").optional(),
        activity_id: z.string().uuid().optional(),
        observed_at: z.iso.datetime({ offset: true }).optional(),
      }).refine((finding) => Boolean(finding.source_url || finding.activity_id), "Provide a source URL or CRM activity ID.")).min(1).max(20),
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  }, async ({ lead_id, findings }) => {
    const user = await actor();
    if (!user.id || !canWrite(user.role)) throw new Error("A Member or higher is required.");
    const [lead] = await db.select().from(leads).where(and(eq(leads.id, lead_id), isNull(leads.deletedAt))).limit(1);
    if (!lead) throw new Error("Lead not found.");
    if (!canEditRecord(user.role, user.id, lead.leadOwnerId) || isSystemLocked(lead.createdBy, user.role)) {
      throw new Error("You do not have permission to edit this lead.");
    }
    for (const finding of findings) {
      if (finding.activity_id) {
        const [source] = await db.select({ id: interactions.id }).from(interactions)
          .where(and(eq(interactions.id, finding.activity_id), eq(interactions.leadId, lead_id))).limit(1);
        if (!source) throw new Error("The cited activity must belong to this lead.");
      }
    }
    const body = findings.map((f, index) =>
      `${index + 1}. ${f.finding}\nSource: ${f.source}${f.source_url ? ` — ${f.source_url}` : ""}${f.activity_id ? ` — CRM activity ${f.activity_id}` : ""}${f.observed_at ? ` — observed ${f.observed_at}` : ""}`
    ).join("\n\n");
    const [saved] = await db.insert(interactions).values({
      leadId: lead_id, channel: "note", direction: "outbound", kind: "note",
      subject: "AI research brief", body, source: "research_agent",
      meta: { actorId: user.id, findings },
    }).returning({ id: interactions.id });
    await logAudit(db, { actorId: user.id, action: "lead.research_saved", entityType: "lead", entityId: lead_id, summary: "Saved a sourced research brief", meta: { interactionId: saved.id } });
    return json({ id: saved.id, lead_id, saved: true });
  });
}

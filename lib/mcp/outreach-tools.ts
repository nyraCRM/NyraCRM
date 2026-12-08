/* GTM Engine sequence tools (docs/outreach-engine.md) — the engine's own sequences, no lemlist
   needed. Registered from registerGtmTools like the lemlist tools: reads for every key, writes only
   after the scope check. Enrolling sends real messages; like the UI, any Member may. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { logAudit } from "@/lib/audit";
import { atLeast } from "@/lib/auth/rbac";
import { sequences, sequenceSteps, enrollments, outreachMessages } from "@/lib/db/schema";
import { enrollLeads } from "@/lib/outreach/engine";
import type { ToolContext as Ctx } from "./context";

const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const READ = { readOnlyHint: true } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false } as const;

export function registerOutreachReadTools(server: McpServer, { db }: Ctx) {
  server.registerTool(
    "list_engine_sequences",
    {
      title: "List GTM Engine sequences",
      description: "Sequences run by GTM Engine itself: id, name, status (draft/active/paused), and how many leads are in each by enrolment status.",
      inputSchema: {},
      annotations: READ,
    },
    async () => {
      const rows = await db.select({ id: sequences.id, name: sequences.name, status: sequences.status }).from(sequences).where(ne(sequences.status, "archived")).orderBy(desc(sequences.updatedAt));
      const counts = rows.length
        ? await db.select({ seq: enrollments.sequenceId, status: enrollments.status, n: sql<number>`count(*)::int` }).from(enrollments).where(inArray(enrollments.sequenceId, rows.map((r) => r.id))).groupBy(enrollments.sequenceId, enrollments.status)
        : [];
      return json(rows.map((r) => ({ ...r, enrolments: Object.fromEntries(counts.filter((c) => c.seq === r.id).map((c) => [c.status, c.n])) })));
    }
  );

  server.registerTool(
    "get_engine_sequence",
    {
      title: "Get a GTM Engine sequence",
      description: "A GTM Engine sequence's settings (time zone, sending window and days, stop-on-reply, tracking) and its steps in order (type, delay in days, subject/body with {{variables}}, A/B variant), with sent/opened/clicked/replied counts per step.",
      inputSchema: { sequence_id: z.string().uuid() },
      annotations: READ,
    },
    async ({ sequence_id }) => {
      const [seq] = await db.select().from(sequences).where(eq(sequences.id, sequence_id)).limit(1);
      if (!seq) throw new Error("Sequence not found.");
      const steps = await db.select().from(sequenceSteps).where(eq(sequenceSteps.sequenceId, sequence_id)).orderBy(sequenceSteps.position);
      const stats = await db
        .select({
          stepId: outreachMessages.stepId,
          sent: sql<number>`count(*) filter (where ${outreachMessages.status} in ('sent','bounced'))::int`,
          opened: sql<number>`count(${outreachMessages.openedAt})::int`,
          clicked: sql<number>`count(${outreachMessages.clickedAt})::int`,
          replied: sql<number>`count(${outreachMessages.repliedAt})::int`,
        })
        .from(outreachMessages)
        .where(inArray(outreachMessages.stepId, steps.length ? steps.map((s) => s.id) : ["00000000-0000-0000-0000-000000000000"]))
        .groupBy(outreachMessages.stepId);
      return json({ ...seq, steps: steps.map((s) => ({ ...s, stats: stats.find((x) => x.stepId === s.id) ?? null })) });
    }
  );

  server.registerTool(
    "get_lead_engine_sequences",
    {
      title: "Get a lead's GTM Engine sequences",
      description: "Every GTM Engine sequence a lead has been in: status (active, paused, completed, replied, bounced, unsubscribed, stopped, failed), next step and when it's due, and why it stopped.",
      inputSchema: { lead_id: z.string().uuid() },
      annotations: READ,
    },
    async ({ lead_id }) =>
      json(
        await db
          .select({ enrollment_id: enrollments.id, sequence_id: enrollments.sequenceId, sequence: sequences.name, status: enrollments.status, next_step: enrollments.nextPosition, next_run_at: enrollments.nextRunAt, stop_reason: enrollments.stopReason, enrolled_at: enrollments.createdAt })
          .from(enrollments)
          .innerJoin(sequences, eq(sequences.id, enrollments.sequenceId))
          .where(eq(enrollments.leadId, lead_id))
          .orderBy(desc(enrollments.createdAt))
      )
  );
}

export function registerOutreachWriteTools(server: McpServer, { db, actor, actorId }: Ctx) {
  async function requireRole(min: "Member", what: string) {
    const { role } = await actor();
    if (!atLeast(role, min)) throw new Error(`${what} needs the ${min} role; this key's user is ${role}.`);
  }

  server.registerTool(
    "enroll_in_engine_sequence",
    {
      title: "Enrol leads in a GTM Engine sequence",
      description:
        "Puts leads into a GTM Engine sequence; its steps then go out from the sequence's mailboxes (real emails/texts). Skips leads that are Do Not Contact, unsubscribed/bounced, already in a sequence, or in an external campaign (unless allow_external_campaign). Needs the Member role.",
      inputSchema: { sequence_id: z.string().uuid(), lead_ids: z.array(z.string().uuid()).min(1).max(1000), allow_external_campaign: z.boolean().optional(), allow_lemlist: z.boolean().optional().describe("Deprecated alias for allow_external_campaign") },
      annotations: WRITE,
    },
    async ({ sequence_id, lead_ids, allow_external_campaign, allow_lemlist }) => {
      await requireRole("Member", "Enrolling leads");
      const id = await actorId();
      const r = await enrollLeads(db, sequence_id, lead_ids, { actorId: id, allowExternalCampaign: allow_external_campaign ?? allow_lemlist ?? false });
      await logAudit(db, { actorId: id, action: "outreach.enrolled", entityType: "outreach", summary: `Enrolled ${r.enrolled} lead(s) via MCP, skipped ${r.skipped.length}`, meta: { sequenceId: sequence_id } });
      return json(r);
    }
  );

  server.registerTool(
    "stop_engine_enrollment",
    {
      title: "Stop or pause a lead's GTM Engine sequence",
      description: "Stops (for good) or pauses a lead's enrolment in a GTM Engine sequence. Enrolment ids come from get_lead_engine_sequences.",
      inputSchema: { enrollment_id: z.string().uuid(), action: z.enum(["stop", "pause"]).default("stop") },
      annotations: WRITE,
    },
    async ({ enrollment_id, action }) => {
      await requireRole("Member", "Stopping a sequence");
      const set = action === "stop" ? { status: "stopped", stopReason: "stopped via MCP", finishedAt: new Date(), nextRunAt: null } : { status: "paused" };
      const done = await db.update(enrollments).set(set).where(and(eq(enrollments.id, enrollment_id), inArray(enrollments.status, ["active", "paused"]))).returning({ id: enrollments.id });
      if (!done.length) throw new Error("No live enrolment with that id.");
      await logAudit(db, { actorId: await actorId(), action: `outreach.enrollment_${action}`, entityType: "outreach", summary: `Enrolment ${action === "stop" ? "stopped" : "paused"} via MCP`, meta: { enrollmentId: enrollment_id } });
      return json({ ok: true });
    }
  );
}

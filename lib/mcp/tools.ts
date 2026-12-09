/* The Nyra MCP toolset — lead and workflow-rule operations exposed to Claude.

   Registration is a pure function of (server, db) so the same tools can be driven over stdio
   against the real database (scripts/mcp-server.ts) or in-process against PGlite
   (scripts/mcp-smoke.ts). Taking `db` as a parameter mirrors every function in lib/db/*.

   Each tool is a thin wrapper: all validation, audit logging, idempotency and business rules stay
   in lib/db/* (createLeadRecord, setLeadStatusFromWorkflow, createWorkflowRule, ...). This module
   only adds the two things those functions can't know about — an actor to attribute writes to (no
   HTTP session exists here), and rejection of input they would otherwise silently no-op on. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { z } from "zod";
import { eq, and, isNull, or, ilike, desc, inArray, sql, getTableColumns, type SQL, type Column } from "drizzle-orm";
import { leads, leadStatuses, leadSources, users, CUSTOM_FIELD_ENTITY_TYPES } from "@/lib/db/schema";
import {
  createLeadRecord,
  updateLeadRecord,
  setLeadStatusFromWorkflow,
  disqualifyLead,
  softDeleteLeadRecord,
  bulkSetLeadOwner,
  findLeadByEmail,
} from "@/lib/db/leads-write";
import { listLeadStatusRows } from "@/lib/db/lead-statuses";
import { listLeadSourceRows } from "@/lib/db/lead-sources";
import { listFieldDefs, listDiscoveredFields, canSeeField, createFieldDef, FIELD_TYPES, SECTIONS_BY_ENTITY } from "@/lib/db/custom-fields";
import { ROLES } from "@/lib/auth/constants";
import { logAudit } from "@/lib/audit";
import { atLeast, canEditRecord, isSystemLocked } from "@/lib/auth/rbac";
import type { Role } from "@/lib/auth/config";
import { listDisqualifyReasons } from "@/lib/db/disqualify-reasons";
import type { McpScope } from "@/lib/mcp/keys";
import {
  listWorkflowRules,
  createWorkflowRule,
  updateWorkflowRule,
  deleteWorkflowRule,
  ACTION_TYPES,
  TRIGGER_TYPES,
} from "@/lib/db/workflow-rules";
import { listCallLogSince } from "@/lib/data/calls";
import { getTranscriptLines, formatTranscript } from "@/lib/db/call-transcripts";
import { registerObjectTools, withLegacyAccessCheck } from "./object-tools";
import { requireLegacyToolAccess } from "./object-access";
import { registerResearchTools } from "./research-tools";
import { registerSalesTools } from "./sales-tools";
import { registerIntegrationTools } from "./integrations";
import { registerOutreachReadTools, registerOutreachWriteTools } from "./outreach-tools";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });

const READ = { readOnlyHint: true } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false } as const;
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true } as const;

/* Every lead column, read from the Drizzle table itself so a column added to schema.ts shows up in
   find_leads / list_lead_fields with no change here. customFields is flattened out separately
   (minus role-hidden keys); deletedAt is always null for the non-deleted leads find_leads returns. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const { customFields: _cf, deletedAt: _del, ...LEAD_COLUMNS } = getTableColumns(leads);
const LABEL_FIELDS: Record<string, Column> = { status: leadStatuses.label, source: leadSources.label, owner: users.name };
export const FILTER_OPS = ["equals", "not_equals", "contains", "gt", "gte", "lt", "lte", "one_of", "is_empty", "is_not_empty"] as const;

/** One filter → SQL. Everything compares as case-insensitive text (booleans read "true"/"false",
 *  timestamps as ISO-ish text, so a date-only value like "2026-10-01" orders correctly); gt/lt
 *  switch to numeric when the value is a number. */
function filterSql(field: SQL | Column, op: (typeof FILTER_OPS)[number], value: unknown): SQL {
  const txt = sql`lower((${field})::text)`;
  const v = String(value ?? "").toLowerCase();
  const ord = { gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;
  switch (op) {
    case "is_empty": return sql`(${field} IS NULL OR (${field})::text = '')`;
    case "is_not_empty": return sql`(${field} IS NOT NULL AND (${field})::text <> '')`;
    case "equals": return sql`${txt} = ${v}`;
    case "not_equals": return sql`(${field} IS NULL OR ${txt} <> ${v})`;
    case "contains": return sql`position(${v} in ${txt}) > 0`;
    case "one_of": {
      const list = (Array.isArray(value) ? value : [value]).map((x) => String(x).toLowerCase());
      return inArray(txt, list);
    }
    default:
      return typeof value === "number"
        ? sql`(${field})::numeric ${sql.raw(ord[op])} ${value}`
        : sql`(${field})::text ${sql.raw(ord[op])} ${String(value)}`;
  }
}

export function registerGtmTools(
  server: McpServer,
  db: AnyPgDb,
  identity: string | { userId: string } | null = null,
  scope: McpScope = "write"
) {
  async function actor(): Promise<{ id: string | null; role: Role }> {
    if (!identity) return { id: null, role: "Read-only" };
    const principal = typeof identity === "string"
      ? eq(users.email, identity.trim())
      : eq(users.id, identity.userId);
    const [row] = await db.select({ id: users.id, role: users.role }).from(users)
      .where(and(principal, eq(users.active, true))).limit(1);
    if (!row) throw new Error("The MCP actor must be an active workspace user.");
    return { id: row.id, role: row.role as Role };
  }

  async function actorId(): Promise<string | null> {
    return (await actor()).id;
  }

  async function requireRole(minimum: Role) {
    const user = await actor();
    if (!user.id || !atLeast(user.role, minimum)) throw new Error(`This operation requires the ${minimum} role.`);
    return { id: user.id, role: user.role };
  }

  const toolContext = { db, actor, actorId };
  registerObjectTools(server, toolContext);
  server = withLegacyAccessCheck(server, async (name) => {
    const { role } = await actor();
    await requireLegacyToolAccess(db, role, name);
  });

  /** Custom-field keys the actor's role may not see (M128 minRole) — stripped from output and
   *  refused as filters, same gate the detail pages apply. */
  async function hiddenLeadFieldKeys(): Promise<Set<string>> {
    const { role } = await actor();
    return new Set((await listFieldDefs(db, "lead")).filter((d) => !canSeeField(role, d)).map((d) => d.key));
  }

  /** The shared lead functions deliberately no-op on a missing/converted/already-there record rather
   *  than throwing (they are called from webhooks and the rule engine, where a silent skip is
   *  correct). Over MCP a silent no-op would read back to Claude as success, so mutations assert the
   *  lead exists first and surface the real state. */
  async function requireLead(id: string) {
    const [row] = await db
      .select({ id: leads.id, firstName: leads.firstName, converted: leads.converted, deletedAt: leads.deletedAt, statusId: leads.statusId, ownerId: leads.leadOwnerId, createdBy: leads.createdBy })
      .from(leads)
      .where(eq(leads.id, id))
      .limit(1);
    if (!row) throw new Error(`No lead with id ${id}. Use find_leads to look one up.`);
    if (row.deletedAt) throw new Error(`Lead ${id} (${row.firstName}) is deleted.`);
    return row;
  }

  async function requireEditableLead(id: string) {
    const user = await requireRole("Member");
    const lead = await requireLead(id);
    if (!canEditRecord(user.role, user.id, lead.ownerId) || isSystemLocked(lead.createdBy, user.role)) {
      throw new Error("You don't have permission to edit this lead.");
    }
    return { lead, user };
  }

  async function requireWritableFields(role: Role, values: Record<string, unknown> | undefined) {
    if (!values) return;
    const denied = (await listFieldDefs(db, "lead"))
      .filter((field) => Object.hasOwn(values, field.key) && !canSeeField(role, field));
    if (denied.length) throw new Error("You don't have permission to write one or more custom fields.");
  }

  async function requireStatusLabel(label: string) {
    const rows = await listLeadStatusRows(db);
    const hit = rows.find((r) => r.label === label);
    if (!hit) throw new Error(`Unknown status "${label}". Valid: ${rows.map((r) => r.label).join(", ")}`);
    return hit;
  }

  /* ---------------------------------------------------------------- discovery */

  server.registerTool(
    "find_leads",
    {
      title: "Find leads",
      description:
        "Search non-deleted leads. Returns every lead field (built-in columns, status/source/owner labels, and all custom fields) and lead ids — call this before any tool that takes a lead_id. `filters` can target any field from list_lead_fields, including custom fields added later.",
      inputSchema: {
        query: z.string().optional().describe("Matches first name or email (substring, case-insensitive)"),
        status: z.string().optional().describe("Exact status label, e.g. Open / Working"),
        source: z.string().optional().describe("Lead source label, case-insensitive, e.g. Traxio / Lemlist"),
        filters: z
          .array(
            z.object({
              field: z.string().describe("A name from list_lead_fields: built-in (e.g. icpScore, outreachStatus), status/source/owner, or a custom field key"),
              op: z.enum(FILTER_OPS).default("equals"),
              value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).optional(),
            })
          )
          .optional()
          .describe("ANDed together. Text matching is case-insensitive."),
        limit: z.number().int().min(1).max(100).default(25),
      },
      annotations: READ,
    },
    async ({ query, status, source, filters, limit }) => {
      const hidden = await hiddenLeadFieldKeys();
      const where = [isNull(leads.deletedAt)];
      if (query?.trim()) {
        const q = `%${query.trim()}%`;
        where.push(or(ilike(leads.firstName, q), ilike(leads.email, q))!);
      }
      if (status?.trim()) where.push(eq(leadStatuses.label, (await requireStatusLabel(status.trim())).label));
      if (source?.trim()) {
        const sources = await listLeadSourceRows(db);
        const hit = sources.find((r) => r.label.toLowerCase() === source.trim().toLowerCase());
        if (!hit) throw new Error(`Unknown source "${source}". Valid: ${sources.map((r) => r.label).join(", ")}`);
        where.push(eq(leads.sourceId, hit.id));
      }
      for (const f of filters ?? []) {
        const col = LABEL_FIELDS[f.field] ?? (LEAD_COLUMNS as Record<string, Column>)[f.field];
        if (!col && hidden.has(f.field)) throw new Error(`Field "${f.field}" is restricted for this key's role.`);
        where.push(filterSql(col ?? sql`(${leads.customFields}->>${f.field})`, f.op, f.value));
      }

      const rows = await db
        .select({ ...LEAD_COLUMNS, status: leadStatuses.label, source: leadSources.label, owner: users.name, customFields: leads.customFields })
        .from(leads)
        .leftJoin(leadStatuses, eq(leads.statusId, leadStatuses.id))
        .leftJoin(leadSources, eq(leads.sourceId, leadSources.id))
        .leftJoin(users, eq(leads.leadOwnerId, users.id))
        .where(and(...where))
        .orderBy(desc(leads.createdAt))
        .limit(limit);

      const out = rows.map(({ customFields, ...rest }) => ({
        ...rest,
        customFields: Object.fromEntries(Object.entries((customFields as Record<string, unknown> | null) ?? {}).filter(([k]) => !hidden.has(k))),
      }));
      return json({ count: out.length, leads: out });
    }
  );

  server.registerTool(
    "list_lead_fields",
    {
      title: "List lead fields",
      description:
        "Every field find_leads returns and can filter on: built-in columns, status/source/owner labels, admin-defined custom fields, and custom keys present in data but not yet defined. Read live, so new fields appear automatically.",
      annotations: READ,
    },
    async () => {
      const hidden = await hiddenLeadFieldKeys();
      const defs = (await listFieldDefs(db, "lead")).filter((d) => !hidden.has(d.key));
      const discovered = (await listDiscoveredFields(db)).filter((d) => d.entityType === "lead");
      return json({
        builtin: [
          ...Object.keys(LABEL_FIELDS).map((name) => ({ name, type: "string", note: "label (joined)" })),
          ...Object.entries(LEAD_COLUMNS).map(([name, c]) => ({ name, type: c.dataType })),
        ],
        custom: defs.map((d) => ({ name: d.key, label: d.label, type: d.fieldType, options: d.options ?? undefined })),
        undefinedCustomKeys: discovered.map((d) => ({ name: d.key, sample: d.sampleValue, records: d.recordCount })),
        operators: FILTER_OPS,
      });
    }
  );

  server.registerTool(
    "list_lead_statuses",
    { title: "List lead statuses", description: "Valid lead status labels, in pipeline order.", annotations: READ },
    async () => json(await listLeadStatusRows(db))
  );

  server.registerTool(
    "list_disqualify_reasons",
    {
      title: "List disqualify reasons",
      description: "Valid category/reason pairs accepted by disqualify_lead.",
      annotations: READ,
    },
    async () => json(await listDisqualifyReasons(db))
  );

  server.registerTool(
    "list_calls",
    {
      title: "List call activity",
      description:
        "Call log, newest first: outcome, disposition, sentiment, notes, source and call_sid. Pass a call_sid to get_call_transcript for the transcript. " +
        "For an exact window pass from/to (ISO 8601, e.g. 2026-10-19T00:00:00-04:00 to 2026-10-20T00:00:00-04:00 for one Toronto day); " +
        "when has_more is true, call again with offset = next_offset until it is false. source=dialer returns native dialer calls.",
      inputSchema: {
        lead_id: z.string().uuid().optional().describe("Only calls with this lead (from find_leads)"),
        since_days: z.number().int().min(1).max(365).default(30).describe("Ignored when from is set"),
        from: z.string().datetime({ offset: true }).optional().describe("Inclusive start, ISO 8601"),
        to: z.string().datetime({ offset: true }).optional().describe("Exclusive end, ISO 8601"),
        source: z.string().trim().min(1).optional(),
        limit: z.number().int().min(1).max(200).default(50),
        offset: z.number().int().min(0).default(0),
      },
      annotations: READ,
    },
    async ({ lead_id, since_days, from, to, source, limit, offset }) => {
      const since = from ? new Date(from) : new Date(Date.now() - since_days * 86_400_000);
      // fetch one extra row to know whether another page exists without a count query
      const rows = await listCallLogSince(db, since, limit + 1, lead_id, { until: to ? new Date(to) : undefined, offset, source });
      const has_more = rows.length > limit;
      const calls = rows.slice(0, limit);
      return json({ count: calls.length, has_more, next_offset: has_more ? offset + limit : null, calls });
    }
  );

  server.registerTool(
    "get_call_transcript",
    {
      title: "Get call transcript",
      description: "Live transcription of a dialer call (Rep/Lead lines), by the call_sid from list_calls.",
      inputSchema: { call_sid: z.string().min(1) },
      annotations: READ,
    },
    async ({ call_sid }) => {
      const lines = await getTranscriptLines(db, call_sid);
      if (!lines.length) throw new Error(`No transcript stored for call ${call_sid} — the call may predate transcription or never connected.`);
      return json({ call_sid, transcript: formatTranscript(lines), lines });
    }
  );

  /* ------------------------------------------------------------- lead writes */

  server.registerTool(
    "list_rules",
    { title: "List automation rules", description: "All workflow rules with their triggers, conditions and actions.", annotations: READ },
    async () => json(await listWorkflowRules(db))
  );

  const ruleShape = {
    name: z.string().min(1),
    entity_type: z.enum(["lead", "opportunity", "account", "contact"]),
    message: z.string().min(1),
    trigger_type: z.enum(TRIGGER_TYPES).default("status_reached"),
    to_status: z.string().optional().describe("Required when trigger_type is status_reached"),
    trigger_config: z.record(z.string(), z.unknown()).optional().describe("no_activity takes { days: number }"),
    conditions: z.record(z.string(), z.unknown()).optional().describe("Condition group; required and non-empty for field_condition"),
    action_type: z.enum(ACTION_TYPES).default("notify_owner"),
    action_config: z.record(z.string(), z.unknown()).optional().describe("create_task {dueInDays} · update_field {key,value} · set_status {status} · disqualify {category,reason}"),
    enabled: z.boolean().default(true),
  };

  /** The shared create/update functions own every rule-shape rule (which trigger needs toStatus,
   *  which actions are lead-only, config sanitization) — this just renames snake_case to their
   *  camelCase input and lets their errors through. */
  const toRuleInput = (a: Record<string, unknown>) => ({
    ...(a.name !== undefined && { name: a.name as string }),
    ...(a.entity_type !== undefined && { entityType: a.entity_type as "lead" | "opportunity" | "account" | "contact" }),
    ...(a.message !== undefined && { message: a.message as string }),
    ...(a.trigger_type !== undefined && { triggerType: a.trigger_type as string }),
    ...(a.to_status !== undefined && { toStatus: a.to_status as string }),
    ...(a.trigger_config !== undefined && { triggerConfig: a.trigger_config }),
    ...(a.conditions !== undefined && { conditions: a.conditions }),
    ...(a.action_type !== undefined && { actionType: a.action_type as string }),
    ...(a.action_config !== undefined && { actionConfig: a.action_config }),
    ...(a.enabled !== undefined && { enabled: a.enabled as boolean }),
  });

  registerIntegrationTools(server, toolContext, "read");
  registerOutreachReadTools(server, toolContext);
  registerSalesTools(server, toolContext, scope);
  registerResearchTools(server, toolContext, scope === "write");

  /* ---- a read-scoped key stops here: the write tools below are never registered for it, so an
     agent set to run tools without approval cannot reach them even by name. ---- */
  if (scope !== "write") return server;

  server.registerTool("create_custom_field", {
    title: "Create custom field",
    description: "Admin only. Create a custom field for one or more CRM objects. The returned key is used to read and write values. Select and multiselect fields require options; lookup fields require a target object.",
    inputSchema: {
      label: z.string().trim().min(1),
      field_type: z.enum(FIELD_TYPES),
      entity_types: z.array(z.enum(CUSTOM_FIELD_ENTITY_TYPES)).min(1),
      options: z.array(z.string()).optional(),
      required: z.boolean().optional(),
      max_length: z.number().int().positive().optional(),
      min: z.number().finite().optional(),
      max: z.number().finite().optional(),
      decimal_places: z.number().int().min(0).optional(),
      lookup_entity_type: z.enum(["lead", "account", "contact", "opportunity"]).optional(),
      preset_key: z.string().trim().min(1).optional().describe("Exact existing data key to promote; otherwise a key is generated from the label."),
      section: z.string().optional().describe("Object-qualified section slug, e.g. lead.contact_details; omit for Additional details."),
      position: z.number().int().min(0).optional(),
      min_role: z.enum(ROLES).optional(),
    },
    annotations: WRITE,
  }, async (args) => {
    const user = await requireRole("Admin");
    if (args.section && !args.entity_types.some((entity) => SECTIONS_BY_ENTITY[entity].some((section) => section.value === args.section))) {
      throw new Error("Unknown section for the selected objects.");
    }
    if (args.min != null && args.max != null && args.min > args.max) throw new Error("Minimum cannot exceed maximum.");
    const field = await createFieldDef(db, {
      label: args.label, fieldType: args.field_type, entityTypes: args.entity_types,
      options: args.options, required: args.required, maxLength: args.max_length,
      min: args.min, max: args.max, decimalPlaces: args.decimal_places,
      lookupEntityType: args.lookup_entity_type, presetKey: args.preset_key,
      section: args.section, position: args.position, minRole: args.min_role,
    }, user.id);
    await logAudit(db, { actorId: user.id, action: "field_def.created", entityType: "field_def", entityId: field.id, summary: `Added custom field "${field.label}" (${field.entityTypes.join(", ")})` });
    return json({ created: true, field });
  });

  server.registerTool(
    "add_lead",
    {
      title: "Add lead",
      description: "Create a lead. Warns instead of creating a duplicate when the email already exists.",
      inputSchema: {
        first_name: z.string().min(1),
        email: z.string().optional(),
        status: z.string().optional().describe("Status label; defaults to the pipeline's Open status"),
        source: z.string().optional().describe("Lead source label; created if new"),
        verified_phone: z.string().optional().describe("Normalized to E.164 on write"),
        custom_fields: z.record(z.string(), z.unknown()).optional(),
      },
      annotations: WRITE,
    },
    async ({ first_name, email, status, source, verified_phone, custom_fields }) => {
      const user = await requireRole("Member");
      await requireWritableFields(user.role, custom_fields);
      if (email) {
        const dupe = await findLeadByEmail(db, email);
        if (dupe) throw new Error(`A lead with ${email} already exists (id ${dupe.id}, ${dupe.firstName}). Use update_lead to change it.`);
      }
      if (status) await requireStatusLabel(status);
      const { id } = await createLeadRecord(db, {
        firstName: first_name,
        email: email ?? null,
        statusLabel: status ?? null,
        sourceLabel: source ?? null,
        verifiedPhone: verified_phone ?? null,
        customFields: custom_fields,
        actorId: user.id,
        leadOwnerId: user.id,
      });
      return json({ created: true, lead_id: id });
    }
  );

  server.registerTool(
    "update_lead",
    {
      title: "Update lead",
      description: "Edit a lead's fields. Omitted fields are left untouched; custom_fields merges into the existing values.",
      inputSchema: {
        lead_id: z.string().uuid(),
        first_name: z.string().min(1).optional(),
        email: z.string().nullable().optional(),
        status: z.string().optional().describe("Status label — prefer set_lead_status, which writes an audit trail"),
        source: z.string().nullable().optional(),
        verified_phone: z.string().nullable().optional(),
        do_not_contact: z.boolean().optional().describe("Setting true also blacklists the lead's phone and is not reversible by setting it back to false"),
        custom_fields: z.record(z.string(), z.unknown()).optional(),
      },
      annotations: WRITE,
    },
    async ({ lead_id, first_name, email, status, source, verified_phone, do_not_contact, custom_fields }) => {
      const { user } = await requireEditableLead(lead_id);
      await requireWritableFields(user.role, custom_fields);
      if (status) await requireStatusLabel(status);
      await updateLeadRecord(db, lead_id, {
        ...(first_name !== undefined && { firstName: first_name }),
        ...(email !== undefined && { email }),
        ...(status !== undefined && { statusLabel: status }),
        ...(source !== undefined && { sourceLabel: source }),
        ...(verified_phone !== undefined && { verifiedPhone: verified_phone }),
        ...(do_not_contact !== undefined && { doNotContact: do_not_contact }),
        ...(custom_fields !== undefined && { customFields: custom_fields }),
      });
      return json({ updated: true, lead_id });
    }
  );

  server.registerTool(
    "set_lead_status",
    {
      title: "Move lead to a status",
      description: "Move a lead to another pipeline status, writing a status-change audit entry. The move leads between stages tool.",
      inputSchema: { lead_id: z.string().uuid(), status: z.string().min(1) },
      annotations: WRITE,
    },
    async ({ lead_id, status }) => {
      const { lead, user } = await requireEditableLead(lead_id);
      const target = await requireStatusLabel(status);
      if (target.id === lead.statusId) return json({ moved: false, reason: `Already at "${target.label}".`, lead_id });
      await setLeadStatusFromWorkflow(db, lead_id, target.label, user.id);
      return json({ moved: true, lead_id, status: target.label });
    }
  );

  server.registerTool(
    "disqualify_lead",
    {
      title: "Disqualify lead",
      description: "Disqualify a lead with a category/reason from list_disqualify_reasons. No-ops on an already-disqualified or converted lead.",
      inputSchema: { lead_id: z.string().uuid(), category: z.string().min(1), reason: z.string().min(1) },
      annotations: WRITE,
    },
    async ({ lead_id, category, reason }) => {
      const { lead, user } = await requireEditableLead(lead_id);
      if (lead.converted) throw new Error(`Lead ${lead_id} is converted to an opportunity and cannot be disqualified.`);
      await disqualifyLead(db, lead_id, category, reason, user.id);
      return json({ disqualified: true, lead_id, category, reason });
    }
  );

  server.registerTool(
    "reassign_leads",
    {
      title: "Reassign lead owner",
      description: "Bulk-reassign the owner of specific leads. Pass explicit lead ids from find_leads.",
      inputSchema: {
        lead_ids: z.array(z.string().uuid()).min(1).max(200),
        new_owner_email: z.string().min(1),
      },
      annotations: WRITE,
    },
    async ({ lead_ids, new_owner_email }) => {
      await requireRole("Manager");
      const [owner] = await db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.email, new_owner_email.trim()), eq(users.active, true))).limit(1);
      if (!owner) throw new Error(`No user with email ${new_owner_email}.`);
      const found = await db.select({ id: leads.id }).from(leads).where(and(inArray(leads.id, lead_ids), isNull(leads.deletedAt)));
      if (found.length !== lead_ids.length) {
        const missing = lead_ids.filter((id) => !found.some((f) => f.id === id));
        throw new Error(`${missing.length} of ${lead_ids.length} ids are unknown or deleted: ${missing.join(", ")}`);
      }
      await bulkSetLeadOwner(db, lead_ids, owner.id);
      return json({ reassigned: lead_ids.length, new_owner: owner.name });
    }
  );

  server.registerTool(
    "delete_lead",
    {
      title: "Delete lead",
      description:
        "Soft-delete a lead: it stops appearing everywhere in the app but the row and its call/dial history are kept. There is no restore tool — reversible only by a direct DB update.",
      inputSchema: { lead_id: z.string().uuid() },
      annotations: DESTRUCTIVE,
    },
    async ({ lead_id }) => {
      await requireRole("Admin");
      const lead = await requireLead(lead_id);
      await softDeleteLeadRecord(db, lead_id);
      return json({ deleted: true, lead_id, firstName: lead.firstName, note: "Soft delete — row retained, no restore tool." });
    }
  );

  /* ----------------------------------------------------- workflow rule writes */

  server.registerTool(
    "create_rule",
    {
      title: "Create automation rule",
      description:
        "Create a workflow rule. status_reached fires when a record reaches to_status; no_activity fires on a schedule after trigger_config.days; field_condition fires on save when conditions match.",
      inputSchema: ruleShape,
      annotations: WRITE,
    },
    async (args) => {
      const user = await requireRole("Admin");
      const rule = await createWorkflowRule(db, toRuleInput(args) as Parameters<typeof createWorkflowRule>[1], user.id);
      return json({ created: true, rule });
    }
  );

  server.registerTool(
    "update_rule",
    {
      title: "Update automation rule",
      description: "Change fields on an existing rule. Omitted fields are left untouched. Use enabled:false to pause a rule instead of deleting it.",
      inputSchema: {
        rule_id: z.string().uuid(),
        name: ruleShape.name.optional(),
        entity_type: ruleShape.entity_type.optional(),
        message: ruleShape.message.optional(),
        trigger_type: z.enum(TRIGGER_TYPES).optional(),
        to_status: ruleShape.to_status,
        trigger_config: ruleShape.trigger_config,
        conditions: ruleShape.conditions,
        action_type: z.enum(ACTION_TYPES).optional(),
        action_config: ruleShape.action_config,
        enabled: z.boolean().optional(),
      },
      annotations: WRITE,
    },
    async ({ rule_id, ...rest }) => {
      await requireRole("Admin");
      const rule = await updateWorkflowRule(db, rule_id, toRuleInput(rest));
      return json({ updated: true, rule });
    }
  );

  server.registerTool(
    "delete_rule",
    {
      title: "Delete automation rule",
      description: "Permanently delete a workflow rule. Prefer update_rule with enabled:false to pause one.",
      inputSchema: { rule_id: z.string().uuid() },
      annotations: DESTRUCTIVE,
    },
    async ({ rule_id }) => {
      await requireRole("Admin");
      const existing = (await listWorkflowRules(db)).find((r) => r.id === rule_id);
      if (!existing) throw new Error(`No rule with id ${rule_id}. Use list_rules.`);
      await deleteWorkflowRule(db, rule_id);
      return json({ deleted: true, rule_id, name: existing.name });
    }
  );

  registerIntegrationTools(server, toolContext, "write");
  registerOutreachWriteTools(server, toolContext);

  return server;
}

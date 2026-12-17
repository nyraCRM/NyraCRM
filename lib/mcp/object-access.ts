import { eq, getTableColumns, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn, AnyPgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import { ROLES, type Role } from "@/lib/auth/config";
import { atLeast } from "@/lib/auth/rbac";
import * as schema from "@/lib/db/schema";
import type { ToolContext } from "./context";

type Db = ToolContext["db"];
export type ObjectSpec = {
  table: AnyPgTable;
  key: string[];
  customType?: schema.CustomFieldEntityType;
  floor?: Role;
  privateFields?: string[];
  ownerColumn?: "ownerId" | "recipientId" | "createdBy";
  strictlyPersonal?: boolean;
};

// Snapshot of the objects already exposed before the approval workflow.
const previouslyAvailableObjects = {
  leads: { table: schema.leads, key: ["id"], customType: "lead" },
  accounts: { table: schema.accounts, key: ["id"], customType: "account" },
  contacts: { table: schema.contacts, key: ["id"], customType: "contact" },
  opportunities: { table: schema.opportunities, key: ["id"], customType: "opportunity" },
  opportunity_snapshots: { table: schema.opportunitySnapshots, key: ["id"], floor: "Manager" },
  opportunity_contacts: { table: schema.opportunityContacts, key: ["opportunityId", "contactId"] },
  tasks: { table: schema.tasks, key: ["id"], ownerColumn: "ownerId" },
  interactions: { table: schema.interactions, key: ["id"], privateFields: ["meta"] },
  dial_queue_items: { table: schema.dialQueueItems, key: ["id"], ownerColumn: "ownerId" },
  phone_suppressions: { table: schema.phoneBlacklist, key: ["phone"], floor: "Manager" },
  call_transcripts: { table: schema.callTranscripts, key: ["callSid"] },
  products: { table: schema.products, key: ["id"], customType: "product" },
  opportunity_products: { table: schema.opportunityProducts, key: ["opportunityId", "productId"] },
  commercial_documents: { table: schema.commercialDocuments, key: ["id"], customType: "document" },
  line_items: { table: schema.lineItems, key: ["id"] },
  agreements: { table: schema.msas, key: ["id"] },
  attachments: { table: schema.attachments, key: ["id"] },
  sequences: { table: schema.sequences, key: ["id"] },
  sequence_steps: { table: schema.sequenceSteps, key: ["id"] },
  sequence_mailboxes: { table: schema.sequenceMailboxes, key: ["sequenceId", "mailboxId"] },
  enrollments: { table: schema.enrollments, key: ["id"] },
  outreach_messages: { table: schema.outreachMessages, key: ["id"], privateFields: ["trackingToken", "error"] },
  sending_accounts: { table: schema.mailboxes, key: ["id"], floor: "Admin", privateFields: ["refreshTokenEnc", "syncCursor", "lastError"] },
  linkedin_connections: { table: schema.linkedinAccounts, key: ["id"], floor: "Admin", privateFields: ["accessTokenEnc"] },
  content_posts: { table: schema.contentPosts, key: ["id"], privateFields: ["lastError"] },
  lead_statuses: { table: schema.leadStatuses, key: ["id"] },
  lead_sources: { table: schema.leadSources, key: ["id"] },
  opportunity_stages: { table: schema.opportunityStages, key: ["id"] },
  disqualify_reasons: { table: schema.disqualifyReasons, key: ["id"] },
  users: { table: schema.users, key: ["id"], floor: "Admin", privateFields: ["passwordHash", "googleSub", "listColumnPrefs", "cardLayoutPrefs", "notificationPrefs"] },
  status_changes: { table: schema.statusChangeLogs, key: ["id"] },
  notifications: { table: schema.notifications, key: ["id"], ownerColumn: "recipientId", strictlyPersonal: true },
  saved_views: { table: schema.savedViews, key: ["id"], ownerColumn: "createdBy", strictlyPersonal: true },
  approval_requests: { table: schema.approvalRequests, key: ["id"], floor: "Manager" },
  approval_processes: { table: schema.approvalProcesses, key: ["id"], floor: "Admin" },
  validation_rules: { table: schema.validationRules, key: ["id"], floor: "Admin" },
  workflow_rules: { table: schema.workflowRules, key: ["id"], floor: "Admin" },
  workflow_history: { table: schema.workflowRuleFirings, key: ["id"], floor: "Admin" },
  suppressions: { table: schema.suppressions, key: ["id"], floor: "Manager" },
} satisfies Record<string, ObjectSpec>;

// Register new object types here. Each workspace reviews them before MCP can use them.
export const CRM_OBJECTS = {
  ...previouslyAvailableObjects,
  custom_field_definitions: { table: schema.customFieldDefs, key: ["id"], floor: "Admin" },
  custom_object_types: { table: schema.customObjects, key: ["id"] },
  custom_object_records: { table: schema.customObjectRecords, key: ["id"] },
} satisfies Record<string, ObjectSpec>;

export type CrmObject = keyof typeof CRM_OBJECTS;
export const objectNames = Object.keys(CRM_OBJECTS) as CrmObject[];
export function isCrmObject(value: string): value is CrmObject {
  return Object.hasOwn(CRM_OBJECTS, value);
}

const prefix = "mcp_access:";
export const accessLevels = [...ROLES, "Disabled"] as const;
export const roleSchema = z.enum(accessLevels);
export type AccessLevel = z.infer<typeof roleSchema>;

function permits(role: Role, minimum: AccessLevel) {
  return minimum !== "Disabled" && atLeast(role, minimum);
}
const accessSchema = z.object({
  minRole: roleSchema,
  // Older workspaces used one minimum for all writes.
  writeRole: roleSchema.optional(),
  createRole: roleSchema.optional(),
  editRole: roleSchema.optional(),
  deleteRole: roleSchema.optional(),
  reviewed: z.literal(true).optional(),
  fields: z.record(z.string(), roleSchema),
});
export type ObjectAccess = z.infer<typeof accessSchema>;

export const mutationOperations = [
  { key: "createRole", label: "Write (create)" },
  { key: "editRole", label: "Edit" },
  { key: "deleteRole", label: "Delete" },
] as const;

type Mutation = (typeof mutationOperations)[number]["key"];

export function needsMcpAccessReview(object: CrmObject, access?: ObjectAccess) {
  return !Object.hasOwn(previouslyAvailableObjects, object) && !access?.reviewed;
}

export function mutationMinimum(access: ObjectAccess | undefined, operation: Mutation) {
  return access?.[operation] ?? access?.writeRole;
}

export async function loadObjectAccess(db: Db): Promise<Partial<Record<CrmObject, ObjectAccess>>> {
  const rows = await db.select({ key: schema.orgSettings.key, value: schema.orgSettings.value })
    .from(schema.orgSettings).where(sql`starts_with(${schema.orgSettings.key}, ${prefix})`);
  return Object.fromEntries(rows.flatMap(({ key, value }) => {
    const name = key.slice(prefix.length);
    return isCrmObject(name) ? [[name, accessSchema.parse(JSON.parse(value))]] : [];
  }));
}

export async function storeObjectAccess(db: Db, object: CrmObject, value: ObjectAccess, actorId: string) {
  const policy = accessSchema.parse(value);
  if (!Object.hasOwn(previouslyAvailableObjects, object) &&
    (!policy.reviewed || mutationOperations.some(({ key }) => !policy[key]))) {
    throw new Error("Choose all MCP permissions for this new object before saving.");
  }
  const entry = { value: JSON.stringify(policy), updatedBy: actorId, updatedAt: new Date() };
  await db.insert(schema.orgSettings).values({ key: prefix + object, ...entry })
    .onConflictDoUpdate({ target: schema.orgSettings.key, set: entry });
}

export function objectFloor(object: CrmObject): Role {
  return (CRM_OBJECTS[object] as ObjectSpec).floor ?? "Read-only";
}

function columnsFor(spec: ObjectSpec): Record<string, AnyPgColumn> {
  const blocked = new Set(["customFields", ...spec.privateFields ?? []]);
  return Object.fromEntries(Object.entries(getTableColumns(spec.table)).filter(([name]) => !blocked.has(name)));
}

export async function crmFields(db: Db, object: CrmObject) {
  const spec: ObjectSpec = CRM_OBJECTS[object];
  const columns = columnsFor(spec);
  const fields: { name: string; type: string; label: string; minRole: Role; column?: AnyPgColumn; customKey?: string }[] =
    Object.entries(columns).map(([name, column]) => ({ name, type: column.dataType, label: name, minRole: "Read-only", column }));
  if (!spec.customType && object !== "custom_object_records") return fields;
  const source = getTableColumns(spec.table);
  const [defs, discovered] = await Promise.all([
    db.select({ key: schema.customFieldDefs.key, fieldType: schema.customFieldDefs.fieldType, entityTypes: schema.customFieldDefs.entityTypes,
      label: schema.customFieldDefs.label, minRole: schema.customFieldDefs.minRole }).from(schema.customFieldDefs),
    db.selectDistinct({
      key: sql<string>`jsonb_object_keys(case when jsonb_typeof(${source.customFields}) = 'object' then ${source.customFields} else '{}'::jsonb end)`,
    }).from(spec.table).where(source.deletedAt ? sql`${source.deletedAt} is null` : undefined),
  ]);
  const definedKeys = new Set(spec.customType ? defs.map((def) => def.key) : []);
  for (const def of defs) {
    if (!spec.customType || !def.entityTypes.includes(spec.customType)) continue;
    fields.push({ name: "custom." + def.key, type: def.fieldType, label: def.label, minRole: z.enum(ROLES).parse(def.minRole ?? "Read-only"), customKey: def.key });
  }
  for (const { key } of discovered.sort((left, right) => left.key.localeCompare(right.key))) {
    if (definedKeys.has(key)) continue;
    fields.push({ name: "custom." + key, type: "json", label: key, minRole: "Read-only", customKey: key });
  }
  return fields;
}

export function mayReadObject(object: CrmObject, role: Role, access?: ObjectAccess) {
  return !needsMcpAccessReview(object, access) && atLeast(role, objectFloor(object)) && permits(role, access?.minRole ?? "Read-only");
}

export function mayReadField(field: { name: string; minRole: Role }, role: Role, access?: ObjectAccess) {
  const overrides = access?.fields;
  const minimum = overrides && Object.hasOwn(overrides, field.name) ? overrides[field.name] : "Read-only";
  return atLeast(role, field.minRole) && permits(role, minimum);
}

type Change = readonly [Mutation, ...CrmObject[]];
type ToolAccess = { reads?: CrmObject[]; changes?: Change[] };
const workflowRecordTypes: CrmObject[] = ["leads", "accounts", "contacts", "opportunities"];
const workflowEffects: Change[] = [
  ["editRole", "leads"],
  ["createRole", "tasks", "notifications"],
];
const crmToolAccess: Record<string, ToolAccess> = {
  create_custom_field: {}, // Workspace schema administration is separately restricted to admins.
  list_lead_research: { reads: ["leads", "interactions"] },
  save_lead_research: { reads: ["leads", "interactions"], changes: [["createRole", "interactions"]] },
  list_my_tasks: { reads: ["tasks", "leads", "opportunities"] },
  complete_my_task: { changes: [["editRole", "tasks"]] },
  create_follow_up_task: { reads: ["leads"], changes: [["createRole", "tasks"]] },
  list_my_opportunities: { reads: ["opportunities", "accounts", "opportunity_stages"] },
  get_lead_activity: { reads: ["interactions", "leads"] },
  list_calls: { reads: ["interactions", "leads", "contacts", "accounts"] },
  get_call_transcript: { reads: ["call_transcripts", "leads"] },
  list_lead_statuses: { reads: ["lead_statuses"] },
  list_disqualify_reasons: { reads: ["disqualify_reasons"] },
  find_leads: { reads: ["leads", "lead_statuses", "lead_sources", "users"] },
  list_lead_fields: { reads: ["leads"] },
  add_lead: { reads: ["lead_statuses"], changes: [["createRole", "leads", "lead_sources"]] },
  update_lead: { reads: ["lead_statuses", "lead_sources", "phone_suppressions"], changes: [["editRole", "leads"], ["createRole", "lead_sources", "phone_suppressions"]] },
  set_lead_status: { reads: ["lead_statuses", "workflow_rules"], changes: [["editRole", "leads"]] },
  disqualify_lead: { reads: ["disqualify_reasons", "lead_statuses"], changes: [["editRole", "leads"]] },
  reassign_leads: { reads: ["users"], changes: [["editRole", "leads"]] },
  delete_lead: { changes: [["deleteRole", "leads"]] },
  list_rules: { reads: ["workflow_rules", ...workflowRecordTypes] },
  create_rule: { reads: workflowRecordTypes, changes: [["createRole", "workflow_rules"], ...workflowEffects] },
  update_rule: { reads: workflowRecordTypes, changes: [["editRole", "workflow_rules"], ...workflowEffects] },
  delete_rule: { changes: [["deleteRole", "workflow_rules"]] },
  list_engine_sequences: { reads: ["sequences", "enrollments"] },
  get_engine_sequence: { reads: ["sequences", "sequence_steps", "outreach_messages"] },
  get_lead_engine_sequences: { reads: ["leads", "sequences", "enrollments"] },
  enroll_in_engine_sequence: { reads: ["leads", "sequences", "sequence_mailboxes", "suppressions"], changes: [["createRole", "enrollments"]] },
  stop_engine_enrollment: { changes: [["editRole", "enrollments"]] },
};

// Optional vendor tools use a conservative check across configured workspace restrictions.
// Their payloads can contain CRM data mirrored by the integration.
const vendorObjects = new Set<CrmObject>([
  "leads", "accounts", "contacts", "tasks", "interactions", "sequences", "sequence_steps",
  "sending_accounts", "sequence_mailboxes", "enrollments", "outreach_messages",
  "lead_statuses", "lead_sources", "users", "suppressions", "phone_suppressions",
]);
const vendorReadTools = new Set([
  "get_campaign_sequence", "get_lemlist_lead", "list_lemlist_tasks", "list_lemlist_inbox",
  "get_lemlist_conversation", "check_lemlist_unsubscribe", "search_lemlist_contacts",
  "get_lemlist_contact", "search_people_database", "get_enrichment", "list_signals",
  "list_message_templates", "get_lemlist_workspace", "list_campaigns", "get_campaign",
]);
const vendorMutations: Partial<Record<string, Mutation>> = {
  send_lemlist_message: "createRole", unsubscribe_in_lemlist: "createRole", add_lemlist_note: "createRole",
  enrich_person: "createRole", mark_signals: "editRole", pause_lemlist_lead: "editRole",
  resume_lemlist_lead: "editRole", set_lemlist_lead_interest: "editRole", create_lemlist_task: "createRole",
  complete_lemlist_task: "editRole", add_sequence_step: "createRole", update_sequence_step: "editRole",
  create_campaign: "createRole", duplicate_campaign: "createRole", rename_campaign: "editRole",
  start_campaign: "editRole", pause_campaign: "editRole",
};

export async function requireLegacyToolAccess(db: Db, role: Role, tool: string) {
  const policies = await loadObjectAccess(db);
  const requirements = Object.hasOwn(crmToolAccess, tool) ? crmToolAccess[tool] : undefined;
  const vendorMutation = Object.hasOwn(vendorMutations, tool) ? vendorMutations[tool] : undefined;
  if (!requirements && !vendorMutation && !vendorReadTools.has(tool)) {
    throw new Error("This MCP tool does not have an access policy.");
  }
  const changes = requirements?.changes ?? [];
  const changedObjects = changes.flatMap(([, ...objects]) => objects);
  const objects = requirements
    ? new Set([...requirements.reads ?? [], ...changedObjects])
    : new Set((Object.keys(policies) as CrmObject[]).filter((object) => vendorObjects.has(object)));
  for (const object of objects) {
    const access = policies[object];
    const actions = vendorMutation ? [vendorMutation] : changes
      .filter(([, ...objects]) => objects.includes(object))
      .map(([action]) => action);
    const blockedAction = actions.some((action) => {
      const minimum = mutationMinimum(access, action);
      return minimum && !permits(role, minimum);
    });
    if (needsMcpAccessReview(object, access) ||
      (access && (!permits(role, access.minRole) ||
        Object.values(access.fields).some((fieldRole) => !permits(role, fieldRole)))) ||
      blockedAction) {
      throw new Error(`This role has an MCP access restriction on ${object}. Use the permission-aware CRM object tools for available reads.`);
    }
  }
}

export function crmRecordScope(object: CrmObject, role: Role, userId: string): SQL[] {
  const spec: ObjectSpec = CRM_OBJECTS[object];
  const columns = getTableColumns(spec.table);
  const conditions: SQL[] = [];
  if (columns.deletedAt) conditions.push(sql`${columns.deletedAt} is null`);
  if (spec.ownerColumn && (spec.strictlyPersonal || !atLeast(role, "Manager"))) {
    conditions.push(eq(columns[spec.ownerColumn], userId));
  }
  return conditions;
}

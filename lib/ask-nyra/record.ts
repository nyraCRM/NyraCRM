import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { and, desc, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { customObjectRecords, interactions, leadStatuses, opportunityStages } from "@/lib/db/schema";
import type { ToolContext } from "@/lib/mcp/context";
import { CRM_OBJECTS, crmFields, crmRecordScope, loadObjectAccess, mayReadField, mayReadObject } from "@/lib/mcp/object-access";
import type { Role } from "@/lib/auth/config";

export const targetSchema = z.object({
  object: z.enum(["accounts", "contacts", "opportunities", "leads", "products", "commercial_documents", "agreements", "tasks", "sequences", "custom"]),
  id: z.string().uuid(),
}).strict();
export type Target = z.infer<typeof targetSchema>;
export type Source = { label: string; text: string };
type Db = ToolContext["db"];
type User = { id: string; role: Role };
const links = { accounts: "accountId", contacts: "contactId", opportunities: "opportunityId", leads: "leadId" } as const;

export function fieldSources(row: Record<string, unknown>): Source[] {
  return Object.entries(row).flatMap(([key, value]) => {
    if (value == null || value === "" || typeof value === "object" && !(value instanceof Date)) return [];
    const label = key.replace(/^custom\./, "").replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ");
    if (!label) return [];
    return [{ label: ["sku", "hq"].includes(label) ? label.toUpperCase() : label[0].toUpperCase() + label.slice(1), text: value instanceof Date ? value.toISOString() : String(value).slice(0, 1200) }];
  }).slice(0, 60);
}

async function readRecord(db: Db, user: User, { object, id }: Target): Promise<Source[]> {
  if (object === "custom") {
    // Custom record pages expose only the name to signed-in users.
    const t = customObjectRecords;
    const [record] = await db.select({ name: t.name }).from(t).where(and(eq(t.id, id), isNull(t.deletedAt)));
    return record ? fieldSources(record) : [];
  }
  const access = await loadObjectAccess(db);
  if (!mayReadObject(object, user.role, access[object])) return [];
  const fields = (await crmFields(db, object)).filter(f => mayReadField(f, user.role, access[object]));
  if (!fields.some(f => f.name === "id")) return [];
  const table = CRM_OBJECTS[object].table;
  const columns = getTableColumns(table);
  const customFields = "customFields" in columns ? columns.customFields : undefined;
  const selection = Object.fromEntries(fields.filter(f => !/^(id|createdBy|deletedAt|pdfUrl|documentUrl)$|Id$/.test(f.name)).map(f =>
    [f.name, f.column ?? sql`${customFields} -> ${f.customKey}`]));
  for (const [key, lookup, label] of [["stageId", "opportunity_stages", "stage"], ["statusId", "lead_statuses", "status"]] as const) {
    const ref = lookup === "lead_statuses" ? leadStatuses : opportunityStages;
    const field = fields.find(f => f.name === key);
    if (field?.column && mayReadObject(lookup, user.role, access[lookup]) &&
      mayReadField({ name: "label", minRole: "Read-only" }, user.role, access[lookup])) {
      selection[label] = sql`(select ${ref.label} from ${ref} where ${ref.id} = ${field.column})`;
    }
  }
  if (!Object.keys(selection).length) return [];
  const [record] = await db.select(selection).from(table).where(and(eq(table.id, id), ...crmRecordScope(object, user.role, user.id)));
  if (!record) return [];
  const sources = fieldSources(record);
  if (!(object in links) || !mayReadObject("interactions", user.role, access.interactions)) return sources;
  const link = links[object as keyof typeof links];
  const visible = (name: string) => mayReadField({ name, minRole: "Read-only" }, user.role, access.interactions);
  if (!visible(link)) return sources;
  const keys = (["kind", "occurredAt", "subject", "body"] as const).filter(visible);
  if (!keys.length) return sources;
  const rows = await db.select(Object.fromEntries(keys.map(k => [k, interactions[k]]))).from(interactions)
    .where(and(eq(interactions[link], id), ...crmRecordScope("interactions", user.role, user.id)))
    .orderBy(desc(interactions.occurredAt)).limit(12);
  for (const row of rows) {
    const text = [row.subject, row.body].filter(Boolean).join(" — ");
    if (text || row.kind) sources.push({ label: [row.kind || "Activity", row.occurredAt instanceof Date && row.occurredAt.toISOString().slice(0, 10)].filter(Boolean).join(" · "), text: text.slice(0, 1500) || String(row.kind) });
  }
  return sources;
}

// Bind identity and target before connecting. No tool argument can widen the scope.
export async function recordSources(db: Db, user: User, target: Target): Promise<Source[]> {
  const server = new McpServer({ name: "nyra-record", version: "1" });
  const client = new Client({ name: "ask-nyra", version: "1" });
  const [local, remote] = InMemoryTransport.createLinkedPair();
  server.registerTool("selected_record", { annotations: { readOnlyHint: true } }, async () => ({
    content: [{ type: "text", text: JSON.stringify(await readRecord(db, user, target)) }],
  }));
  try {
    await server.connect(remote);
    await client.connect(local);
    const result = await client.callTool({ name: "selected_record" });
    const item = z.array(z.object({ type: z.literal("text"), text: z.string() })).parse(result.content)[0];
    if (result.isError || !item) throw new Error("Record unavailable");
    return JSON.parse(item.text);
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
}

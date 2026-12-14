import { and, eq, getTableColumns, ilike, isNull, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Role } from "@/lib/auth/config";
import { customObjectRecords, customObjects } from "@/lib/db/schema";
import type { ToolContext } from "@/lib/mcp/context";
import { CRM_OBJECTS, crmRecordScope, loadObjectAccess, mayReadField, mayReadObject } from "@/lib/mcp/object-access";
import type { Target } from "./record";

export type Selection = Target & { name: string; detail?: string };
const searchKeys = {
  accounts: ["name", "domain"],
  contacts: ["firstName", "lastName", "email"],
  leads: ["firstName", "email"],
  opportunities: ["name"],
  products: ["name", "sku"],
  tasks: ["title"],
  agreements: ["title", "documentNumber"],
  sequences: ["name", "status"],
  commercial_documents: ["documentNumber", "status"],
} satisfies Record<Exclude<Target["object"], "custom">, string[]>;

// This picker runs for the signed-in user only. Search is never an MCP tool available to the model.
export async function searchRecords(db: ToolContext["db"], user: { id: string; role: Role }, query: string): Promise<Selection[]> {
  const access = await loadObjectAccess(db);
  const term = "%" + query.replace(/[\\%_]/g, "\\$&") + "%";
  const byId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(query);
  const limit = query ? 8 : 2;
  const groups = await Promise.all((Object.keys(searchKeys) as (keyof typeof searchKeys)[]).map(async object => {
    const policy = access[object];
    const visible = (name: string) => mayReadField({ name, minRole: "Read-only" }, user.role, policy);
    if (!mayReadObject(object, user.role, policy) || !visible("id")) return [];
    const table = CRM_OBJECTS[object].table;
    const columns: Record<string, AnyPgColumn> = getTableColumns(table);
    const keys = searchKeys[object].filter(visible);
    if (!keys.length) return [];
    const names = keys.filter(k => ["firstName","lastName","name","title","documentNumber"].includes(k));
    const detail = keys.find(k => !names.includes(k));
    const joined = (keys: string[]) => sql<string>`concat_ws(' ', ${sql.join(keys.map(k => columns[k]), sql`, `)})`;
    const rows = await db.select({ id: table.id, name: joined(names.length ? names : keys),
      detail: detail && names.length ? columns[detail] : sql`null` }).from(table)
      .where(and(...crmRecordScope(object, user.role, user.id), byId ? eq(table.id, query) : ilike(joined(keys), term)))
      .orderBy(joined(keys), table.id).limit(limit);
    return rows.map(r => ({ object, id: r.id, name: r.name || String(r.detail || r.id), detail: r.name && r.detail ? String(r.detail) : undefined }));
  }));
  const c = customObjectRecords;
  const custom = await db.select({ id: c.id, name: c.name, detail: customObjects.singularLabel }).from(c)
    .innerJoin(customObjects, eq(c.objectId, customObjects.id))
    .where(and(isNull(c.deletedAt), byId ? eq(c.id, query) : ilike(c.name, term))).orderBy(c.name, c.id).limit(limit);
  return [...groups.flat(), ...custom.map(r => ({ ...r, object: "custom" as const }))];
}

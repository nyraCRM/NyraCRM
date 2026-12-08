import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { and, asc, getTableColumns, isNull, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { ToolContext } from "./context";
import {
  CRM_OBJECTS, crmFields, crmRecordScope, loadObjectAccess, mayReadField, mayReadObject, objectNames,
  type CrmObject, type ObjectSpec,
} from "./object-access";

const object = z.enum(objectNames);
const read = { readOnlyHint: true };
const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }] });

export function registerObjectTools(server: McpServer, { db, actor }: ToolContext) {
  async function access() {
    const user = await actor();
    if (!user.id) throw new Error("Connect using an active CRM user.");
    return { user: { id: user.id, role: user.role }, policies: await loadObjectAccess(db) };
  }

  async function visibleFields(name: CrmObject) {
    const { user, policies } = await access();
    const policy = policies[name];
    if (!mayReadObject(name, user.role, policy)) throw new Error("Your role cannot read this CRM object.");
    const fields = (await crmFields(db, name)).filter((field) => mayReadField(field, user.role, policy));
    return { user, fields };
  }

  server.registerTool("list_crm_objects", {
    title: "List available CRM objects",
    description: "List business objects the current role may read. Use describe_crm_object to discover visible fields.",
    annotations: read,
  }, async () => {
    const { user, policies } = await access();
    return json({ objects: objectNames.filter((name) => mayReadObject(name, user.role, policies[name])) });
  });

  server.registerTool("describe_crm_object", {
    title: "Describe CRM object fields",
    description: "Discover fields available to the current role, including admin-defined custom fields. Use the field names to select or filter records.",
    inputSchema: { object },
    annotations: read,
  }, async ({ object }) => {
    const { fields } = await visibleFields(object);
    const names = new Set(fields.map((field) => field.name));
    return json({
      object,
      identity_fields: CRM_OBJECTS[object].key.filter((name) => names.has(name)),
      fields: fields.map(({ name, type, label }) => ({ name, type, label })),
    });
  });

  server.registerTool("list_crm_records", {
    title: "Read CRM records",
    description: "Read any available CRM object with role-filtered fields. Omit fields to return all visible fields. Use exact filters to follow relationship IDs or fetch a specific record. Pass next_offset for another page.",
    inputSchema: {
      object,
      fields: z.array(z.string()).min(1).max(500).optional(),
      filters: z.array(z.object({
        field: z.string(), equals: z.union([z.string(), z.number(), z.boolean(), z.null()]),
      })).max(12).optional(),
      limit: z.number().int().min(1).max(100).default(20),
      offset: z.number().int().min(0).max(100000).default(0),
    },
    annotations: read,
  }, async ({ object, fields: requested, filters, limit, offset }) => {
    const { user, fields } = await visibleFields(object);
    if (!fields.length) throw new Error("Your role has no readable fields on this object.");
    const spec: ObjectSpec = CRM_OBJECTS[object];
    const columns = getTableColumns(spec.table);
    const byName = new Map(fields.map((field) => [field.name, field]));
    const selectField = (name: string) => {
      const field = byName.get(name);
      if (!field) throw new Error(`Field "${name}" is unavailable. Use describe_crm_object.`);
      return field;
    };
    const selection: Record<string, AnyPgColumn | SQL> = Object.fromEntries(
      (requested ?? fields.map((field) => field.name)).map((name) => {
        const field = selectField(name);
        return [name, field.column ?? sql`${columns.customFields} -> ${field.customKey}`];
      }),
    );
    const conditions = crmRecordScope(object, user.role, user.id);
    for (const { field: name, equals } of filters ?? []) {
      const field = selectField(name);
      if (field.column) {
        conditions.push(equals === null ? isNull(field.column) : sql`${field.column}::text = ${String(equals)}`);
      } else {
        const value = sql`${columns.customFields} -> ${field.customKey}`;
        conditions.push(equals === null
          ? sql`(${value} is null or ${value} = 'null'::jsonb)`
          : sql`${value} = ${JSON.stringify(equals)}::jsonb`);
      }
    }
    const rows = await db.select(selection).from(spec.table).where(and(...conditions))
      .orderBy(...spec.key.map((name) => asc(columns[name]))).limit(limit + 1).offset(offset);
    return json({ object, records: rows.slice(0, limit), next_offset: rows.length > limit ? offset + limit : null });
  });
}

export function withLegacyAccessCheck(server: McpServer, check: (name: string) => Promise<void>): McpServer {
  return new Proxy(server, {
    get(target, property, receiver) {
      if (property !== "registerTool") return Reflect.get(target, property, receiver);
      return (name: string, config: unknown, run: (...args: unknown[]) => unknown) =>
        Reflect.apply(target.registerTool, target, [name, config, async (...args: unknown[]) => {
          await check(name);
          return run(...args);
        }]);
    },
  });
}

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ToolContext } from "./context";
import { objectNames } from "./object-access";
import { createObjectReader } from "./object-reader";

const object = z.enum(objectNames);
const read = { readOnlyHint: true };
const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }] });

export function registerObjectTools(server: McpServer, context: ToolContext) {
  const reader = createObjectReader(context);
  server.registerTool("list_crm_objects", {
    title: "List available CRM objects",
    description: "List business objects the current role may read. Use describe_crm_object to discover visible fields.",
    annotations: read,
  }, async () => json(await reader.listObjects()));

  server.registerTool("describe_crm_object", {
    title: "Describe CRM object fields",
    description: "Discover fields available to the current role, including admin-defined custom fields. Use the field names to select or filter records.",
    inputSchema: { object },
    annotations: read,
  }, async ({ object }) => json(await reader.describeObject(object)));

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
      offset: z.number().int().min(0).max(2147483647).default(0),
    },
    annotations: read,
  }, async (input) => json(await reader.listRecords(input)));

  server.registerTool("report_crm_counts", {
    title: "Count CRM records by field",
    description: "Count visible records grouped by one visible field. Use next_offset to fetch further groups.",
    inputSchema: { object, group_by: z.string().min(1), filters: z.array(z.object({ field: z.string(), equals: z.union([z.string(), z.number(), z.boolean(), z.null()]) })).max(12).optional(), offset: z.number().int().min(0).max(2147483647).default(0) },
    annotations: read,
  }, async ({ object, group_by, filters, offset }) => json(await reader.reportCounts(object, group_by, filters, offset)));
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

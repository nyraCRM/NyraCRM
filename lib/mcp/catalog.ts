/* The MCP tool reference, read off registerGtmTools itself rather than written by hand — so the
   docs page (/o/docs) can never drift from what /api/mcp actually serves. A stub server records
   each registerTool call; no handler runs and the db is never touched at registration time. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { registerGtmTools } from "./tools";
import type { McpScope } from "./keys";

export type ToolParam = { name: string; type: string; required: boolean; default?: unknown; description?: string };
export type ToolDoc = {
  name: string;
  title: string;
  description: string;
  kind: "read" | "write" | "destructive";
  readKey: boolean; // also available to a read-scoped key
  params: ToolParam[];
};

type Cfg = { title?: string; description?: string; inputSchema?: z.ZodRawShape; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

function record(scope: McpScope): Map<string, Cfg> {
  const tools = new Map<string, Cfg>();
  const stub = { registerTool: (name: string, cfg: Cfg) => void tools.set(name, cfg) };
  registerGtmTools(stub as unknown as McpServer, null as never, null, scope);
  return tools;
}

function typeLabel(p: Json): string {
  if (p.enum) return p.enum.join(" | ");
  if (p.anyOf) return p.anyOf.map(typeLabel).join(" | ");
  if (p.type === "array") return `${typeLabel(p.items ?? {})}[]`;
  if (p.type === "object") return p.properties ? `{ ${Object.keys(p.properties).join(", ")} }` : "object";
  if (p.format === "uuid") return "uuid";
  return p.type ?? "any";
}

export function mcpToolCatalog(): ToolDoc[] {
  const readNames = new Set(record("read").keys());
  return [...record("write")].map(([name, cfg]) => {
    const schema = z.toJSONSchema(z.object(cfg.inputSchema ?? {}), { io: "input", unrepresentable: "any" }) as Json;
    const required = new Set<string>(schema.required ?? []);
    const a = cfg.annotations ?? {};
    return {
      name,
      title: cfg.title ?? name,
      description: cfg.description ?? "",
      kind: a.readOnlyHint ? "read" : a.destructiveHint ? "destructive" : "write",
      readKey: readNames.has(name),
      params: Object.entries((schema.properties ?? {}) as Record<string, Json>).map(([pname, p]) => ({
        name: pname,
        type: typeLabel(p),
        required: required.has(pname),
        default: p.default,
        description: p.description,
      })),
    };
  });
}

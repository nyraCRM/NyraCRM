import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolContext } from "./context";
import { connectedIntegrations } from "@/lib/integrations/catalog";
import { registerLemlistReadTools, registerLemlistWriteTools } from "./lemlist-tools";

type Register = (server: McpServer, context: ToolContext) => void;
const tools: Record<string, { read: Register; write: Register }> = {
  lemlist: { read: registerLemlistReadTools, write: registerLemlistWriteTools },
};

export function registerIntegrationTools(server: McpServer, context: ToolContext, scope: "read" | "write") {
  for (const integration of connectedIntegrations()) tools[integration.id]?.[scope](server, context);
}

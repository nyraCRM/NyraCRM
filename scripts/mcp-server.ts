/* MCP server entrypoint — exposes GTMEngine's lead and workflow-rule tools (lib/mcp/tools.ts) to
   Claude over stdio, so leads can be added/moved/deleted and automation rules managed from chat.

   Run: npm run mcp   (needs the commonjs tsconfig — see scripts/tsconfig.scripts.json for why:
   lib/db/leads-write.ts reaches normalizePhone(), which silently fails under tsx's default ESM
   resolution, so every phone written here would be stored un-normalized.)

   Set MCP_ACTOR_EMAIL to an existing user's email so writes are attributed to them — without it
   created leads get `createdBy: null`, which this app treats as "system-created" and locks from
   inline editing in the UI. */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { getDb, hasDb } from "../lib/db/client";
import { registerGtmTools } from "../lib/mcp/tools";

// .env.local first (where this project keeps DATABASE_URL), then .env — the same precedence Next.js
// applies, since this process runs outside the Next runtime that normally loads them.
for (const f of [".env.local", ".env"]) {
  try {
    (process as unknown as { loadEnvFile?: (p?: string) => void }).loadEnvFile?.(f);
  } catch {
    /* absent — try the next one, then fall back to the ambient environment */
  }
}

async function main() {
  if (!hasDb()) throw new Error("DATABASE_URL is not set — the MCP server has no database to act on.");
  // Resolve the connection before serving rather than per-tool: an MCP client showing one failed
  // server is far easier to act on than thirteen tools that each fail on first use. getDb() raises
  // a named error for a malformed URL (lib/db/client.ts), so this fails fast and legibly.
  const db = getDb();
  const server = new McpServer({ name: "gtm-engine", version: "1.0.0" });
  registerGtmTools(server, db, process.env.MCP_ACTOR_EMAIL ?? null);
  await server.connect(new StdioServerTransport());
}

main().catch((err) => {
  console.error("[gtm-engine mcp] fatal:", err instanceof Error ? err.message : err);
  process.exit(1);
});

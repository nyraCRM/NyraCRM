/* Remote MCP endpoint — lets external agents (Notion Agent, Codex, Cursor, another Claude) drive
   the same lead and workflow-rule tools the local stdio server exposes (lib/mcp/tools.ts).

   Agents authenticate with an API key minted in Admin → Agents (`npm run mcp:key`), presented as
   `Authorization: Bearer gtm_…` or `X-API-Key: gtm_…` — both, because agent platforms differ on
   which they offer. The key resolves to a user (writes are attributed to them) and a scope; a
   read-scoped key never has the write tools registered at all, so an agent configured to run tools
   without approval cannot reach them. See lib/mcp/keys.ts.

   Auth is enforced here rather than by middleware: proxy.ts's matcher covers only /o and /d, so
   every route under /api authenticates itself — the same reason each cron route checks CRON_SECRET
   by hand.

   Stateless on purpose. Each request builds its own server and transport, because the registered
   tool set depends on the calling key's scope — there is no single long-lived server that could be
   shared across callers, and per-request construction is also what works on serverless. */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { getDb, hasDb } from "@/lib/db/client";
import { verifyMcpKey } from "@/lib/mcp/keys";
import { registerGtmTools } from "@/lib/mcp/tools";

export const runtime = "nodejs";
// A tool call can fan out into several queries (find_leads joins, a rule save sanitizes against
// field defs), and an agent may chain calls within one request. Same reasoning as the cron routes.
export const maxDuration = 60;

function presentedKey(req: Request): string {
  const auth = req.headers.get("authorization") ?? "";
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return (req.headers.get("x-api-key") ?? "").trim();
}

const unauthorized = () =>
  Response.json(
    { jsonrpc: "2.0", error: { code: -32001, message: "unauthorized: present a valid MCP API key" }, id: null },
    { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="gtm-engine"' } }
  );

async function handle(req: Request): Promise<Response> {
  if (!hasDb()) {
    return Response.json(
      { jsonrpc: "2.0", error: { code: -32603, message: "no database connected" }, id: null },
      { status: 503 }
    );
  }

  const raw = presentedKey(req);
  if (!raw) return unauthorized();

  const db = getDb();
  const key = await verifyMcpKey(db, raw);
  if (!key) return unauthorized();

  const server = new McpServer({ name: "gtm-engine", version: "1.0.0" });
  registerGtmTools(server, db, { userId: key.userId }, key.scope);

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless — see the header
    enableJsonResponse: true, // plain JSON responses rather than an SSE stream, which serverless can't hold open
  });

  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    await server.close();
  }
}

export const POST = handle;
// Streamable HTTP also probes GET (server-initiated stream) and DELETE (session teardown). Neither
// applies in stateless mode; the transport answers both correctly rather than 404ing the route.
export const GET = handle;
export const DELETE = handle;

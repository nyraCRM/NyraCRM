import { readFileSync, writeFileSync } from "node:fs";
import { CRM_FIELDS } from "../../lib/leads/field-mapping.ts";

const string = { type: "string" };
const integer = { type: "integer" };
const object = (properties, required = Object.keys(properties)) => ({ type: "object", properties, required });
const array = (items) => ({ type: "array", items });
const ref = (name) => ({ $ref: "#/components/schemas/" + name });
const json = (schema, example) => ({
  "application/json": { schema, ...(example === undefined ? {} : { example }) },
});
const response = (description, schema, example) => ({ description, content: json(schema, example) });
const body = (schema, example) => ({ required: true, content: json(schema, example) });
const ok = { const: true };
const mapping = { type: "object", additionalProperties: { type: ["string", "null"] } };
const diagnostics = { fields: mapping, ignored: array(string) };
const error = (description) => response(description, ref("LeadError"), { ok: false, message: description });
const rpcId = { type: ["string", "number", "null"] };
const rpcRequest = object({ jsonrpc: { const: "2.0" }, method: string, id: rpcId, params: { type: "object" } }, ["jsonrpc", "method"]);
const rpcResult = object({ jsonrpc: { const: "2.0" }, id: rpcId, result: {} });
const rpcError = object({ jsonrpc: { const: "2.0" }, id: rpcId, error: object({ code: integer, message: string, data: {} }, ["code", "message"]) });

const mcpPath = Object.fromEntries(["get", "post", "delete"].map((method) => [method, {
  summary: { get: "Probe the server stream", post: "Send an MCP message", delete: "Probe session termination" }[method],
  operationId: method + "Mcp",
  security: [{ McpBearer: [] }, { McpApiKey: [] }],
  ...(method === "post" ? {
    description: "Set Accept to application/json, text/event-stream and Content-Type to application/json. Use a Streamable HTTP MCP client for initialization and tool discovery.",
    requestBody: body(ref("McpRequest"), { jsonrpc: "2.0", id: 1, method: "tools/list" }),
  } : { description: "Nyra uses stateless HTTP with JSON responses." }),
  responses: {
    ...(method === "post" ? {
      200: response("Protocol result or error.", { oneOf: [ref("McpResult"), ref("McpError")] }),
      202: { description: "Accepted notification or response." },
      400: response("Malformed request or unsupported protocol version.", ref("McpError")),
      406: response("Required Accept media types missing.", ref("McpError")),
      415: response("Request must use application/json.", ref("McpError")),
    } : method === "get" ? {
      200: { description: "Event stream. Nyra closes the per-request transport after handling each request.", content: { "text/event-stream": { schema: string } } },
      406: response("Send Accept: text/event-stream.", ref("McpError")),
    } : { 200: { description: "The request transport was closed. There is no persistent session to delete." } }),
    ...(method === "post" ? {} : { 400: response("Unsupported protocol version.", ref("McpError")) }),
    401: response("Missing, revoked or invalid MCP key.", ref("McpError")),
    503: response("Database unavailable because it is unconfigured.", ref("McpError")),
  },
}]));

const leadFields = Object.fromEntries(CRM_FIELDS.map(({ key, label, synonyms }) => [
  synonyms[0], { type: "string", description: label, "x-nyra-field": key, "x-nyra-aliases": synonyms },
]));

const spec = {
  openapi: "3.1.0",
  info: { title: "Nyra Integration API", version: "1.0.0", description: "General-purpose inbound API and remote MCP transport. See the HTML route inventory for provider callbacks and internal operators." },
  servers: [{ url: "https://crm.example.com", description: "Replace with your Nyra deployment origin." }],
  paths: {
    "/api/webhooks/lead": {
      get: {
        summary: "Discover accepted lead fields", operationId: "describeLeadWebhook",
        responses: { 200: response("Field mappings and database configuration status.", object({
          ok, endpoint: string, db: { type: "boolean" }, fields: array(object({ field: string, required: { type: "boolean" }, accepts: array(string) })),
        })) },
      },
      post: {
        summary: "Import one lead", operationId: "importLeadWebhook",
        description: "Supply first name, last name and email using any recognized aliases. Configure a default lead source on the token or supply a source. Check the JSON ok field as well as HTTP status.",
        security: [{ LeadBearer: [] }, { LeadQueryToken: [] }],
        parameters: [{ name: "dryRun", in: "query", description: "Set to 1 to inspect the mapping without importing.", schema: string, example: "1" }],
        requestBody: body({ type: "object", properties: leadFields, additionalProperties: true }, {
          firstName: "Ada", lastName: "Chen", email: "ada@example.com", company: "Example Co",
        }),
        responses: {
          200: response("Imported, skipped, dry run, or acknowledged without processing. Inspect ok and result.", {
            oneOf: [
              object({ ok, source: string, ...diagnostics, dryRun: { const: true } }),
              object({ ok, source: string, ...diagnostics, result: object({
                imported: integer, skipped: integer, errors: array(object({ row: integer, reason: string })),
              }) }),
              ref("LeadError"),
            ],
          }, { ok: true, source: "Website", fields: { email: "email" }, ignored: [], result: { imported: 1, skipped: 0, errors: [] } }),
          400: error("Body must be one valid JSON object."),
          401: error("Token missing, invalid or revoked."),
          422: error("Required lead fields missing."),
        },
      },
    },
    "/api/mcp": mcpPath,
  },
  components: {
    securitySchemes: {
      LeadBearer: { type: "http", scheme: "bearer", description: "Admin-issued web-to-lead token (whl_)." },
      LeadQueryToken: { type: "apiKey", in: "query", name: "token", description: "Fallback for senders that cannot set request headers." },
      McpBearer: { type: "http", scheme: "bearer", description: "Admin-issued MCP key (gtm_)." },
      McpApiKey: { type: "apiKey", in: "header", name: "X-API-Key" },
    },
    schemas: {
      LeadError: object({ ok: { const: false }, message: string, hint: string, ...diagnostics }, ["ok", "message"]),
      McpRequest: rpcRequest, McpResult: rpcResult, McpError: rpcError,
    },
  },
};

for (const [path, operations] of Object.entries(spec.paths)) {
  const route = readFileSync(new URL("../.." + path.replace(/^\/api/, "/app/api") + "/route.ts", import.meta.url), "utf8");
  const methods = [...route.matchAll(/^export (?:(?:async )?function|const) (GET|POST|DELETE|PUT|PATCH|HEAD|OPTIONS)\b/gm)]
    .map((match) => match[1].toLowerCase()).sort();
  if (JSON.stringify(methods) !== JSON.stringify(Object.keys(operations).sort())) {
    throw new Error("OpenAPI methods differ from route exports for " + path);
  }
}

writeFileSync(new URL("./dist/openapi.json", import.meta.url), JSON.stringify(spec, null, 2) + "\n");

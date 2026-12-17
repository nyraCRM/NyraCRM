import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { ToolContext } from "@/lib/mcp/context";
import { users } from "@/lib/db/schema";
import { ROLES } from "@/lib/auth/constants";
import { verifyMcpKey } from "@/lib/mcp/keys";
import { objectNames } from "@/lib/mcp/object-access";
import { createObjectReader } from "@/lib/mcp/object-reader";

const object = z.enum(objectNames);
const query = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("objects") }).strict(),
  z.object({ operation: z.literal("describe"), object }).strict(),
  z.object({ operation: z.literal("records"), object, fields: z.array(z.string()).min(1).max(500).optional(),
    filters: z.array(z.object({ field: z.string(), equals: z.union([z.string(), z.number(), z.boolean(), z.null()]) }).strict()).max(12).optional(),
    limit: z.number().int().min(1).max(100).default(20), offset: z.number().int().min(0).max(2147483647).default(0) }).strict(),
  z.object({ operation: z.literal("count_by"), object, group_by: z.string().min(1), filters: z.array(z.object({ field: z.string(), equals: z.union([z.string(), z.number(), z.boolean(), z.null()]) }).strict()).max(12).optional(), offset: z.number().int().min(0).max(2147483647).default(0) }).strict(),
]);

export async function handleCrmQuery(request: Request, db: ToolContext["db"]) {
  const authorization = request.headers.get("authorization") ?? "";
  const key = authorization.toLowerCase().startsWith("bearer ") ? authorization.slice(7).trim() : (request.headers.get("x-api-key") ?? "").trim();
  const principal = key ? await verifyMcpKey(db, key) : null;
  if (!principal) return Response.json({ error: "Invalid API key." }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid JSON." }, { status: 400 }); }
  const parsed = query.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Invalid query.", details: parsed.error.flatten() }, { status: 400 });
  const actor = async () => {
    const [user] = await db.select({ id: users.id, role: users.role }).from(users).where(and(eq(users.id, principal.userId), eq(users.active, true))).limit(1);
    if (!user) throw new Error("Connect using an active CRM user.");
    return { id: user.id, role: z.enum(ROLES).parse(user.role) };
  };
  const reader = createObjectReader({ db, actor, actorId: async () => principal.userId });
  try {
    const input = parsed.data;
    const data = input.operation === "objects" ? await reader.listObjects()
      : input.operation === "describe" ? await reader.describeObject(input.object)
      : input.operation === "count_by" ? await reader.reportCounts(input.object, input.group_by, input.filters, input.offset)
      : await reader.listRecords(input);
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof Error && /cannot read|unavailable|no readable fields|active CRM user/.test(error.message)) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("CRM query failed");
    return Response.json({ error: "CRM query failed." }, { status: 500 });
  }
}

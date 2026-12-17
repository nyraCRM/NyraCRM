import { getDb, hasDb } from "@/lib/db/client";
import { handleCrmQuery } from "@/lib/mcp/http-query";

export const runtime = "nodejs";
export async function POST(request: Request) {
  if (!hasDb()) return Response.json({ error: "Database unavailable." }, { status: 503 });
  return handleCrmQuery(request, getDb());
}

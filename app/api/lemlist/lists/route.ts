/* CSV export of a lemlist contact or company list (Phase 7 of docs/lemlist-parity.md). Personal
   data, so Admin only; /api isn't covered by proxy.ts, so the role is checked here. */
import { getCurrentUser } from "@/lib/auth/dal";
import { atLeast } from "@/lib/auth/rbac";
import { lemlistConfigured } from "@/lib/lemlist/client";
import { exportList } from "@/lib/lemlist/crm";
import { lemlistMessage } from "@/lib/lemlist/campaigns";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const u = await getCurrentUser().catch(() => null);
  if (!u || !atLeast(u.role, "Admin")) return new Response("Admins only.", { status: 403 });
  if (!lemlistConfigured()) return new Response("Lemlist isn't connected.", { status: 503 });
  const url = new URL(req.url);
  const listId = url.searchParams.get("listId") ?? "";
  if (!/^clt_[A-Za-z0-9]+$/.test(listId)) return new Response("Pick a list.", { status: 400 });
  const entity = url.searchParams.get("entity") === "company" ? "company" : "contact";
  try {
    return new Response(await exportList(listId, entity), {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="lemlist-${entity}-list-${listId}.csv"` },
    });
  } catch (e) {
    return new Response(lemlistMessage(e), { status: 502 });
  }
}

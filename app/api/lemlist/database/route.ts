/* CSV export of a lemlist People/Companies database search (Phase 8 of docs/lemlist-parity.md) —
   up to 1000 rows. Bulk personal data, so Admin only; /api isn't covered by proxy.ts. */
import { getCurrentUser } from "@/lib/auth/dal";
import { atLeast } from "@/lib/auth/rbac";
import { lemlistConfigured } from "@/lib/lemlist/client";
import { exportDb, type DbFilter } from "@/lib/lemlist/prospecting";
import { lemlistMessage } from "@/lib/lemlist/campaigns";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const u = await getCurrentUser().catch(() => null);
  if (!u || !atLeast(u.role, "Admin")) return new Response("Admins only.", { status: 403 });
  if (!lemlistConfigured()) return new Response("Lemlist isn't connected.", { status: 503 });
  const url = new URL(req.url);
  const mode = url.searchParams.get("mode") === "companies" ? "companies" : "leads";
  let filters: DbFilter[];
  try {
    filters = JSON.parse(url.searchParams.get("filters") ?? "[]");
    if (!Array.isArray(filters)) throw new Error();
  } catch {
    return new Response("Bad filters.", { status: 400 });
  }
  try {
    return new Response(await exportDb(mode, filters), {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="lemlist-${mode}-search.csv"` },
    });
  } catch (e) {
    return new Response(lemlistMessage(e), { status: 502 });
  }
}

/* CSV export of lemlist's unsubscribe list (Phase 6 of docs/lemlist-parity.md). Personal data, so
   Admin only; /api isn't covered by proxy.ts, so the role is checked here. */
import { getCurrentUser } from "@/lib/auth/dal";
import { atLeast } from "@/lib/auth/rbac";
import { lemlistConfigured } from "@/lib/lemlist/client";
import { exportUnsubscribes } from "@/lib/lemlist/compliance";
import { lemlistMessage } from "@/lib/lemlist/campaigns";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const u = await getCurrentUser().catch(() => null);
  if (!u || !atLeast(u.role, "Admin")) return new Response("Admins only.", { status: 403 });
  if (!lemlistConfigured()) return new Response("Lemlist isn't connected.", { status: 503 });
  const kind = new URL(req.url).searchParams.get("kind") === "contacts" ? "contacts" : "variables";
  try {
    const csv = await exportUnsubscribes(kind);
    return new Response(csv, {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="lemlist-unsubscribed-${kind}.csv"` },
    });
  } catch (e) {
    return new Response(lemlistMessage(e), { status: 502 });
  }
}

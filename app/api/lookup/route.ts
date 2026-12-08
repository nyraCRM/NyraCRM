/* Resolves one record's id to its display label — backs LookupField.tsx's LookupValue (read-only
   display) and LookupPicker (showing the current selection). Same auth/db-guard shape as
   app/api/search/route.ts, but a single by-id lookup against one entity's table instead of a
   multi-entity ilike search. */
import { NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { getDb, hasDb } from "@/lib/db/client";
import { leads, accounts, contacts, opportunities } from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/auth/dal";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ label: null }, { status: 401 });

  const url = new URL(req.url);
  const entity = url.searchParams.get("entity");
  const id = url.searchParams.get("id");
  if (!entity || !id || !hasDb()) return NextResponse.json({ label: null });

  const db = getDb();

  if (entity === "lead") {
    const [row] = await db.select({ name: leads.firstName }).from(leads).where(and(eq(leads.id, id), isNull(leads.deletedAt))).limit(1);
    return NextResponse.json({ label: row?.name ?? null });
  }
  if (entity === "account") {
    const [row] = await db.select({ name: accounts.name }).from(accounts).where(eq(accounts.id, id)).limit(1);
    return NextResponse.json({ label: row?.name ?? null });
  }
  if (entity === "contact") {
    const [row] = await db
      .select({ firstName: contacts.firstName, lastName: contacts.lastName })
      .from(contacts)
      .where(eq(contacts.id, id))
      .limit(1);
    return NextResponse.json({ label: row ? [row.firstName, row.lastName].filter(Boolean).join(" ") : null });
  }
  if (entity === "opportunity") {
    const [row] = await db.select({ name: opportunities.name }).from(opportunities).where(eq(opportunities.id, id)).limit(1);
    return NextResponse.json({ label: row?.name ?? null });
  }

  return NextResponse.json({ label: null });
}

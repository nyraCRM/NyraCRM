/* Backs the "Search records" command palette (⌘K). Client-side search only ever indexed the
   static demo dataset (lib/crm-data.ts), so once the app moved to a real Postgres backend,
   searching for any real Lead/Account/Contact/Opportunity silently returned nothing. This queries
   the live DB by name/email across all four objects. */
import { NextResponse } from "next/server";
import { and, ilike, isNull, or } from "drizzle-orm";
import { getDb, hasDb } from "@/lib/db/client";
import { leads, accounts, contacts, opportunities } from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/auth/dal";

export const runtime = "nodejs";

type Item = { id: string; label: string; sub: string; href: string; icon: string; kind: string };

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ items: [] }, { status: 401 });

  const url = new URL(req.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  // M157 Phase 6 — LookupPicker scopes a search to the one object type its field targets, instead
  // of the command palette's default "search everything." Omitted = unchanged prior behavior.
  const entity = url.searchParams.get("entity");
  if (!q || !hasDb()) return NextResponse.json({ items: [] satisfies Item[] });

  const db = getDb();
  const term = `%${q}%`;

  const [leadRows, accountRows, contactRows, oppRows] = await Promise.all([
    !entity || entity === "lead"
      ? db.select({ id: leads.id, name: leads.firstName, email: leads.email })
          .from(leads)
          .where(and(isNull(leads.deletedAt), or(ilike(leads.firstName, term), ilike(leads.email, term))))
          .limit(6)
      : [],
    !entity || entity === "account"
      ? db.select({ id: accounts.id, name: accounts.name })
          .from(accounts)
          .where(ilike(accounts.name, term))
          .limit(6)
      : [],
    !entity || entity === "contact"
      ? db.select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName, email: contacts.email })
          .from(contacts)
          .where(or(ilike(contacts.firstName, term), ilike(contacts.lastName, term), ilike(contacts.email, term)))
          .limit(6)
      : [],
    !entity || entity === "opportunity"
      ? db.select({ id: opportunities.id, name: opportunities.name })
          .from(opportunities)
          .where(ilike(opportunities.name, term))
          .limit(6)
      : [],
  ]);

  const items: Item[] = [
    ...leadRows.map((r) => ({ id: r.id, label: r.name, sub: r.email ?? "Lead", href: `/o/leads/${r.id}`, icon: "users", kind: "Lead" })),
    ...accountRows.map((r) => ({ id: r.id, label: r.name, sub: "Account", href: `/d/accounts/${r.id}`, icon: "building", kind: "Account" })),
    ...contactRows.map((r) => ({
      id: r.id,
      label: [r.firstName, r.lastName].filter(Boolean).join(" "),
      sub: r.email ?? "Contact",
      href: `/d/contacts/${r.id}`,
      icon: "users",
      kind: "Contact",
    })),
    ...oppRows.map((r) => ({ id: r.id, label: r.name, sub: "Opportunity", href: `/d/opportunities/${r.id}`, icon: "handshake", kind: "Opportunity" })),
  ];

  return NextResponse.json({ items });
}

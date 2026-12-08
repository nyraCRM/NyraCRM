/* Finishes connecting LinkedIn: checks state + session, exchanges the code, stores the token encrypted. */
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/dal";
import { atLeast } from "@/lib/auth/rbac";
import { getDb, hasDb } from "@/lib/db/client";
import { linkedinAccounts } from "@/lib/db/schema";
import { logAudit } from "@/lib/audit";
import { exchangeLinkedinCode } from "@/lib/engine/content";
import { encryptSecret } from "@/lib/outreach/crypto";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const back = (q: string) => {
    const res = NextResponse.redirect(new URL(`/e/content?${q}`, url.origin));
    res.cookies.delete("li_oauth_state");
    return res;
  };
  const fail = (error: string) => back(`error=${encodeURIComponent(error)}`);

  const cookie = req.headers.get("cookie")?.split(";").map((c) => c.trim()).find((c) => c.startsWith("li_oauth_state="))?.slice("li_oauth_state=".length);
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  if (url.searchParams.get("error")) return fail("The connection was cancelled.");
  if (!code || !state || cookie !== state) return fail("The connection expired — try again.");

  const u = await getCurrentUser().catch(() => null);
  if (!u) return NextResponse.redirect(new URL("/login", url.origin));
  if (!atLeast(u.role, "Member")) return fail("Needs the Member role or above.");
  if (!hasDb()) return fail("No database connected.");

  try {
    const got = await exchangeLinkedinCode(code, url.origin);
    const values = { personUrn: got.personUrn, name: got.name, accessTokenEnc: encryptSecret(got.accessToken), expiresAt: got.expiresAt };
    const db = getDb();
    await db.insert(linkedinAccounts).values({ userId: u.id, ...values }).onConflictDoUpdate({ target: linkedinAccounts.userId, set: values });
    await logAudit(db, { actorId: u.id, action: "content.linkedin_connected", entityType: "content", summary: `Connected LinkedIn${got.name ? ` (${got.name})` : ""}` });
    return back("connected=1");
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Couldn't connect LinkedIn.");
  }
}

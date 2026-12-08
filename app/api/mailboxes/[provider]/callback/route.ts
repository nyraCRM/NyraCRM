/* Finishes connecting a mailbox: checks state + session, exchanges the code, stores the refresh
   token encrypted. A mailbox already connected by someone else can only be taken over by an Admin. */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getCurrentUser } from "@/lib/auth/dal";
import { atLeast } from "@/lib/auth/rbac";
import { getDb, hasDb } from "@/lib/db/client";
import { mailboxes } from "@/lib/db/schema";
import { logAudit } from "@/lib/audit";
import { isMailboxProvider, exchangeMailboxCode } from "@/lib/outreach/oauth";
import { encryptSecret } from "@/lib/outreach/crypto";

export const runtime = "nodejs";

export async function GET(req: Request, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  const url = new URL(req.url);
  const back = (q: string) => {
    const res = NextResponse.redirect(new URL(`/o/outreach/mailboxes?${q}`, url.origin));
    res.cookies.delete("mb_oauth_state");
    return res;
  };
  const fail = (error: string) => back(`error=${encodeURIComponent(error)}`);

  const cookie = req.headers.get("cookie")?.split(";").map((c) => c.trim()).find((c) => c.startsWith("mb_oauth_state="))?.slice("mb_oauth_state=".length);
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  if (url.searchParams.get("error")) return fail("The connection was cancelled.");
  if (!isMailboxProvider(provider) || !code || !state || cookie !== `${provider}.${state}`) return fail("The connection expired — try again.");

  const u = await getCurrentUser().catch(() => null);
  if (!u) return NextResponse.redirect(new URL("/login", url.origin));
  if (!atLeast(u.role, "Member")) return fail("Needs the Member role or above.");
  if (!hasDb()) return fail("No database connected.");

  try {
    const got = await exchangeMailboxCode(provider, code, url.origin);
    const db = getDb();
    const [existing] = await db.select().from(mailboxes).where(eq(mailboxes.email, got.email)).limit(1);
    if (existing && existing.userId !== u.id && !atLeast(u.role, "Admin")) return fail(`${got.email} is connected by someone else.`);
    const values = { userId: u.id, provider, displayName: got.name, refreshTokenEnc: encryptSecret(got.refreshToken), status: "connected", lastError: null };
    if (existing) {
      // A different provider means a different history cursor.
      await db.update(mailboxes).set({ ...values, ...(existing.provider !== provider ? { syncCursor: null } : {}) }).where(eq(mailboxes.id, existing.id));
    } else {
      await db.insert(mailboxes).values({ ...values, email: got.email });
    }
    await logAudit(db, { actorId: u.id, action: "outreach.mailbox_connected", entityType: "outreach", summary: `Connected mailbox ${got.email}`, meta: { provider } });
    return back(`connected=${encodeURIComponent(got.email)}`);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Couldn't connect the mailbox.");
  }
}

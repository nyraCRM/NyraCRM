/* Starts connecting the signed-in user's Gmail / Microsoft 365 mailbox to the outreach engine.
   /api is outside proxy.ts's auth, so the session is checked here. */
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/dal";
import { atLeast } from "@/lib/auth/rbac";
import { isMailboxProvider, mailboxProviderConfigured, consentUrl } from "@/lib/outreach/oauth";
import { tokenKeyConfigured } from "@/lib/outreach/crypto";

export const runtime = "nodejs";

export async function GET(req: Request, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  const origin = new URL(req.url).origin;
  const back = (error: string) => NextResponse.redirect(new URL(`/o/outreach/mailboxes?error=${encodeURIComponent(error)}`, origin));
  const u = await getCurrentUser().catch(() => null);
  if (!u) return NextResponse.redirect(new URL("/login", origin));
  if (!atLeast(u.role, "Member")) return back("Needs the Member role or above.");
  if (!isMailboxProvider(provider)) return back("Unknown mail provider.");
  if (!mailboxProviderConfigured(provider)) return back(`${provider === "google" ? "Google" : "Microsoft"} isn't set up — an admin needs to add its OAuth client.`);
  if (!tokenKeyConfigured()) return back("MAILBOX_TOKEN_KEY isn't set, so tokens can't be stored safely.");

  const state = crypto.randomUUID();
  const res = NextResponse.redirect(consentUrl(provider, origin, state));
  res.cookies.set("mb_oauth_state", `${provider}.${state}`, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 600 });
  return res;
}

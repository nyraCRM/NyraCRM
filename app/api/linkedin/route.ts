/* Starts connecting the signed-in member's LinkedIn for posting (lib/engine/content.ts).
   /api is outside proxy.ts's auth, so the session is checked here. */
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/dal";
import { atLeast } from "@/lib/auth/rbac";
import { linkedinConfigured, linkedinConsentUrl } from "@/lib/engine/content";
import { tokenKeyConfigured } from "@/lib/outreach/crypto";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const origin = new URL(req.url).origin;
  const back = (error: string) => NextResponse.redirect(new URL(`/e/content?error=${encodeURIComponent(error)}`, origin));
  const u = await getCurrentUser().catch(() => null);
  if (!u) return NextResponse.redirect(new URL("/login", origin));
  if (!atLeast(u.role, "Member")) return back("Needs the Member role or above.");
  if (!linkedinConfigured()) return back("LinkedIn isn't set up — an admin needs to add LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET.");
  if (!tokenKeyConfigured()) return back("MAILBOX_TOKEN_KEY isn't set, so the LinkedIn token can't be stored safely.");

  const state = crypto.randomUUID();
  const res = NextResponse.redirect(linkedinConsentUrl(origin, state));
  res.cookies.set("li_oauth_state", state, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 600 });
  return res;
}

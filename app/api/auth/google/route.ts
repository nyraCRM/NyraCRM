/* Start Google sign-in: set an anti-CSRF state cookie and redirect to Google's consent screen. */
import { NextResponse } from "next/server";
import { authEnabled } from "@/lib/auth/config";
import { googleConfigured, getGoogleAuthUrl } from "@/lib/auth/google";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const origin = new URL(req.url).origin;
  if (!authEnabled() || !googleConfigured()) {
    return NextResponse.redirect(new URL("/login?error=google", origin));
  }

  const state = crypto.randomUUID();
  const redirectUri = `${origin}/api/auth/google/callback`;
  const res = NextResponse.redirect(getGoogleAuthUrl(redirectUri, state));
  res.cookies.set("g_oauth_state", state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 600, // 10 minutes to complete the round-trip
  });
  return res;
}

/* Google OAuth callback: verify state, exchange the code, link the user, mint a session. */
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { authEnabled, SESSION_COOKIE, SESSION_TTL_SECONDS, type Role } from "@/lib/auth/config";
import { exchangeGoogleCode } from "@/lib/auth/google";
import { upsertGoogleUser, touchLastLogin } from "@/lib/auth/users";
import { encryptSession } from "@/lib/auth/jwt";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = url.origin;
  const fail = (error: string) => NextResponse.redirect(new URL(`/login?error=${error}`, origin));

  if (!authEnabled()) return NextResponse.redirect(new URL("/o/assistant", origin));

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieState = req.headers
    .get("cookie")
    ?.split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith("g_oauth_state="))
    ?.slice("g_oauth_state=".length);

  if (!code || !state || !cookieState || state !== cookieState) return fail("oauth");

  const profile = await exchangeGoogleCode(code, `${origin}/api/auth/google/callback`);
  if (!profile) return fail("oauth");

  const user = await upsertGoogleUser(getDb(), profile);
  if (!user) return fail("denied"); // valid Google account, but not an invited user

  const token = await encryptSession({
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role as Role,
  });
  await touchLastLogin(getDb(), user.id);

  const res = NextResponse.redirect(new URL("/login/welcome", origin));
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  res.cookies.delete("g_oauth_state");
  return res;
}

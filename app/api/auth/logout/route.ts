/* Logout: clear the session cookie and bounce to /login. POST so it's not triggerable by a GET. */
import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/auth/config";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const res = NextResponse.redirect(new URL("/login", new URL(req.url).origin), 303);
  res.cookies.delete(SESSION_COOKIE);
  return res;
}

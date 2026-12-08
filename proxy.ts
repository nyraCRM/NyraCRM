import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/auth/constants";
import { decryptSession } from "@/lib/auth/jwt";
import { findUserById } from "@/lib/auth/users";
import { getDb, hasDb } from "@/lib/db/client";

export async function proxy(request: NextRequest) {
  if (!hasDb()) return NextResponse.next();
  if (!process.env.SESSION_SECRET) {
    return new NextResponse("Workspace authentication is unavailable.", { status: 503 });
  }

  const { pathname } = request.nextUrl;
  const isLogin = pathname === "/login";
  const isAdminArea = pathname === "/admin" || pathname.startsWith("/admin/");
  const cookie = request.cookies.get(SESSION_COOKIE)?.value;
  const session = await decryptSession(cookie);
  if (session) {
    try {
      const user = await findUserById(getDb(), session.sub);
      if (user?.active) {
        if (isAdminArea && user.role !== "Admin") {
          return NextResponse.redirect(new URL("/o?forbidden=1", request.url));
        }
        return isLogin ? NextResponse.redirect(new URL("/o/assistant", request.url)) : NextResponse.next();
      }
    } catch {
      return new NextResponse("Workspace authentication is unavailable.", { status: 503 });
    }
  }

  const response = isLogin ? NextResponse.next() : NextResponse.redirect(new URL("/login", request.url));
  if (cookie) response.cookies.delete(SESSION_COOKIE);
  return response;
}

export const config = {
  matcher: ["/o", "/o/:path*", "/d", "/d/:path*", "/e", "/e/:path*", "/admin/:path*", "/login"],
};

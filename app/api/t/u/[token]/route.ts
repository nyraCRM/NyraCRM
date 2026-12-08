/* Unsubscribe. POST is RFC 8058 one-click (mail clients' "Unsubscribe" button, via the
   List-Unsubscribe header) and the confirm button on /u/[token]. GET only forwards to that page —
   link scanners fetch GET links, so a GET must never unsubscribe anyone. */
import { getDb, hasDb } from "@/lib/db/client";
import { unsubscribeByToken } from "@/lib/outreach/engine";
import { verifySignature } from "@/lib/outreach/crypto";

export const runtime = "nodejs";

const page = (req: Request, token: string, s: string, done = false) => new URL(`/u/${encodeURIComponent(token)}?s=${encodeURIComponent(s)}${done ? "&done=1" : ""}`, req.url);

export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  return Response.redirect(page(req, token, new URL(req.url).searchParams.get("s") ?? ""), 302);
}

export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const s = new URL(req.url).searchParams.get("s") ?? "";
  if (!verifySignature(`u:${token}`, s)) return new Response("This link isn't valid.", { status: 400 });
  if (!hasDb()) return new Response("Unavailable.", { status: 503 });
  await unsubscribeByToken(getDb(), token);
  return Response.redirect(page(req, token, s, true), 303);
}

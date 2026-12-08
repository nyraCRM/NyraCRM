/* Click redirect for engine emails. The target URL is signed together with the token, so this is
   never an open redirect: an unsigned or altered URL gets a 400, not a bounce to it. */
import { getDb, hasDb } from "@/lib/db/client";
import { recordClick } from "@/lib/outreach/engine";
import { verifySignature } from "@/lib/outreach/crypto";

export const runtime = "nodejs";

export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const q = new URL(req.url).searchParams;
  const target = q.get("u") ?? "";
  if (!/^https?:\/\//i.test(target) || !verifySignature(`c:${token}:${target}`, q.get("s") ?? "")) {
    return new Response("This link isn't valid.", { status: 400 });
  }
  if (hasDb()) await recordClick(getDb(), token, target).catch(() => {});
  return Response.redirect(target, 302);
}

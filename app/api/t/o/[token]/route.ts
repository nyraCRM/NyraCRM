/* Open pixel for engine emails (only embedded when the sequence tracks opens). Always returns the
   GIF, whatever happens, so a mail client never shows a broken image. */
import { getDb, hasDb } from "@/lib/db/client";
import { recordOpen } from "@/lib/outreach/engine";

export const runtime = "nodejs";
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const token = (await ctx.params).token.replace(/\.gif$/, "");
  if (hasDb()) await recordOpen(getDb(), token).catch(() => {});
  return new Response(GIF, { headers: { "Content-Type": "image/gif", "Cache-Control": "no-store, max-age=0" } });
}

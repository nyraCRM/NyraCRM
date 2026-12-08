/* The outreach engine's scheduler (docs/outreach-engine.md): reads new mail first (so a reply
   stops a sequence before its next step), then runs due steps. Needs to be called every 1–5
   minutes — Vercel Hobby crons are daily, so use Vercel Pro or an external cron with
   `Authorization: Bearer $CRON_SECRET`. Same auth/shape as app/api/cron/workflow-check. */
import { revalidatePath } from "next/cache";
import { getDb, hasDb } from "@/lib/db/client";
import { tick, syncMailboxes } from "@/lib/outreach/engine";
import { providerFor } from "@/lib/outreach/providers";
import { claudeClassifier } from "@/lib/outreach/triage";
import { smsSender } from "@/lib/outreach/sms";
import { publishDue } from "@/lib/engine/content";

export const runtime = "nodejs";
export const maxDuration = 60;

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(req: Request) {
  if (!authorized(req)) return Response.json({ ok: false, message: "unauthorized" }, { status: 401 });
  if (!hasDb()) return Response.json({ ok: false, message: "no database connected" });
  const db = getDb();
  // Engine → Content rides the same frequent tick: scheduled LinkedIn posts whose time has come.
  // Its own try, so a content failure never stops email (and vice versa).
  const content = await publishDue(db).catch((e: Error) => ({ error: e.message }));
  if (!("error" in content) && (content.posted || content.failed)) revalidatePath("/e/content");
  try {
    const inbox = await syncMailboxes(db, { mailProvider: providerFor, classifyReply: claudeClassifier() });
    const steps = await tick(db, { mailProvider: providerFor, sms: smsSender(), baseUrl: process.env.OUTREACH_BASE_URL || new URL(req.url).origin });
    if (steps.claimed || inbox.matched) revalidatePath("/o/outreach");
    return Response.json({ ok: true, inbox, steps, content });
  } catch (err) {
    return Response.json({ ok: false, message: (err as Error).message }, { status: 502 });
  }
}

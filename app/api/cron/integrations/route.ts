import { revalidatePath } from "next/cache";
import { getDb, hasDb } from "@/lib/db/client";
import { connectedIntegrations } from "@/lib/integrations/catalog";

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ ok: false }, { status: 401 });
  }
  const jobs = connectedIntegrations().filter((integration) => integration.poll);
  if (!jobs.length) return Response.json({ ok: true, synced: [] });
  if (!hasDb()) return Response.json({ ok: false, message: "No database connected" }, { status: 503 });

  const failed: string[] = [];
  const synced: string[] = [];
  for (const job of jobs) {
    try {
      for (const path of await job.poll!(getDb())) revalidatePath(path);
      synced.push(job.id);
    } catch (error) {
      console.error(`Integration poll failed for ${job.id}`, error);
      failed.push(job.id);
    }
  }
  return Response.json({ ok: !failed.length, synced, failed }, { status: failed.length ? 502 : 200 });
}

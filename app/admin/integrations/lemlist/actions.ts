"use server";
/* Admin → Integrations → Lemlist actions (Phase 1 of docs/lemlist-parity.md). LinkedIn limits change how much
   a sender sends, so they need Manager; webhook changes are integration settings, so Admin. */
import { headers } from "next/headers";
import { runLemlist, type Result } from "@/lib/lemlist/guard";
import { updateLinkedinLimits, addHook, deleteHook, listHooks, type LinkedinLimits, OUR_HOOK_PATH } from "@/lib/lemlist/team";

const PATHS = ["/admin/integrations/lemlist"];

export async function saveLinkedinLimits(userId: string, limits: LinkedinLimits): Promise<Result<{ warning: string | null }>> {
  return runLemlist(
    "Manager",
    { action: "lemlist.linkedin_limits", summary: `Changed LinkedIn limits for ${userId}`, meta: { lemlistUserId: userId, limits } },
    PATHS,
    () => updateLinkedinLimits(userId, limits)
  );
}

/** Points lemlist at this deployment's /api/webhooks/lemlist for every event. The URL — which
 *  carries LEMLIST_WEBHOOK_SECRET as ?token= — is built here on the server and never sent to the
 *  browser. A hook already registered for that URL counts as success. */
export async function subscribeAllEvents(): Promise<Result<{ alreadyExisted: boolean }>> {
  const secret = process.env.LEMLIST_WEBHOOK_SECRET;
  if (!secret) return { ok: false, error: "LEMLIST_WEBHOOK_SECRET isn't set on this deployment, so lemlist couldn't authenticate to us. Set it first." };
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!host || /^(localhost|127\.|\[::1\])/.test(host)) return { ok: false, error: "Run this from the deployed app — lemlist can't reach a local address." };
  const url = `${h.get("x-forwarded-proto") ?? "https"}://${host}${OUR_HOOK_PATH}?token=${encodeURIComponent(secret)}`;
  return runLemlist("Admin", { action: "lemlist.webhook_added", summary: "Subscribed this CRM to every lemlist event", meta: { host } }, PATHS, async () => {
    const r = await addHook(url);
    return { alreadyExisted: r.alreadyExisted };
  });
}

export async function removeWebhook(id: string): Promise<Result> {
  return runLemlist("Admin", { action: "lemlist.webhook_deleted", summary: `Deleted lemlist webhook ${id}`, meta: { hookId: id } }, PATHS, async () => {
    const hook = (await listHooks()).find((x) => x.id === id);
    if (!hook) throw new Error("That webhook no longer exists in lemlist.");
    if (hook.ours) throw new Error("That's this CRM's own webhook — deleting it would stop replies, unsubscribes and activity from arriving.");
    await deleteHook(id);
    return null;
  });
}

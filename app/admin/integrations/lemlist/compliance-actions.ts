"use server";
/* Compliance + deliverability actions (Phase 6 of docs/lemlist-parity.md). Roles per
   lib/lemlist/guard.ts: unsubscribing someone, changing lemwarm (it changes what mailboxes send)
   and alert rules need Manager; re-subscribing someone, clearing a contact's do-not-contact and
   deleting alerts need Admin; syncing sender pictures is a Member edit. */
import { runLemlist, type Result } from "@/lib/lemlist/guard";
import * as C from "@/lib/lemlist/compliance";

const UNSUBS = ["/admin/integrations/lemlist/unsubscribes"];
const DELIV = ["/admin/integrations/lemlist/deliverability"];
const a = (action: string, summary: string, meta: Record<string, unknown> = {}) => ({ action, entityType: "lemlist", summary, meta });

export async function lookupValue(value: string): Promise<Result<C.UnsubVariable | null>> {
  return runLemlist("Read-only", null, [], () => C.lookupUnsubscribed(value.trim()));
}

export async function unsubscribeValues(raw: string): Promise<Result<{ count: number }>> {
  const values = raw.split(/[\n,;]+/).map((v) => v.trim()).filter(Boolean);
  return runLemlist("Manager", a("lemlist.unsubscribed", `Added ${values.length} value(s) to lemlist's unsubscribe list`, { count: values.length }), UNSUBS, async () => ({
    count: values.length === 1 ? (await C.unsubscribeValue(values[0]), 1) : await C.unsubscribeMany(values),
  }));
}

export async function resubscribeValue(value: string): Promise<Result> {
  return runLemlist("Admin", a("lemlist.resubscribed", `Removed ${value} from lemlist's unsubscribe list`, { value }), UNSUBS, async () => {
    const rec = await C.lookupUnsubscribed(value);
    if (rec && C.PROTECTED_SOURCES.has(String(rec.source))) throw new Error(`${value} unsubscribed themselves (or it was flagged as abuse) — lemlist won't re-subscribe it, and neither should we.`);
    await C.resubscribeValue(value);
    return null;
  });
}

export async function loadContactDnc(contactId: string): Promise<Result<boolean>> {
  return runLemlist("Read-only", null, [], () => C.contactDoNotContact(contactId));
}

export async function setContactDnc(contactId: string, dnc: boolean): Promise<Result> {
  return runLemlist(dnc ? "Manager" : "Admin", a(dnc ? "lemlist.contact_dnc" : "lemlist.contact_dnc_cleared", `${dnc ? "Marked" : "Cleared"} do-not-contact on lemlist contact ${contactId}`, { contactId }), [], async () => (await C.setContactDoNotContact(contactId, dnc), null));
}

export async function setLemwarm(mailboxId: string, running: boolean): Promise<Result> {
  return runLemlist("Manager", a(running ? "lemlist.lemwarm_started" : "lemlist.lemwarm_paused", `${running ? "Started" : "Paused"} lemwarm on mailbox ${mailboxId}`, { mailboxId }), DELIV, async () => (await C.setLemwarmRunning(mailboxId, running), null));
}

export async function saveLemwarm(mailboxId: string, p: C.LemwarmPatch): Promise<Result> {
  return runLemlist("Manager", a("lemlist.lemwarm_settings", `Changed lemwarm settings on mailbox ${mailboxId}`, { mailboxId, p }), DELIV, async () => (await C.updateLemwarm(mailboxId, p), null));
}

export async function addAlert(alert: C.NewAlert): Promise<Result> {
  return runLemlist("Manager", a("lemlist.alert_created", `Created a ${alert.severity} ${alert.metric} alert`, { alert }), DELIV, async () => (await C.createAlert(alert), null));
}

export async function saveAlert(id: string, p: Parameters<typeof C.updateAlert>[1]): Promise<Result> {
  return runLemlist("Manager", a("lemlist.alert_updated", `Updated deliverability alert ${id}`, { id, p }), DELIV, async () => (await C.updateAlert(id, p), null));
}

export async function removeAlert(id: string): Promise<Result> {
  return runLemlist("Admin", a("lemlist.alert_deleted", `Deleted deliverability alert ${id}`, { id }), DELIV, async () => (await C.deleteAlert(id), null));
}

export async function syncPictures(opts: { userId?: string; mailboxId?: string; all?: boolean }): Promise<Result<{ enqueued: number }>> {
  return runLemlist("Member", a("lemlist.pictures_synced", "Pushed sender pictures to mailboxes", opts), DELIV, async () => ({ enqueued: await C.syncSenderPictures(opts) }));
}

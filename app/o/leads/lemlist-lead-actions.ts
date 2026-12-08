"use server";
/* Lead ↔ lemlist actions (Phase 4 of docs/lemlist-parity.md): one person's enrolments, their
   lemlist tasks, and the per-enrolment controls. Roles per lib/lemlist/guard.ts — pausing only
   stops sends, so Member; resuming, launching, removing from a campaign and skipping a step start
   or stop real sending, so Manager; deleting the lemlist lead outright is Admin. */
import { hasDb, getDb } from "@/lib/db/client";
import { listLinkedLemlistCampaignIds } from "@/lib/db/linked-lemlist-campaigns";
import { runLemlist, type Result } from "@/lib/lemlist/guard";
import * as L from "@/lib/lemlist/leads";
import { getCampaignSequences, type Step } from "@/lib/lemlist/sequences";
import { listTeamSenders } from "@/lib/lemlist/team";

const audit = (action: string, summary: string, meta: Record<string, unknown>) => ({ action, entityType: "lemlist_lead", summary, meta });

export type LemlistLeadView = { memberships: L.Membership[]; tasks: L.LemlistTask[]; team: { userId: string; name: string }[] };

export async function loadLemlistLead(email: string): Promise<Result<LemlistLeadView>> {
  return runLemlist("Read-only", null, [], async () => {
    const linked = hasDb() ? await listLinkedLemlistCampaignIds(getDb()) : new Set<string>();
    if (!linked.size) return { memberships: [], tasks: [], team: [] };

    const [results, team] = await Promise.all([L.getMemberships(email), listTeamSenders().catch(() => [])]);
    const memberships = results.filter((membership) => membership.campaignId && linked.has(membership.campaignId));
    const tasks = memberships.length
      ? (await Promise.all(memberships.map((m) => L.searchTasks({ leadId: m.leadId, limit: 20 }).then((r) => r.tasks).catch(() => [])))).flat()
      : [];
    return { memberships, tasks, team: team.map((t) => ({ userId: t.userId, name: t.name })) };
  });
}

/** Message steps of a campaign, for picking which one to personalise or skip. */
export async function loadCampaignSteps(campaignId: string): Promise<Result<Step[]>> {
  return runLemlist("Read-only", null, [], async () => {
    const linked = hasDb() ? await listLinkedLemlistCampaignIds(getDb()) : new Set<string>();
    if (!linked.has(campaignId)) throw new Error("This campaign has no linked CRM records.");
    return Object.values(await getCampaignSequences(campaignId)).flatMap((sequence) => sequence.steps);
  });
}

export async function pauseEnrolment(leadId: string, campaignId: string): Promise<Result> {
  return runLemlist("Member", audit("lemlist.lead_paused", `Paused lemlist lead ${leadId}`, { leadId, campaignId }), [], async () => (await L.pauseLead(leadId, campaignId), null));
}

export async function resumeEnrolment(leadId: string): Promise<Result> {
  return runLemlist("Manager", audit("lemlist.lead_resumed", `Resumed lemlist lead ${leadId}`, { leadId }), [], async () => (await L.resumeLead(leadId), null));
}

export async function launchEnrolment(leadId: string): Promise<Result<{ launched: number }>> {
  return runLemlist("Manager", audit("lemlist.lead_launched", `Launched lemlist lead ${leadId}`, { leadId }), [], () => L.launchLead(leadId));
}

export async function setEnrolmentInterest(campaignId: string, leadId: string, interested: boolean): Promise<Result> {
  return runLemlist(
    "Member",
    audit("lemlist.lead_interest", `Marked lemlist lead ${leadId} ${interested ? "interested" : "not interested"}`, { leadId, campaignId }),
    [],
    async () => (await L.setInterest(campaignId, leadId, interested), null)
  );
}

export async function removeEnrolment(campaignId: string, leadId: string, hardDelete: boolean): Promise<Result> {
  return runLemlist(
    hardDelete ? "Admin" : "Manager",
    audit(hardDelete ? "lemlist.lead_deleted" : "lemlist.lead_unsubscribed", `${hardDelete ? "Deleted" : "Unsubscribed"} lemlist lead ${leadId} from campaign ${campaignId}`, { leadId, campaignId }),
    [],
    async () => (await L.removeFromCampaign(campaignId, leadId, hardDelete), null)
  );
}

export async function saveEnrolmentFields(campaignId: string, leadId: string, fields: L.LeadFields): Promise<Result> {
  return runLemlist("Member", audit("lemlist.lead_updated", `Updated lemlist lead ${leadId}`, { leadId, campaignId, fields }), [], async () => (await L.updateLeadInCampaign(campaignId, leadId, fields), null));
}

/** Writes variables: names the lead already has are updated, new names are added. */
export async function saveLeadVariables(leadId: string, existing: string[], vars: Record<string, string>): Promise<Result<{ warnings: string[] }>> {
  return runLemlist("Member", audit("lemlist.lead_variables", `Set variables on lemlist lead ${leadId}`, { leadId, names: Object.keys(vars) }), [], async () => {
    const has = new Set(existing);
    const update = Object.fromEntries(Object.entries(vars).filter(([k]) => has.has(k)));
    const add = Object.fromEntries(Object.entries(vars).filter(([k]) => !has.has(k)));
    const warnings: string[] = [];
    if (Object.keys(update).length) warnings.push(...(await L.setLeadVariables(leadId, update, "update")).warnings);
    if (Object.keys(add).length) warnings.push(...(await L.setLeadVariables(leadId, add, "add")).warnings);
    return { warnings };
  });
}

export async function eraseLeadVariable(leadId: string, name: string): Promise<Result> {
  return runLemlist("Member", audit("lemlist.lead_variable_erased", `Erased ${name} on lemlist lead ${leadId}`, { leadId, name }), [], async () => (await L.eraseLeadVariables(leadId, [name]), null));
}

export async function personalizeForLead(campaignId: string, leadId: string, stepId: string, p: L.Personalization): Promise<Result> {
  return runLemlist("Member", audit("lemlist.step_personalized", `Personalised step ${stepId} for lemlist lead ${leadId}`, { leadId, campaignId, stepId }), [], async () => (await L.personalizeStep(campaignId, leadId, stepId, p), null));
}

export async function resetForLead(campaignId: string, leadId: string, stepId: string): Promise<Result> {
  return runLemlist("Member", audit("lemlist.step_personalization_reset", `Reset step ${stepId} for lemlist lead ${leadId}`, { leadId, campaignId, stepId }), [], async () => (await L.resetPersonalization(campaignId, leadId, stepId), null));
}

export async function skipStepForLead(campaignId: string, leadId: string, stepId: string): Promise<Result<{ skipped: number; notFound: string[] }>> {
  return runLemlist("Manager", audit("lemlist.step_skipped_for_lead", `Skipped step ${stepId} for lemlist lead ${leadId}`, { leadId, campaignId, stepId }), [], () => L.skipStepForLeads(campaignId, stepId, [leadId]));
}

/* ---------------------------------------------------------------- tasks */

export async function createLemlistTask(t: L.NewTask): Promise<Result<{ id: string }>> {
  return runLemlist("Member", audit("lemlist.task_created", `Created a lemlist ${t.type} task`, { recordId: t.recordId, assignedTo: t.assignedTo }), ["/o/tasks/lemlist"], () => L.createTask(t));
}

export async function updateLemlistTask(id: string, patch: Parameters<typeof L.updateTask>[1]): Promise<Result> {
  return runLemlist(
    "Member",
    audit(patch.done ? "lemlist.task_done" : "lemlist.task_updated", `${patch.done ? "Completed" : "Updated"} lemlist task ${id}`, { taskId: id, patch }),
    ["/o/tasks/lemlist"],
    async () => (await L.updateTask(id, patch), null)
  );
}

export async function ignoreLemlistTask(id: string): Promise<Result> {
  return runLemlist("Member", audit("lemlist.task_ignored", `Ignored lemlist task ${id}`, { taskId: id }), ["/o/tasks/lemlist"], async () => (await L.ignoreTasks([id]), null));
}

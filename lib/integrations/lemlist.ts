import { eq } from "drizzle-orm";
import { leads } from "@/lib/db/schema";
import { lemlistConfigured, pauseLead } from "@/lib/lemlist/client";
import { unsubscribeMany } from "@/lib/lemlist/compliance";
import { pushCallOutcomeToLemlist } from "@/lib/lemlist/pushback";
import type { Integration } from "./catalog";

export const lemlistIntegration: Integration = {
  id: "lemlist",
  name: "Lemlist",
  vendor: "Lemlist",
  description: "Campaigns, contacts, replies and call tasks",
  settingsHref: "/admin/integrations/lemlist",
  connected: lemlistConfigured,
  pages: [
    { href: "/o/prospect", label: "Prospect" },
    { href: "/o/signals", label: "Signals" },
    { href: "/o/lemlist", label: "Contacts" },
    { href: "/o/tasks/lemlist", label: "Tasks" },
  ],
  campaignFor: (lead) => lead.lemlistCampaignId,
  suppress: unsubscribeMany,
  callOutcome: pushCallOutcomeToLemlist,
  async pauseOutreach(db, id) {
    const [lead] = await db.select({ email: leads.email, campaignId: leads.lemlistCampaignId })
      .from(leads).where(eq(leads.id, id)).limit(1);
    if (lead?.email && lead.campaignId) await pauseLead(lead.campaignId, lead.email);
  },
  async poll(db) {
    const { runLemlistPoll } = await import("@/lib/lemlist/poll");
    const result = await runLemlistPoll(db);
    const paths = result.inserted || result.disqualifiedForEndedCadence ? ["/o", "/o/leads"] : [];
    return paths.concat(result.disqualifiedLeadIds.map((id) => `/o/leads/${id}`));
  },
};

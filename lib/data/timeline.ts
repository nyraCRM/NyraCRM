/* Shared shape for the Timeline card on Lead/Opportunity/Account/Contact detail pages — was
   defined and mapped identically (4 copies) in lib/data/leads.ts and lib/data/deals.ts. */
import type { Interaction } from "@/lib/db/schema";
import { fmtDateTime } from "@/lib/format-date";

export type TimelineItem = {
  id: string;
  type: string;
  title: string;
  date: string;
  text: string;
  contactName: string;
  /** Only a manually-logged entry (the Log Activity button, or the dialer drawer) can be edited/
   *  deleted — a lemlist- or dialer-synced entry reflects an external system's state and would
   *  just drift back out of sync (or get re-created) on the next sync. */
  editable: boolean;
  /** Raw fields for the edit form — the display fields above are already formatted/defaulted for
   *  read-only rendering (e.g. `title` falls back to the interaction kind when there's no
   *  subject), which isn't what an edit form's inputs should default to. */
  subjectRaw: string | null;
  occurredAtRaw: string; // ISO — date input defaultValue
  direction: "inbound" | "outbound";
};

/** Demo-mode timeline items are never editable — there's no database to write the edit to. */
export function demoTimelineItem(i: { id: string; type: string; title: string; date: string; text: string }, contactName: string): TimelineItem {
  return {
    id: i.id,
    type: i.type,
    title: i.title,
    date: i.date,
    text: i.text,
    contactName,
    editable: false,
    subjectRaw: null,
    // Seed dates are day-only ("14 Jul") against the fixed 2026 demo year the rest of the seed
    // data assumes (see msas' "1 Jul 2026" effective date) — was `new Date()` (i.e. "now"),
    // which collapsed every demo opportunity's activity dots onto the same instant.
    occurredAtRaw: new Date(`${i.date} 2026`).toISOString(),
    direction: "outbound",
  };
}

export function mapInteractionToTimelineItem(i: Interaction, contactName: string): TimelineItem {
  return {
    id: i.id,
    type: i.kind === "meeting" ? "meeting" : i.channel === "call" ? "call" : i.channel === "email" ? "email" : i.channel === "sms" ? "sms" : "note",
    title: i.subject ?? i.kind,
    date: fmtDateTime(i.occurredAt),
    text: i.body ?? "",
    contactName,
    editable: i.source === "manual",
    subjectRaw: i.subject,
    occurredAtRaw: new Date(i.occurredAt).toISOString(),
    direction: i.direction === "inbound" ? "inbound" : "outbound",
  };
}

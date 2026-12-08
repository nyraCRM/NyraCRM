"use client";
import EnrollInSequenceModal from "../EnrollInSequenceModal";

const enrollmentActions: Record<string, typeof EnrollInSequenceModal> = { lemlist: EnrollInSequenceModal };

export function BulkEnrollment({ integrations, leadIds, disabled }: { integrations: string[]; leadIds: string[]; disabled: boolean }) {
  return integrations.map((id) => {
    const Action = enrollmentActions[id];
    return Action ? <Action key={id} leadIds={leadIds} disabled={disabled} /> : null;
  });
}

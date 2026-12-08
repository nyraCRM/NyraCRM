import { Mark } from "@/components/crm/icons";

/* Next's route-segment loading UI — shown while a page (most are `force-dynamic`) fetches on the
   server. "working" is the mark's own vocabulary for an ongoing process (see icons.tsx's Mark
   doc comment / brand book §6) — not "thinking" (evaluating a query) or "speaking" (a response). */
export default function Loading() {
  return (
    <div className="loadingscreen">
      <Mark state="working" />
      <span className="loadingscreen-label">Loading</span>
    </div>
  );
}

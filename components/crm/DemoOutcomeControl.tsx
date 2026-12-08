"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setDemoOutcome } from "@/app/o/leads/actions";
import { DEMO_OUTCOMES, RESCHEDULE_OUTCOMES, type DemoOutcome } from "@/lib/leads/demo-outcome";
import { type DisqualifyReasonOption } from "@/lib/db/disqualify-reasons";
import { FieldInput, type FieldCfg } from "./FieldInput";
import { EditPencil } from "./EditPencil";
import { Select } from "./Select";
import CustomFieldsCard from "./CustomFieldsCard";
import type { FieldDef } from "./CustomFieldInputs";

type BubbleResult = { ok: true; message?: string } | { ok: false; error: string };

export default function DemoOutcomeControl({
  leadId,
  currentOutcome,
  currentCategory,
  currentReason,
  currentCompetitor,
  disqualifyReasons,
  firstActivityDisplay,
  demoDateDisplay,
  productType,
  progressionFields,
  extraProgressionFieldDefs,
  customFields,
  onSaveProgression,
  locked,
  editable = true,
}: {
  leadId: string;
  currentOutcome: string | null;
  currentCategory: string | null;
  currentReason: string | null;
  currentCompetitor: string | null;
  /** M146 — admin-editable (Admin → Pipeline), replacing the old hardcoded DISQUALIFY_REASONS
   *  array. Fetched server-side (app/o/leads/[id]/page.tsx) since it now lives in the DB. */
  disqualifyReasons: DisqualifyReasonOption[];
  /** Pre-formatted (date + time) — formatting stays server-side, this component just displays. */
  firstActivityDisplay: string;
  demoDateDisplay: string;
  productType: string | null;
  /** Demo Date + Product Type's own inline editor — First Activity stays pure read-only (it's
   *  computed from the timeline, not a stored field, so there's nothing to edit). See
   *  components/crm/EditableCard.tsx for what `locked`/`editable` mean; this card has its own
   *  Outcome form already, so it gets a second, smaller edit toggle rather than being wrapped in
   *  EditableCard itself. */
  progressionFields: FieldCfg[];
  /** M127 — any field an admin points at the "Lead Progression" section beyond the two fixed
   *  ones above. Editing already works generically (progressionFields covers every def in this
   *  section), this is just what makes the read-only view show them too instead of them being
   *  editable-but-invisible. */
  extraProgressionFieldDefs?: FieldDef[];
  customFields?: Record<string, unknown> | null;
  onSaveProgression: (fd: FormData) => Promise<BubbleResult>;
  locked?: boolean;
  editable?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editingProgression, setEditingProgression] = useState(false);
  const [progressionError, setProgressionError] = useState<string | null>(null);
  const [progressionPending, startProgression] = useTransition();
  const [outcome, setOutcome] = useState<DemoOutcome | "">(
    (currentOutcome as DemoOutcome) && DEMO_OUTCOMES.includes(currentOutcome as DemoOutcome) ? (currentOutcome as DemoOutcome) : ""
  );
  const [category, setCategory] = useState(currentCategory ?? "");
  const [reason, setReason] = useState(currentReason ?? "");
  const [competitor, setCompetitor] = useState(currentCompetitor ?? "");
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Categories in first-seen order (DB rows are already position-ordered), reasons scoped to the
  // currently-picked category — same shape the old hardcoded DISQUALIFY_REASONS array had, just
  // derived from the admin-editable prop instead.
  const categories = [...new Set(disqualifyReasons.map((r) => r.category))];
  const reasonsForCategory = disqualifyReasons.filter((r) => r.category === category).map((r) => r.reason);
  const selectedReason = disqualifyReasons.find((r) => r.category === category && r.reason === reason);
  const needsReason = outcome === "Disqualified";
  const needsReschedule = outcome !== "" && RESCHEDULE_OUTCOMES.has(outcome as DemoOutcome);
  const canSave = outcome !== "" && (!needsReason || (category !== "" && reason !== "")) && (!needsReschedule || rescheduleDate !== "");

  function onOutcomeChange(next: DemoOutcome) {
    setOutcome(next);
    setError(null);
    setMessage(null);
    if (next !== "Disqualified") {
      setCategory("");
      setReason("");
      setCompetitor("");
    }
    if (!RESCHEDULE_OUTCOMES.has(next)) {
      setRescheduleDate("");
    }
  }

  function onCategoryChange(next: string) {
    setCategory(next);
    setReason("");
    setCompetitor("");
  }

  function onSave() {
    if (!canSave) return;
    if (outcome === "Qualified" && !window.confirm("This will convert to an opportunity, do you want to proceed?")) {
      return;
    }
    setError(null);
    setMessage(null);
    const wasReschedule = needsReschedule;
    start(async () => {
      const res = await setDemoOutcome(leadId, {
        outcome,
        disqualifyCategory: outcome === "Disqualified" ? category : undefined,
        disqualifyReason: outcome === "Disqualified" ? reason : undefined,
        disqualifyCompetitor: outcome === "Disqualified" && selectedReason?.systemKey === "competitor" ? competitor : undefined,
        rescheduleDate: wasReschedule ? rescheduleDate : undefined,
      });
      if (res.ok) {
        if (wasReschedule) {
          // Server reset demoOutcome back to null for No Show/Rescheduled — mirror that here so
          // the dropdown re-prompts for a real outcome immediately, not just after a manual
          // refresh (router.refresh() re-renders with fresh props, but this component's own
          // useState won't re-initialize from them on its own).
          setOutcome("");
          setRescheduleDate("");
          setMessage(`Demo moved to ${rescheduleDate} — record the outcome again once it happens.`);
        } else {
          setMessage("Saved.");
        }
        router.refresh();
      } else {
        setError(res.error);
      }
    });
  }

  function submitProgression(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setProgressionError(null);
    const fd = new FormData(e.currentTarget);
    startProgression(async () => {
      const res = await onSaveProgression(fd);
      if (res.ok) {
        setEditingProgression(false);
        router.refresh();
      } else {
        setProgressionError(res.error);
      }
    });
  }

  return (
    <div className="card">
      <div className="card-h">
        <h2>Lead Progression</h2>
        {editable && (
          <div className="r">
            {locked ? (
              <span className="chip" title="System-created record — an Admin can edit it">System-created</span>
            ) : (
              !editingProgression && (
                <button type="button" className="tab editbtn" onClick={() => { setProgressionError(null); setEditingProgression(true); }}>
                  <EditPencil /> Edit
                </button>
              )
            )}
          </div>
        )}
      </div>

      <div className="card-b">
        {editingProgression ? (
          <form onSubmit={submitProgression} style={{ marginBottom: 14 }}>
            <div className="fieldgrid">
              {progressionFields.map((f) => <FieldInput key={f.name} f={f} />)}
            </div>
            {progressionError && (
              <div style={{ marginTop: 10 }}>
                <span className="err">{progressionError}</span>
              </div>
            )}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
              <button type="button" className="pillbtn" onClick={() => { setProgressionError(null); setEditingProgression(false); }} disabled={progressionPending}>
                Cancel
              </button>
              <button type="submit" className="pillbtn dark" disabled={progressionPending}>
                {progressionPending ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        ) : (
          <div className="fieldgrid" style={{ marginBottom: 14 }}>
            <div className="fld">
              <div className="fld-l">First Activity</div>
              <div className={firstActivityDisplay !== "—" ? "fld-v" : "fld-v unset"}>
                {firstActivityDisplay}
              </div>
            </div>
            <div className="fld">
              <div className="fld-l">Demo Date</div>
              <div className={demoDateDisplay !== "Not set" ? "fld-v" : "fld-v unset"}>
                {demoDateDisplay}
              </div>
            </div>
            <div className="fld">
              <div className="fld-l">Product Type</div>
              <div className={productType ? "fld-v" : "fld-v unset"}>
                {productType || "Not set"}
              </div>
            </div>
            {extraProgressionFieldDefs && extraProgressionFieldDefs.length > 0 && (
              <CustomFieldsCard fieldDefs={extraProgressionFieldDefs} values={customFields} bare />
            )}
          </div>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 14 }}>
          <div className="fieldgrid">
            <div className="field">
              <label htmlFor="demo-outcome">Outcome</label>
              <Select
                id="demo-outcome"
                value={outcome}
                disabled={pending}
                onChange={(v) => onOutcomeChange(v as DemoOutcome)}
                options={[{ value: "", label: "Not yet recorded" }, ...DEMO_OUTCOMES.map((o) => ({ value: o, label: o }))]}
              />
          </div>

          {needsReschedule && (
            <div className="field">
              <label htmlFor="demo-outcome-reschedule-date">
                New demo date<span className="req"> *</span>
              </label>
              <input
                id="demo-outcome-reschedule-date"
                type="date"
                value={rescheduleDate}
                disabled={pending}
                onChange={(e) => setRescheduleDate(e.target.value)}
              />
            </div>
          )}

          {needsReason && (
            <>
              <div className="field">
                <label htmlFor="demo-outcome-category">Category</label>
                <Select
                  id="demo-outcome-category"
                  value={category}
                  disabled={pending}
                  onChange={onCategoryChange}
                  options={[{ value: "", label: "Pick a category…" }, ...categories.map((c) => ({ value: c, label: c }))]}
                />
              </div>
              <div className="field">
                <label htmlFor="demo-outcome-reason">Reason</label>
                <Select
                  id="demo-outcome-reason"
                  value={reason}
                  disabled={pending || !category}
                  onChange={setReason}
                  options={[
                    { value: "", label: category ? "Pick a reason…" : "Pick a category first" },
                    ...reasonsForCategory.map((r) => ({ value: r, label: r })),
                  ]}
                />
              </div>
              {selectedReason?.systemKey === "competitor" && (
                <div className="field">
                  <label htmlFor="demo-outcome-competitor">Which competitor? (optional)</label>
                  <input
                    id="demo-outcome-competitor"
                    type="text"
                    value={competitor}
                    disabled={pending}
                    onChange={(e) => setCompetitor(e.target.value)}
                    placeholder="Competitor name"
                  />
                </div>
              )}
            </>
          )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button type="button" className="pillbtn dark" disabled={!canSave || pending} onClick={onSave}>
              {pending ? "Saving…" : "Save"}
            </button>
            {error && <span className="err">{error}</span>}
            {!error && message && <span style={{ fontSize: 11.5, color: "var(--t55)" }}>{message}</span>}
          </div>
          {outcome === "Qualified" && (
            <div style={{ fontSize: 11, color: "var(--t55)" }}>Saving Qualified converts this lead to an Opportunity.</div>
          )}
        </div>
      </div>
    </div>
  );
}

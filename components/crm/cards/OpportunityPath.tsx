"use client";
/* Salesforce-style "Path" — a horizontal chevron stage tracker, replacing StageSelect's plain
   dropdown (direct ask: make the Opportunity record layout feel like Salesforce's own). Clicking
   an allowed stage segment calls the exact same updateOpportunityStage server action StageSelect
   already used, so every existing server-side rule (ownership, Closed-Won Manager gate, the
   reopen lock) is untouched and still the single source of truth for whether a move is actually
   allowed — this component only disables the segments that aren't, using the same
   sequence-adjacency check the Kanban board already blocks disallowed drops with
   (lib/pipeline/transitions.ts's allowedTargets/validateTransition — same "client check is a UX
   nicety, not the source of truth" relationship that file's board already has), so nothing here
   duplicates a rule the server doesn't already enforce, and a doomed request never goes out. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { updateOpportunityStage } from "@/app/d/actions";
import { type StageOption } from "@/lib/data/deals";
import { validateTransition, allowedTargets, buildOpportunityStageRules } from "@/lib/pipeline/transitions";

export default function OpportunityPath({
  opportunityId,
  currentStageId,
  stages,
}: {
  opportunityId: string;
  currentStageId: string | null;
  stages: StageOption[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const current = stages.find((s) => s.id === currentStageId) ?? null;
  const rules = buildOpportunityStageRules(stages.map((s) => ({ label: s.label, systemRole: s.systemRole ?? null })));
  const allowed = new Set(allowedTargets("opportunity", current?.label ?? null, rules));

  function go(stage: StageOption) {
    if (pending || stage.id === currentStageId) return;
    setError(null);
    start(async () => {
      const res = await updateOpportunityStage(opportunityId, stage.id);
      if (res.ok) router.refresh();
      else setError(res.error);
    });
  }

  return (
    <div>
      <div style={{ display: "flex" }}>
        {stages.map((s, i) => {
          const isCurrent = s.id === currentStageId;
          const isDone = current != null && !isCurrent && s.position < current.position;
          const clickable = !isCurrent && allowed.has(s.label);
          const reason = !isCurrent && !clickable ? validateTransition("opportunity", current?.label ?? null, s.label, rules) : null;
          const bg = isCurrent ? s.color : isDone ? "color-mix(in srgb, var(--mint) 16%, var(--card))" : "var(--soft)";
          const fg = isCurrent ? "#fff" : isDone ? "var(--green)" : "var(--t55)";
          return (
            <button
              key={s.id}
              type="button"
              disabled={pending || isCurrent || !clickable}
              onClick={() => go(s)}
              title={reason && !reason.ok ? reason.reason : s.label}
              style={{
                flex: 1,
                minWidth: 0,
                marginLeft: i === 0 ? 0 : -14,
                zIndex: isCurrent ? 2 : 1,
                height: 38,
                border: "none",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 5,
                padding: "0 18px 0 26px",
                fontSize: 12,
                fontWeight: 700,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                background: bg,
                color: fg,
                cursor: clickable ? "pointer" : isCurrent ? "default" : "not-allowed",
                opacity: !isCurrent && !clickable ? 0.65 : 1,
                transition: ".15s ease-out",
                clipPath:
                  i === 0
                    ? "polygon(0 0, calc(100% - 14px) 0, 100% 50%, calc(100% - 14px) 100%, 0 100%)"
                    : i === stages.length - 1
                      ? "polygon(0 0, 100% 0, 100% 100%, 0 100%, 14px 50%)"
                      : "polygon(0 0, calc(100% - 14px) 0, 100% 50%, calc(100% - 14px) 100%, 0 100%, 14px 50%)",
              }}
            >
              {isDone && <Icon name="check" style={{ width: 12, height: 12, flexShrink: 0 }} />}
              <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{s.label}</span>
            </button>
          );
        })}
      </div>
      {error && <div className="err" style={{ marginTop: 6 }}>{error}</div>}
    </div>
  );
}

import { AskRecord } from "@/components/crm/AskNyra";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { AvG, StageBadge } from "@/components/crm/primitives";
import OpportunityPath from "@/components/crm/cards/OpportunityPath";
import EditableCard from "@/components/crm/EditableCard";
import LogActivity from "@/components/crm/LogActivity";
import Timeline from "@/components/crm/Timeline";
import CustomFieldsCard from "@/components/crm/CustomFieldsCard";
import AttachmentsCard from "@/components/deals/AttachmentsCard";
import RecordGrid from "@/components/crm/RecordGrid";
import OpportunityOverviewCard from "@/components/crm/cards/OpportunityOverviewCard";
import OpportunityMeddpiccCard from "@/components/crm/cards/OpportunityMeddpiccCard";
import ActivityCommsTimeline from "@/components/crm/cards/ActivityCommsTimeline";
import OpportunityCommercialCard from "@/components/crm/cards/OpportunityCommercialCard";
import OpportunityContactsCard from "@/components/deals/OpportunityContactsCard";
import ExtraFieldsSection from "@/components/crm/ExtraFieldsSection";
import { money, msaMeta, stageColor } from "@/lib/crm-data";
import { fmtDate, fmtDateTime } from "@/lib/format-date";
import { getOppDetail, listStages, listProducts, OPPORTUNITY_LOSS_REASONS, STAGNANT_DAYS } from "@/lib/data/deals";
import { hasDb, getDb } from "@/lib/db/client";
import { listFieldDefs, toFieldCfgs, canSeeField } from "@/lib/db/custom-fields";
import { listLeadSourceRows } from "@/lib/db/lead-sources";
import { listAttachments, type AttachmentCategory } from "@/lib/db/attachments";
import { listOpportunityProducts } from "@/lib/db/opportunity-products";
import { getCurrentCurrency, getCurrentClosedWonEditorUserId } from "@/lib/db/org-settings";
import { DEFAULT_LAYOUTS } from "@/lib/record-layout/defaults";
import { getCurrentUser } from "@/lib/auth/dal";
import { isAdmin, atLeast } from "@/lib/auth/rbac";
import ApprovalBanner, { type ApprovalView } from "@/components/deals/ApprovalBanner";
import { listApprovalRequests } from "@/lib/db/approvals";
import type { Role } from "@/lib/auth/config";
import {
  updateOpportunityOverview,
  updateOpportunityMeddpicc,
  updateOpportunityCommercial,
  updateOpportunityAdditionalDetails,
  logOpportunityActivity,
  updateOpportunityActivity,
  deleteOpportunityActivity,
  createOpportunityAttachment,
  deleteOpportunityAttachment,
  updateOpportunityAttachmentFields,
  updateOpportunityActivityFields,
  updateOpportunityTimelineFields,
  updateOpportunityProducts,
} from "@/app/d/actions";
import { MorphAvatar, MorphBody, MorphName } from "@/components/crm/RecordMorph";

export const dynamic = "force-dynamic";

/** One highlights-panel tile (Salesforce's own "label above, value below" convention). */
function HighlightTile({ label, value, accent }: { label: string; value: React.ReactNode; accent?: string }) {
  return (
    <div style={{ minWidth: 100 }}>
      <div style={{ fontSize: 10.5, fontWeight: 600, color: "var(--t55)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 3 }}>
        {label}
      </div>
      <div style={{ fontSize: 14, fontWeight: 700, color: accent ?? "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {value}
      </div>
    </div>
  );
}

export default async function OpportunityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  const [o, rawFieldDefs, stages, currency, attachments, sourceRows, selectedProducts, catalogProducts] = await Promise.all([
    getOppDetail(id),
    hasDb() ? listFieldDefs(getDb(), "opportunity") : Promise.resolve([]),
    hasDb() ? listStages() : Promise.resolve([]),
    getCurrentCurrency(),
    hasDb() ? listAttachments(getDb(), id) : Promise.resolve([]),
    hasDb() ? listLeadSourceRows(getDb()) : Promise.resolve([]),
    hasDb() ? listOpportunityProducts(getDb(), id) : Promise.resolve([]),
    hasDb() ? listProducts() : Promise.resolve([]),
  ]);
  // M169 — items 9-10: active-only catalog to offer in the picker; a deal's already-selected
  // product stays visible via selectedProducts even if it's since gone inactive.
  const availableProducts = catalogProducts.filter((p) => p.active);
  if (!o) notFound();
  const isClosed = o.stage === "Closed Won" || o.stage === "Closed Lost";
  // M166 — stagnant redefined from days-in-stage to days-since-last-communication.
  const stagnant = hasDb() && !isClosed && o.daysSinceActivity != null && o.daysSinceActivity >= STAGNANT_DAYS;

  // M128 — field-level permission chokepoint (see app/o/leads/[id]/page.tsx's identical comment).
  const role: Role = user?.role ?? "Read-only";
  const fieldDefs = rawFieldDefs.filter((f) => canSeeField(role, f));

  const admin = Boolean(user && isAdmin(user.role));
  // M168 — Sachin/Rakesh review item 15: cosmetic mirror of beginBubbleEdit's server-side lock
  // (app/d/actions.ts) so a non-editor sees read-only cards instead of a save that then fails.
  // The server check is the real gate; this only decides what renders.
  const isClosedWon = stages.find((s) => s.label === o.stage)?.systemRole === "closed_won";
  const closedWonEditorUserId = hasDb() && isClosedWon ? await getCurrentClosedWonEditorUserId() : null;
  const closedWonLocked = isClosedWon && !admin && user?.id !== closedWonEditorUserId;
  const locked = (o.systemCreated && !admin) || closedWonLocked;
  // "— None —" first so Economic Buyer / Champion can be left unset or cleared — both are
  // optional, and a required-looking select with no blank option can't represent "not yet known".
  const contactOpts = [{ value: "", label: "— None —" }, ...o.accountContacts.map((c) => ({ value: c.id, label: c.name }))];

  // M147 — same shared lead_sources list Lead uses; see that column's own schema comment.
  const sourceOptions = [{ value: "", label: "— None —" }, ...sourceRows.map((s) => ({ value: s.label, label: s.label }))];
  // M127-style additive sections: each card's own fixed fields stay as-is, an admin field pointed
  // at that card's section rides along in the same form/save, appended rather than mixed in.
  const MEDDPICC_SECTION = "opportunity.meddpicc";
  const OVERVIEW_SECTION = "opportunity.overview";
  const COMMERCIAL_SECTION = "opportunity.commercial";
  const ATTACHMENTS_SECTION = "opportunity.attachments";
  const ACTIVITY_SECTION = "opportunity.activity";
  const TIMELINE_SECTION = "opportunity.timeline";
  const meddpiccFieldDefs = fieldDefs.filter((f) => f.section === MEDDPICC_SECTION);
  const overviewFieldDefs = fieldDefs.filter((f) => f.section === OVERVIEW_SECTION);
  const commercialFieldDefs = fieldDefs.filter((f) => f.section === COMMERCIAL_SECTION);
  const attachmentsFieldDefs = fieldDefs.filter((f) => f.section === ATTACHMENTS_SECTION);
  const activityFieldDefs = fieldDefs.filter((f) => f.section === ACTIVITY_SECTION);
  const timelineFieldDefs = fieldDefs.filter((f) => f.section === TIMELINE_SECTION);
  // M164 — Loss reason only means anything once the deal is actually Closed Lost; offering it on
  // an open or won opportunity's edit form would just be a confusing, meaningless field.
  const isClosedLost = stages.find((s) => s.label === o.stage)?.systemRole === "closed_lost";
  const lossReasonOptions = [{ value: "", label: "— Not set —" }, ...OPPORTUNITY_LOSS_REASONS.map((r) => ({ value: r, label: r }))];
  const overviewFields = [
    { name: "name", label: "Opportunity name", required: true, full: true, defaultValue: o.name },
    { name: "estimatedValue", label: "Estimated value", type: "number" as const, defaultValue: o.estimatedValueRaw != null ? String(o.estimatedValueRaw) : undefined },
    { name: "sourceLabel", label: "Source", type: "select" as const, defaultValue: o.sourceLabel ?? "", options: sourceOptions },
    { name: "expectedCloseDate", label: "Expected close date", type: "date" as const, defaultValue: o.expectedCloseDate ?? undefined },
    // M169 — item 8: editing this rolls the OLD value into an interactions note (see
    // app/d/actions.ts's updateOpportunityOverview) before the new one is saved.
    { name: "nextStep", label: "Next step", full: true, defaultValue: o.nextStep ?? undefined, placeholder: "What's the next action to move this forward?" },
    { name: "nextStepDue", label: "Next step due", type: "date" as const, defaultValue: o.nextStepDue ?? undefined },
    ...(isClosedLost
      ? [{ name: "lossReason", label: "Loss reason", type: "select" as const, defaultValue: o.lossReason ?? "", options: lossReasonOptions }]
      : []),
    ...toFieldCfgs(overviewFieldDefs, o.customFields),
  ];
  const meddpiccEditFields = [
    { name: "meddpiccMetrics", label: "Metrics", full: true, defaultValue: o.meddpiccMetrics ?? undefined, placeholder: "What's the economic impact of the solution?" },
    { name: "meddpiccEconomicBuyerContactId", label: "Economic Buyer", type: "select" as const, options: contactOpts, defaultValue: o.meddpiccEconomicBuyerContactId ?? "" },
    { name: "meddpiccDecisionCriteria", label: "Decision Criteria", full: true, defaultValue: o.meddpiccDecisionCriteria ?? undefined, placeholder: "What's the formal evaluation criteria?" },
    { name: "meddpiccDecisionProcess", label: "Decision Process", full: true, defaultValue: o.meddpiccDecisionProcess ?? undefined, placeholder: "What's the steps + timeline to a decision?" },
    { name: "meddpiccPaperProcess", label: "Paper Process", full: true, defaultValue: o.meddpiccPaperProcess ?? undefined, placeholder: "What's the steps to get a contract signed?" },
    { name: "meddpiccIdentifyPain", label: "Identify Pain", full: true, defaultValue: o.meddpiccIdentifyPain ?? undefined, placeholder: "What's the pain driving urgency to act?" },
    { name: "meddpiccChampionContactId", label: "Champion", type: "select" as const, options: contactOpts, defaultValue: o.meddpiccChampionContactId ?? "" },
    { name: "meddpiccCompetition", label: "Competition", full: true, defaultValue: o.meddpiccCompetition ?? undefined, placeholder: "Who else is being evaluated?" },
    ...toFieldCfgs(meddpiccFieldDefs, o.customFields),
  ];
  const ADDITIVE_SECTIONS = new Set([
    MEDDPICC_SECTION,
    OVERVIEW_SECTION,
    COMMERCIAL_SECTION,
    ATTACHMENTS_SECTION,
    ACTIVITY_SECTION,
    TIMELINE_SECTION,
  ]);
  const additionalDetailsFieldDefs = fieldDefs.filter((f) => !f.section || !ADDITIVE_SECTIONS.has(f.section));
  const additionalDetailsFields = [
    {
      name: "createdAt", label: "Created date", type: "date" as const,
      defaultValue: o.createdAt ? new Date(o.createdAt).toISOString().slice(0, 10) : undefined,
      disabled: !admin, hint: admin ? undefined : "Admin only",
    },
    ...toFieldCfgs(additionalDetailsFieldDefs, o.customFields),
  ];

  // `kind` distinguishes the 2 short contact-name answers (Economic Buyer/Champion — pick a
  // person, one line, right at home in a bold "value" cell) from the 6 free-text answers, which
  // read as prose and need their own left-aligned, regular-weight treatment instead.
  const meddpiccFields = [
    { label: "Metrics", value: o.meddpiccMetrics, contactId: null as string | null, kind: "text" as const },
    { label: "Economic Buyer", value: o.meddpiccEconomicBuyerName, contactId: o.meddpiccEconomicBuyerContactId, kind: "contact" as const },
    { label: "Decision Criteria", value: o.meddpiccDecisionCriteria, contactId: null, kind: "text" as const },
    { label: "Decision Process", value: o.meddpiccDecisionProcess, contactId: null, kind: "text" as const },
    { label: "Paper Process", value: o.meddpiccPaperProcess, contactId: null, kind: "text" as const },
    { label: "Identify Pain", value: o.meddpiccIdentifyPain, contactId: null, kind: "text" as const },
    { label: "Champion", value: o.meddpiccChampionName, contactId: o.meddpiccChampionContactId, kind: "contact" as const },
    { label: "Competition", value: o.meddpiccCompetition, contactId: null, kind: "text" as const },
  ];

  // M172 — one read covers both the banner and its history; the pending row (if any) is just the
  // open entry in that same list, so there's no second query for the lock state.
  const approvalHistory: ApprovalView[] = hasDb() ? await listApprovalRequests(getDb(), "opportunity", o.id) : [];
  const pendingApproval = approvalHistory.find((r) => r.status === "pending") ?? null;

  const layout = DEFAULT_LAYOUTS.opportunity;
  const spanFor = (cardId: string) => layout.find((e) => e.cardId === cardId)?.span ?? 6;
  const heightFor = (cardId: string) => layout.find((e) => e.cardId === cardId)?.minHeight;

  const cardMap: Record<string, React.ReactNode> = {
    "opportunity.overview": (
      <EditableCard
        title="Overview"
        fields={overviewFields}
        action={updateOpportunityOverview.bind(null, o.id)}
        locked={locked}
        editable={hasDb() && Boolean(user)}
        span={spanFor("opportunity.overview")}
        minHeight={heightFor("opportunity.overview")}
      >
        <OpportunityOverviewCard
          name={o.name}
          value={money(o.value, currency)}
          estimated={o.estimated}
          sourceLabel={o.sourceLabel}
          expectedCloseDate={o.expectedCloseDate}
          isClosedLost={isClosedLost}
          lossReason={o.lossReason}
          nextStep={o.nextStep}
          nextStepDue={o.nextStepDue}
          overviewFieldDefs={overviewFieldDefs}
          customFields={o.customFields}
        />
      </EditableCard>
    ),
    "opportunity.contacts": (
      <div className="card">
        <div className="card-h">
          <h2>Contacts</h2>
          <span className="chip">{o.contacts.length}</span>
        </div>
        <OpportunityContactsCard
          opportunityId={o.id}
          contacts={o.contacts}
          candidates={o.accountContacts.filter((c) => !o.contacts.some((linked) => linked.id === c.id))}
          canEdit={hasDb() && Boolean(user) && !locked}
        />
      </div>
    ),
    "opportunity.timeline": (
      <div className="card" style={{ gridColumn: `span ${spanFor("opportunity.timeline")}`, minHeight: heightFor("opportunity.timeline") }}>
        <div className="card-h">
          <h2>Timeline</h2>
          {hasDb() && user && (
            <div className="r">
              <LogActivity targetLabel={o.name} action={logOpportunityActivity.bind(null, o.id)} />
            </div>
          )}
        </div>
        <div style={{ padding: "4px 0" }}>
          <Timeline
            items={o.timeline}
            editAction={hasDb() && user ? updateOpportunityActivity.bind(null, o.id) : undefined}
            deleteAction={hasDb() && user ? deleteOpportunityActivity.bind(null, o.id) : undefined}
          />
        </div>
        <ExtraFieldsSection
          fieldDefs={timelineFieldDefs}
          fieldCfgs={toFieldCfgs(timelineFieldDefs, o.customFields)}
          values={o.customFields}
          editable={hasDb() && Boolean(user) && !locked}
          onSave={updateOpportunityTimelineFields.bind(null, o.id)}
        />
      </div>
    ),
    "opportunity.meddpicc": (
      <EditableCard
        title="MEDDPICC"
        fields={meddpiccEditFields}
        action={updateOpportunityMeddpicc.bind(null, o.id)}
        locked={locked}
        editable={hasDb() && Boolean(user)}
        span={spanFor("opportunity.meddpicc")}
        minHeight={heightFor("opportunity.meddpicc")}
      >
        <OpportunityMeddpiccCard rows={meddpiccFields} meddpiccFieldDefs={meddpiccFieldDefs} customFields={o.customFields} />
      </EditableCard>
    ),
    "opportunity.activity": (
      <EditableCard
        title="Activity"
        fields={toFieldCfgs(activityFieldDefs, o.customFields)}
        action={updateOpportunityActivityFields.bind(null, o.id)}
        locked={locked}
        editable={hasDb() && Boolean(user) && activityFieldDefs.length > 0}
        span={spanFor("opportunity.activity")}
        minHeight={heightFor("opportunity.activity")}
      >
        <ActivityCommsTimeline items={o.timeline} />
      </EditableCard>
    ),
    "opportunity.commercial": (
      <EditableCard
        title="Commercial"
        fields={toFieldCfgs(commercialFieldDefs, o.customFields)}
        action={updateOpportunityCommercial.bind(null, o.id)}
        locked={locked}
        editable={hasDb() && Boolean(user) && commercialFieldDefs.length > 0}
        span={spanFor("opportunity.commercial")}
        minHeight={heightFor("opportunity.commercial")}
      >
        <OpportunityCommercialCard
          opportunityId={o.id}
          docStatus={o.docStatus}
          docNo={o.docNo}
          msa={o.msa}
          msaMeta={msaMeta}
          commercialFieldDefs={commercialFieldDefs}
          customFields={o.customFields}
          selectedProducts={selectedProducts}
          availableProducts={availableProducts}
          productsEditable={hasDb() && Boolean(user) && !locked}
          onSaveProducts={updateOpportunityProducts}
        />
      </EditableCard>
    ),
    "opportunity.attachments": (
      <AttachmentsCard
        opportunityId={o.id}
        attachments={attachments.map((a) => ({ id: a.id, kind: a.kind as "file" | "link", name: a.name, url: a.url, fileType: a.fileType, fileSize: a.fileSize, category: a.category as AttachmentCategory | null }))}
        createAction={createOpportunityAttachment}
        deleteAction={deleteOpportunityAttachment}
        editable={hasDb() && Boolean(user) && !locked}
        span={spanFor("opportunity.attachments")}
        minHeight={heightFor("opportunity.attachments")}
        extraFieldDefs={attachmentsFieldDefs}
        extraFieldCfgs={toFieldCfgs(attachmentsFieldDefs, o.customFields)}
        extraFieldValues={o.customFields}
        onSaveExtraFields={updateOpportunityAttachmentFields}
      />
    ),
    "opportunity.additional_details": (
      <EditableCard
        title="Additional details"
        fields={additionalDetailsFields}
        action={updateOpportunityAdditionalDetails.bind(null, o.id)}
        locked={locked}
        editable={hasDb() && Boolean(user)}
        span={spanFor("opportunity.additional_details")}
        minHeight={heightFor("opportunity.additional_details")}
      >
        <CustomFieldsCard
          fieldDefs={additionalDetailsFieldDefs}
          values={o.customFields}
          entityFieldDefs={rawFieldDefs}
          systemFields={[
            { label: "Created date", value: fmtDateTime(o.createdAt) },
            { label: "Created by", value: o.createdByName ?? "—" },
            { label: "Activity", value: o.timeline[0]?.date ?? "—" },
          ]}
        />
      </EditableCard>
    ),
  };

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <Link href="/d/opportunities" className="back">
          <Icon name="arrowleft" />
          Opportunities
        </Link>
      </div>

      <div style={{ height: 12 }} />
      {/* Highlights panel (direct ask: make the record layout feel like Salesforce's own) — name up
         top, then a row of compact key-field tiles instead of the loose inline-text line this used
         to be. Stage isn't repeated as its own tile since the Path directly below already shows it
         unmistakably (a filled, labeled segment), not just a color dot. */}
      <div className="card" style={{ padding: 22, position: "relative", overflow: "hidden" }}>
        <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 3, background: stageColor[o.stage] }} />
        <div className="record-identity">
          <AskRecord object="opportunities" id={o.id} name={o.name || "Unnamed record"} />
          <MorphAvatar kind="opportunity" id={o.id}><AvG name={o.name} i={0} s={46} /></MorphAvatar>
          <div style={{ minWidth: 0 }}>
            <MorphName kind="opportunity" id={o.id}><h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>{o.name}</h1></MorphName>
            {o.fromOutreach && <span style={{ fontSize: 11.5, color: "var(--t55)" }}>created from Outreach</span>}
          </div>
        </div>

        <div className="record-highlights">
          <HighlightTile label="Account" value={<Link href={`/d/accounts/${o.accountId}`}>{o.account}</Link>} />
          <HighlightTile label={o.estimated ? "Est. value" : "Quoted value"} value={money(o.value, currency)} />
          <HighlightTile label="Close date" value={o.expectedCloseDate ? fmtDate(o.expectedCloseDate) : "Not set"} />
          <HighlightTile label="Owner" value={o.ownerName ?? "Unassigned"} />
          <HighlightTile
            label="Last activity"
            value={o.daysSinceActivity === 0 ? "Active today" : o.daysSinceActivity != null ? `${o.daysSinceActivity}d ago` : "—"}
            accent={stagnant ? "var(--red)" : undefined}
          />
        </div>

        <div style={{ marginTop: 14, fontSize: 11, color: "var(--t40)" }}>
          Added {o.opened}
          {o.createdByName && <> by {o.createdByName}</>}
        </div>
      </div>

      <div style={{ height: 12 }} />
      {/* M172 — above the configurable grid on purpose: the control that unblocks a locked deal
          must not be hideable by a record-layout change. Renders nothing when there's no pending
          request and no history. */}
      <ApprovalBanner
        pending={pendingApproval}
        history={approvalHistory}
        canDecide={Boolean(user && atLeast(user.role, "Manager"))}
        currentUserId={user?.id ?? null}
      />
      {hasDb() && stages.length ? (
        <OpportunityPath opportunityId={o.id} currentStageId={o.stageId} stages={stages} />
      ) : (
        <div className="card" style={{ padding: "14px 22px" }}>
          <StageBadge s={o.stage} />
        </div>
      )}

      <MorphBody><RecordGrid entity="opportunity" cardMap={cardMap} /></MorphBody>
    </>
  );
}

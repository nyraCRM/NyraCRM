import { AskRecord } from "@/components/crm/AskNyra";
import { IntegrationLeadActions, IntegrationLeadCards } from "@/components/crm/integrations/Actions";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { AvG, Badge, MetaLine } from "@/components/crm/primitives";
import LogActivity from "@/components/crm/LogActivity";
import Timeline from "@/components/crm/Timeline";
import CustomFieldsCard, { EmailAddress } from "@/components/crm/CustomFieldsCard";
import EditableCard from "@/components/crm/EditableCard";
import DialerDrawer from "@/components/crm/DialerDrawer";
import DemoOutcomeControl from "@/components/crm/DemoOutcomeControl";
import FloqerEnrichButton from "@/components/crm/FloqerEnrichButton";
import PersonEnrichButton from "@/components/crm/PersonEnrichButton";
import { EnrollInEngineModal } from "@/components/crm/outreach/Controls";
import ResearchAgents from "@/components/crm/ResearchAgents";
import RecordGrid from "@/components/crm/RecordGrid";
import ExtraFieldsSection from "@/components/crm/ExtraFieldsSection";
import { enrMeta } from "@/lib/crm-data";
import { fmtDate, fmtDateTime } from "@/lib/format-date";
import { getLeadDetail } from "@/lib/data/leads";
import { hasDb, getDb } from "@/lib/db/client";
import { listFieldDefs, toFieldCfgs, RESERVED_FIELD_KEYS, canSeeField } from "@/lib/db/custom-fields";
import { listDisqualifyReasons } from "@/lib/db/disqualify-reasons";
import { listLeadSourceRows } from "@/lib/db/lead-sources";
import { DEFAULT_LAYOUTS } from "@/lib/record-layout/defaults";
import { getCurrentUser } from "@/lib/auth/dal";
import { isAdmin, atLeast } from "@/lib/auth/rbac";
import type { Role } from "@/lib/auth/config";
import { twilioConfigured, twilioSmsConfigured } from "@/lib/twilio/client";
import { telnyxConfigured, telnyxSmsConfigured } from "@/lib/telnyx/client";
import { floqerConfigured } from "@/lib/floqer/client";
import {
  logLeadActivity,
  updateLeadActivity,
  deleteLeadActivity,
  updateLeadContactDetails,
  updateLeadProgressionFields,
  updateLeadAdditionalDetails,
  enrichLeadWithFloqer,
  updateLeadActivityFields,
  updateLeadResearchAgentsFields,
  updateLeadTimelineFields,
} from "@/app/o/leads/actions";
import { MorphAvatar, MorphBody, MorphName } from "@/components/crm/RecordMorph";

export const dynamic = "force-dynamic";
// Floqer's Run Shortcut is asynchronous — enrichLeadWithFloqer (bound below) polls for its result
// inside the request. Raises this page's Server Action timeout past Next's default so a real
// (not-instant) enrichment run doesn't get killed mid-poll. See lib/floqer/client.ts's own
// POLL_TIMEOUT_MS, kept comfortably under this.
export const maxDuration = 60;

export default async function LeadDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  const [l, rawFieldDefs, disqualifyReasonRows, sourceRows] = await Promise.all([
    getLeadDetail(id),
    hasDb() ? listFieldDefs(getDb(), "lead") : Promise.resolve([]),
    hasDb() ? listDisqualifyReasons(getDb()) : Promise.resolve([]),
    hasDb() ? listLeadSourceRows(getDb()) : Promise.resolve([]),
  ]);
  if (!l) notFound();
  const admin = Boolean(user && isAdmin(user.role));
  // M128 — field-level permission chokepoint: every downstream section/card split below derives
  // from this one filtered list, so a role-gated field disappears from both the edit form and the
  // read-only display in one place, rather than needing a per-card patch.
  const role: Role = user?.role ?? "Read-only";
  const fieldDefs = rawFieldDefs.filter((f) => canSeeField(role, f));
  const locked = l.systemCreated && !admin;
  // linkedin/mobile/phone are edited via their own typed fields in the Contact details
  // EditableCard below (phone maps to verifiedPhone; linkedin is a customFields key handled the
  // same way as last_name/job_title) — keep them out of the generic custom-field list so there's
  // exactly one place to edit each, not two that can drift out of sync.
  const DUPLICATED_KEYS = RESERVED_FIELD_KEYS.lead;
  // Of DUPLICATED_KEYS, only "mobile"/"phone" have no display path anywhere at all — Contact
  // details already shows "Phone" via the typed verifiedPhone column, not a customFields key, so
  // those two are excluded from the shared pool entirely below. "linkedin" is deliberately NOT
  // excluded here: unlike mobile/phone it has no typed column, so it's a plain customFields key
  // that Contact details' own field list (contactDetailsFields, below) sources from this exact
  // pool — the same way it sources last_name/job_title. Filtering it out here meant an admin-
  // created "linkedin" field def could never reach that later filter no matter what — the actual
  // bug behind "can't edit LinkedIn" reports. Additional Details still excludes it (it shouldn't
  // show twice) via its own normalizesToLinkedin backstop and additionalDetailsExcludeKeys below,
  // both independent of this list.
  const NO_DISPLAY_KEYS = new Set(["mobile", "phone"]);
  // "territory" (state + country combined) was merged into "country" (M87) — the two used to be
  // separate, overlapping fields on every lead form/card. Excluded everywhere from here on;
  // existing territory data isn't lost, it's folded into the merged customFields below so it still
  // surfaces as Country's value until a rep next edits and re-saves (a full-replace column, same
  // as every other customFields write in this app — see M83's identical last_name/LinkedIn merges).
  const RETIRED_KEYS = new Set(["territory"]);
  const nonDuplicateFieldDefs = fieldDefs.filter((f) => !NO_DISPLAY_KEYS.has(f.key) && !RETIRED_KEYS.has(f.key));
  // last_name/job_title (M45) live in the Contact details EditableCard's own First name/Last
  // name/Title fields below; demo_date/product_type (M46) live in the Lead Progression bubble's
  // own mini-editor instead — only the Additional Details card's own field list is narrowed to
  // exclude all four, since CustomFieldsCard renders every def it's given unconditionally.
  //
  // M127: card placement is now driven by `section` (an admin can point a NEW field at "Contact
  // details"/"Lead Progression" from Admin > Custom Fields and it'll actually land there, not
  // just fall into Additional Details like every custom field did before this) — see
  // lib/db/custom-fields.ts's SECTIONS_BY_ENTITY. RELOCATED_KEYS stays as a literal-key fallback
  // alongside the section check purely so this doesn't regress for any database that hasn't run
  // M127's backfill migration (0034_backfill_field_sections.sql) yet; once every install has
  // last_name/job_title/demo_date/product_type's `section` column backfilled, the two checks are
  // fully redundant with each other, which is fine — harmless, not incorrect.
  const RELOCATED_KEYS = ["last_name", "job_title", "demo_date", "product_type"];
  const CONTACT_DETAILS_SECTION = "lead.contact_details";
  const PROGRESSION_SECTION = "lead.progression";
  const ACTIVITY_SECTION = "lead.activity";
  const RESEARCH_AGENTS_SECTION = "lead.research_agents";
  const TIMELINE_SECTION = "lead.timeline";
  // Guard against a second, differently-keyed LinkedIn value slipping into Additional Details —
  // the canonical "linkedin" key is caught above via RESERVED_FIELD_KEYS, but a raw variant (e.g.
  // "linkedinUrl", captured unfiltered by lemlist's full-field capture — see M39 — and never
  // assigned a Field Def) or a duplicate admin-created field def under a different key would both
  // bypass an exact-key check. Match by normalized content instead of a fixed key/label list so
  // this doesn't depend on knowing the exact stray key in a given database.
  const normalizesToLinkedin = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "").includes("linkedin");
  const linkedinLikeKeys = new Set(
    Object.keys((l.customFields as Record<string, unknown> | null) ?? {}).filter(normalizesToLinkedin)
  );
  const additionalDetailsExcludeKeys = new Set([...DUPLICATED_KEYS, ...RELOCATED_KEYS, ...RETIRED_KEYS, ...linkedinLikeKeys]);
  const ADDITIVE_SECTIONS = new Set([CONTACT_DETAILS_SECTION, PROGRESSION_SECTION, ACTIVITY_SECTION, RESEARCH_AGENTS_SECTION, TIMELINE_SECTION]);
  const additionalDetailsFieldDefs = nonDuplicateFieldDefs.filter(
    (f) =>
      !RELOCATED_KEYS.includes(f.key) &&
      (!f.section || !ADDITIVE_SECTIONS.has(f.section)) &&
      !normalizesToLinkedin(f.key) &&
      !normalizesToLinkedin(f.label)
  );
  const activityFieldDefs = nonDuplicateFieldDefs.filter((f) => f.section === ACTIVITY_SECTION);
  const researchAgentsFieldDefs = nonDuplicateFieldDefs.filter((f) => f.section === RESEARCH_AGENTS_SECTION);
  const timelineFieldDefs = nonDuplicateFieldDefs.filter((f) => f.section === TIMELINE_SECTION);

  // cf is read directly here rather than added to LeadDetail's typed shape since these are plain
  // admin-defined custom fields, same convention CustomFieldsCard uses.
  const cf = (l.customFields as { demo_date?: string; product_type?: string; last_name?: string; job_title?: string; country?: string; territory?: string } | null) ?? {};
  // Country's effective value: its own field if set, else whatever "territory" already held before
  // the M87 merge — passed into both the Edit form and Additional Details below so the data stays
  // visible/editable under its one surviving field instead of silently going dark.
  const mergedCustomFields = { ...((l.customFields as Record<string, unknown> | null) ?? {}), country: cf.country ?? cf.territory };
  const firstActivityDisplay = l.firstActivityAt ? fmtDateTime(l.firstActivityAt) : "—";
  const demoDateDisplay = cf.demo_date ? fmtDate(cf.demo_date) : "Not set";

  const contactDetailsFieldDefs = nonDuplicateFieldDefs.filter(
    (d) => d.key === "linkedin" || d.section === CONTACT_DETAILS_SECTION || ["last_name", "job_title"].includes(d.key)
  );
  // M147 — Source lives here rather than its own bubble: it's identity-adjacent (where this
  // person/lead came from), same reasoning LinkedIn/phone already live in this card.
  const sourceOptions = [{ value: "", label: "— None —" }, ...sourceRows.map((s) => ({ value: s.label, label: s.label }))];
  const contactDetailsFields = [
    { name: "firstName", label: "First name", required: true, defaultValue: l.firstNameRaw },
    { name: "email", label: "Email", type: "email" as const, defaultValue: l.email ?? undefined },
    { name: "verifiedPhone", label: "Phone", defaultValue: l.phone ?? undefined },
    { name: "sourceLabel", label: "Source", type: "select" as const, defaultValue: l.sourceLabel ?? "", options: sourceOptions },
    ...toFieldCfgs(contactDetailsFieldDefs, l.customFields),
  ];
  // Read-only display below still hand-renders First name/Last name/Title/Email/Phone/LinkedIn
  // (each has its own bespoke treatment — DialerDrawer for phone, an external link for LinkedIn).
  // Any OTHER field an admin points at this section shows up generically instead of silently only
  // being editable — same "extra" treatment MEDDPICC/Account Details/Contact Details get (M127).
  const extraContactDetailsDefs = contactDetailsFieldDefs.filter((d) => !["last_name", "job_title", "linkedin"].includes(d.key));

  const progressionFieldDefs = nonDuplicateFieldDefs.filter((d) => d.section === PROGRESSION_SECTION || ["demo_date", "product_type"].includes(d.key));
  const progressionFields = toFieldCfgs(progressionFieldDefs, l.customFields);
  const extraProgressionDefs = progressionFieldDefs.filter((d) => !["demo_date", "product_type"].includes(d.key));

  const additionalDetailsFields = toFieldCfgs(additionalDetailsFieldDefs, mergedCustomFields);

  const activityCounts = [
    { type: "email", label: "Emails", emoji: "✉️" },
    { type: "call", label: "Calls", emoji: "📞" },
    { type: "sms", label: "Texts", emoji: "💬" },
    { type: "meeting", label: "Meetings", emoji: "📅" },
  ].map((activity) => ({
    ...activity,
    count: l.timeline.filter((item) => item.type === activity.type).length,
  }));

  const layout = DEFAULT_LAYOUTS.lead;
  const spanFor = (cardId: string) => layout.find((e) => e.cardId === cardId)?.span ?? 6;
  const heightFor = (cardId: string) => layout.find((e) => e.cardId === cardId)?.minHeight;

  const cardMap: Record<string, React.ReactNode> = {
    ...(hasDb() && user && !l.converted
      ? {
          "lead.progression": (
            <div style={{ gridColumn: `span ${spanFor("lead.progression")}`, minHeight: heightFor("lead.progression") }}>
              <DemoOutcomeControl
                leadId={l.key}
                currentOutcome={l.demoOutcome}
                currentCategory={l.disqualifyCategory}
                currentReason={l.disqualifyReason}
                currentCompetitor={l.disqualifyCompetitor}
                disqualifyReasons={disqualifyReasonRows.map((r) => ({ category: r.category, reason: r.reason, systemKey: r.systemKey }))}
                firstActivityDisplay={firstActivityDisplay}
                demoDateDisplay={demoDateDisplay}
                productType={cf.product_type ?? null}
                progressionFields={progressionFields}
                extraProgressionFieldDefs={extraProgressionDefs}
                customFields={l.customFields}
                onSaveProgression={updateLeadProgressionFields.bind(null, l.key)}
                locked={locked}
              />
            </div>
          ),
        }
      : {}),
    "lead.contact_details": (
      <EditableCard
        title="Contact details"
        fields={contactDetailsFields}
        action={updateLeadContactDetails.bind(null, l.key)}
        locked={locked}
        editable={hasDb() && Boolean(user)}
        span={spanFor("lead.contact_details")}
        minHeight={heightFor("lead.contact_details")}
      >
        <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="fieldgrid">
            <div className="fld">
              <div className="fld-l">First name</div>
              <div className={l.firstNameRaw ? "fld-v" : "fld-v unset"}>
                {l.firstNameRaw || "Not set"}
              </div>
            </div>
            <div className="fld">
              <div className="fld-l">Last name</div>
              <div className={cf.last_name ? "fld-v" : "fld-v unset"}>
                {cf.last_name || "Not set"}
              </div>
            </div>
            <div className="fld">
              <div className="fld-l">Title</div>
              <div className={cf.job_title ? "fld-v" : "fld-v unset"}>
                {cf.job_title || "Not set"}
              </div>
            </div>
            <div className="fld">
              <div className="fld-l">Source</div>
              <div className={l.sourceLabel ? "fld-v" : "fld-v unset"}>
                {l.sourceLabel || "Not set"}
              </div>
            </div>
            <div className="fld">
              <div className="fld-l">Email</div>
              {l.email ? (
                <a className="fld-v" href={`mailto:${l.email}`} style={{ display: "block" }}><EmailAddress address={l.email} /></a>
              ) : (
                <div className="fld-v unset">Not set</div>
              )}
            </div>
            <div className="fld">
              <div className="fld-l">Phone</div>
              <div className={l.phone ? "fld-v" : "fld-v unset"}>
                {l.phone && hasDb() && user ? (
                  <DialerDrawer
                    leadName={l.name || "this lead"}
                    phone={l.phone}
                    twilioEnabled={twilioConfigured()}
                    telnyxEnabled={telnyxConfigured()}
                    twilioSmsEnabled={twilioSmsConfigured()}
                    telnyxSmsEnabled={telnyxSmsConfigured()}
                    callSentimentHistory={l.callSentimentHistory}
                    messageThread={l.messageThread}
                    logCall={logLeadActivity.bind(null, l.key)}
                    logText={logLeadActivity.bind(null, l.key)}
                  />
                ) : (
                  l.phone ?? "Not set"
                )}
              </div>
            </div>
            <div className="fld">
              <div className="fld-l">LinkedIn</div>
              {l.linkedin ? (
                <a className="fld-v" href={l.linkedin} target="_blank" rel="noreferrer" style={{ display: "block" }}>
                  {l.linkedin.replace(/^https?:\/\/(www\.)?/, "")}
                </a>
              ) : (
                <div className="fld-v unset">Not set</div>
              )}
            </div>
            <CustomFieldsCard fieldDefs={extraContactDetailsDefs} values={l.customFields} bare />
          </div>
          {hasDb() && user && !locked && (
            (await floqerConfigured()) ? (
              <FloqerEnrichButton action={enrichLeadWithFloqer.bind(null, l.key)} hasLinkedin={Boolean(l.linkedin)} />
            ) : (
              <div style={{ fontSize: 11.5, color: "var(--t55)" }}>Floqer isn&apos;t connected.</div>
            )
          )}
          {hasDb() && user && !locked && atLeast(user.role, "Member") && <PersonEnrichButton id={l.key} />}
        </div>
      </EditableCard>
    ),
    "lead.research_agents": (
      <div style={{ gridColumn: `span ${spanFor("lead.research_agents")}`, minHeight: heightFor("lead.research_agents") }}>
        <ResearchAgents leadId={l.key} company={l.account || l.name || "this lead"} />
        {researchAgentsFieldDefs.length > 0 && (
          <div className="card" style={{ marginTop: 16 }}>
            <ExtraFieldsSection
              fieldDefs={researchAgentsFieldDefs}
              fieldCfgs={toFieldCfgs(researchAgentsFieldDefs, l.customFields)}
              values={l.customFields}
              editable={hasDb() && Boolean(user) && !locked}
              onSave={updateLeadResearchAgentsFields.bind(null, l.key)}
            />
          </div>
        )}
      </div>
    ),
    "lead.additional_details": (
      <EditableCard
        title="Additional details"
        fields={additionalDetailsFields}
        action={updateLeadAdditionalDetails.bind(null, l.key)}
        locked={locked}
        editable={hasDb() && Boolean(user)}
        span={spanFor("lead.additional_details")}
        minHeight={heightFor("lead.additional_details")}
      >
        <CustomFieldsCard
          fieldDefs={additionalDetailsFieldDefs}
          values={mergedCustomFields}
          entityFieldDefs={rawFieldDefs}
          excludeKeys={additionalDetailsExcludeKeys}
          systemFields={[
            { label: "Created date", value: fmtDateTime(l.createdAt) },
            { label: "Created by", value: l.createdByName ?? "—" },
            { label: "Activity", value: l.timeline[0]?.date ?? "—" },
          ]}
        />
      </EditableCard>
    ),
    "lead.timeline": (
      <div className="card" style={{ gridColumn: `span ${spanFor("lead.timeline")}`, minHeight: heightFor("lead.timeline") }}>
        <div className="card-h">
          <h2>Timeline</h2>
          {hasDb() && user && (
            <div className="r">
              <LogActivity targetLabel={l.name || "this lead"} action={logLeadActivity.bind(null, l.key)} />
            </div>
          )}
        </div>
        <div style={{ padding: "4px 0" }}>
          <Timeline
            items={l.timeline}
            editAction={hasDb() && user ? updateLeadActivity.bind(null, l.key) : undefined}
            deleteAction={hasDb() && user ? deleteLeadActivity.bind(null, l.key) : undefined}
          />
        </div>
        <ExtraFieldsSection
          fieldDefs={timelineFieldDefs}
          fieldCfgs={toFieldCfgs(timelineFieldDefs, l.customFields)}
          values={l.customFields}
          editable={hasDb() && Boolean(user) && !locked}
          onSave={updateLeadTimelineFields.bind(null, l.key)}
        />
        <ExtraFieldsSection
          fieldDefs={activityFieldDefs}
          fieldCfgs={toFieldCfgs(activityFieldDefs, l.customFields)}
          values={l.customFields}
          editable={hasDb() && Boolean(user) && !locked}
          onSave={updateLeadActivityFields.bind(null, l.key)}
        />
      </div>
    ),
  };

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <Link href="/o/leads" className="back">
          <Icon name="arrowleft" />
          Leads
        </Link>
      </div>

      <div style={{ height: 12 }} />
      <div className="card" style={{ padding: 22, position: "relative", overflow: "hidden" }}>
        <div className="record-identity lead-identity">
          <AskRecord object="leads" id={l.key} name={l.name || "Unnamed record"} />
          <MorphAvatar kind="lead" id={l.key}><AvG name={l.name || "—"} i={0} s={46} /></MorphAvatar>
          <div style={{ minWidth: 0 }}>
            <MorphName kind="lead" id={l.key}><h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>{l.name || "—"}</h1></MorphName>
            <MetaLine
              parts={[
                l.role,
                l.account,
                <>added {l.opened}{l.createdByName && <> by {l.createdByName}</>}</>,
              ]}
            />
          </div>
          <ul className="lead-activity-counts" aria-label="Lead activity counts">
            {activityCounts.map(({ type, label, emoji, count }) => (
              <li key={type}>
                <span className="lead-activity-emoji" aria-hidden="true">{emoji}</span>
                <strong>{count}</strong>
                <span className="lead-activity-label">{label}</span>
              </li>
            ))}
          </ul>
          {/* Actions on top, every status badge together beneath — grouped by meaning rather than
              interleaving a button between two badges. */}
          <div className="record-identity-actions record-identity-actions-stack">
            {hasDb() && user && !l.converted && (
              <>
                <EnrollInEngineModal leadIds={[l.key]} />
                <IntegrationLeadActions lead={l} />
              </>
            )}
            {l.converted && l.convertedOpportunityId && (
              <Link href={`/d/opportunities/${l.convertedOpportunityId}`} style={{ fontSize: 11.5 }}>
                View opportunity →
              </Link>
            )}
            <div className="record-identity-badges">
              <Badge txt={l.statusLabel} c={l.statusColor} />
              <Badge txt={l.enrich} c={enrMeta[l.enrich] ?? "#969696"} />
              {l.doNotContact && <Badge txt="Do Not Contact" c="#EF4444" />}
            </div>
          </div>
        </div>
      </div>

      <MorphBody><RecordGrid entity="lead" cardMap={cardMap} /></MorphBody>
      {user && <IntegrationLeadCards lead={l} roles={{
        canEdit: atLeast(user.role, "Member"), canManage: atLeast(user.role, "Manager"), isAdmin: isAdmin(user.role),
      }} />}
    </>
  );
}

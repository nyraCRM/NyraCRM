import { AskRecord } from "@/components/crm/AskNyra";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { AvG, MetaLine } from "@/components/crm/primitives";
import EnrichContact from "@/components/deals/EnrichContact";
import LogActivity from "@/components/crm/LogActivity";
import Timeline from "@/components/crm/Timeline";
import CustomFieldsCard, { EmailAddress } from "@/components/crm/CustomFieldsCard";
import EditableCard from "@/components/crm/EditableCard";
import DialerDrawer from "@/components/crm/DialerDrawer";
import RecordGrid from "@/components/crm/RecordGrid";
import ActivityTilesCard from "@/components/crm/cards/ActivityTilesCard";
import OpportunitiesListCard from "@/components/crm/cards/OpportunitiesListCard";
import ExtraFieldsSection from "@/components/crm/ExtraFieldsSection";
import { fmtDate, fmtDateTime } from "@/lib/format-date";
import { getContactDetail, listStages } from "@/lib/data/deals";
import { currencySymbol } from "@/lib/crm-data";
import NewRecord from "@/components/deals/NewRecord";
import { createOpportunity } from "@/app/d/actions";
import { listLeadSourceRows } from "@/lib/db/lead-sources";
import { hasDb, getDb } from "@/lib/db/client";
import { listFieldDefs, toFieldCfgs, RESERVED_FIELD_KEYS, canSeeField } from "@/lib/db/custom-fields";
import { getCurrentCurrency } from "@/lib/db/org-settings";
import { DEFAULT_LAYOUTS } from "@/lib/record-layout/defaults";
import { getCurrentUser } from "@/lib/auth/dal";
import { isAdmin } from "@/lib/auth/rbac";
import type { Role } from "@/lib/auth/config";
import { twilioConfigured, twilioSmsConfigured } from "@/lib/twilio/client";
import { telnyxConfigured, telnyxSmsConfigured } from "@/lib/telnyx/client";
import {
  updateContactDetails,
  updateContactAdditionalDetails,
  logContactActivity,
  updateContactActivity,
  deleteContactActivity,
  updateContactActivityFields,
  updateContactOpportunitiesFields,
  updateContactTimelineFields,
} from "@/app/d/actions";
import { MorphAvatar, MorphBody, MorphName } from "@/components/crm/RecordMorph";

export const dynamic = "force-dynamic";

export default async function ContactDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  const [p, rawFieldDefs, currency, stages, sourceRows] = await Promise.all([
    getContactDetail(id),
    hasDb() ? listFieldDefs(getDb(), "contact") : Promise.resolve([]),
    getCurrentCurrency(),
    listStages(),
    hasDb() ? listLeadSourceRows(getDb()) : Promise.resolve([]),
  ]);
  if (!p) notFound();

  // M128 — field-level permission chokepoint (see app/o/leads/[id]/page.tsx's identical comment).
  const role: Role = user?.role ?? "Read-only";
  const fieldDefs = rawFieldDefs.filter((f) => canSeeField(role, f));

  // last_name duplicates the typed `lastName` field below (see RESERVED_FIELD_KEYS.contact's own
  // comment) — dropped from both the edit form and Additional Details, no edit-path loss since
  // the typed field covers it exactly. phone/linkedin have no typed column; dropped from Additional
  // Details only (own row in the Contact details card below) but kept in the edit form here since,
  // unlike Account's sector/hq, there's no reason to make the generic Edit form less capable than
  // before — Enrich isn't the only way to set them.
  const DUPLICATED_KEYS = RESERVED_FIELD_KEYS.contact;
  const nonDuplicateFieldDefs = fieldDefs.filter((f) => !DUPLICATED_KEYS.has(f.key));
  const editableFieldDefs = fieldDefs.filter((f) => f.key !== "last_name");

  // Guards against a second, differently-keyed LinkedIn value slipping into Additional Details —
  // same fuzzy match app/o/leads/[id]/page.tsx already uses for the same reason (a stray raw key
  // like "linkedinUrl" from an older capture path, never assigned a real Field Def).
  const normalizesToLinkedin = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "").includes("linkedin");
  const cfObj = (p.customFields as Record<string, unknown> | null) ?? {};
  const linkedinLikeKeys = new Set(Object.keys(cfObj).filter(normalizesToLinkedin));
  // M127: "Contact details" section is admin-configurable, same treatment as every other detail
  // page — phone/linkedin still always land here (their own bespoke rows below), a new admin field
  // pointed at this section joins them.
  const CONTACT_DETAILS_SECTION = "contact.contact_details";
  const ACTIVITY_SECTION = "contact.activity";
  const OPPORTUNITIES_SECTION = "contact.opportunities";
  const TIMELINE_SECTION = "contact.timeline";
  const ADDITIVE_SECTIONS = new Set([CONTACT_DETAILS_SECTION, ACTIVITY_SECTION, OPPORTUNITIES_SECTION, TIMELINE_SECTION]);
  const additionalDetailsExcludeKeys = new Set([...DUPLICATED_KEYS, ...linkedinLikeKeys]);
  const additionalDetailsFieldDefs = nonDuplicateFieldDefs.filter(
    (f) =>
      (!f.section || !ADDITIVE_SECTIONS.has(f.section)) &&
      !normalizesToLinkedin(f.key) &&
      !normalizesToLinkedin(f.label)
  );
  const activityFieldDefs = fieldDefs.filter((f) => f.section === ACTIVITY_SECTION);
  const opportunitiesFieldDefs = fieldDefs.filter((f) => f.section === OPPORTUNITIES_SECTION);
  const timelineFieldDefs = fieldDefs.filter((f) => f.section === TIMELINE_SECTION);
  // Canonical "linkedin" key wins if present; otherwise fall back to whatever stray linkedin-like
  // key actually has a value, so a rep still sees the data instead of it going dark.
  const linkedinValue =
    (cfObj.linkedin as string | undefined) ||
    (Object.entries(cfObj).find(([k, v]) => k !== "linkedin" && normalizesToLinkedin(k) && typeof v === "string" && v)?.[1] as
      | string
      | undefined);

  const admin = Boolean(user && isAdmin(user.role));
  const locked = p.systemCreated && !admin;

  const contactDetailsFieldDefs = fieldDefs.filter((f) => ["phone", "linkedin"].includes(f.key) || f.section === CONTACT_DETAILS_SECTION);
  const contactDetailsFields = [
    { name: "firstName", label: "First name", required: true, defaultValue: p.firstName },
    { name: "lastName", label: "Last name", defaultValue: p.lastName ?? undefined },
    { name: "email", label: "Email", type: "email" as const, required: true, defaultValue: p.email ?? undefined },
    ...toFieldCfgs(contactDetailsFieldDefs, p.customFields),
  ];
  const extraContactDetailsDefs = contactDetailsFieldDefs.filter((f) => !["phone", "linkedin"].includes(f.key));
  const additionalDetailsFields = [
    {
      name: "createdAt", label: "Created date", type: "date" as const,
      defaultValue: p.createdAt ? new Date(p.createdAt).toISOString().slice(0, 10) : undefined,
      disabled: !admin, hint: admin ? undefined : "Admin only",
    },
    ...toFieldCfgs(additionalDetailsFieldDefs, p.customFields),
  ];

  const activityTiles = [
    { type: "email", label: "Email", icon: "mail" as const, c: "#1A8AF6", count: p.timeline.filter((i) => i.type === "email").length },
    { type: "call", label: "Call", icon: "phone" as const, c: "#3DD680", count: p.timeline.filter((i) => i.type === "call").length },
    { type: "meeting", label: "Meeting", icon: "calendar" as const, c: "#8B78F5", count: p.timeline.filter((i) => i.type === "meeting").length },
  ];

  const layout = DEFAULT_LAYOUTS.contact;
  const spanFor = (cardId: string) => layout.find((e) => e.cardId === cardId)?.span ?? 6;
  const heightFor = (cardId: string) => layout.find((e) => e.cardId === cardId)?.minHeight;

  const cardMap: Record<string, React.ReactNode> = {
    "contact.contact_details": (
      <EditableCard
        title="Contact details"
        fields={contactDetailsFields}
        action={updateContactDetails.bind(null, p.id)}
        locked={locked}
        editable={hasDb() && Boolean(user)}
        span={spanFor("contact.contact_details")}
        minHeight={heightFor("contact.contact_details")}
      >
        <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="fieldgrid">
            <div className="fld">
              <div className="fld-l">First name</div>
              <div className={p.firstName ? "fld-v" : "fld-v unset"}>
                {p.firstName || "Not set"}
              </div>
            </div>
            <div className="fld">
              <div className="fld-l">Last name</div>
              <div className={p.lastName ? "fld-v" : "fld-v unset"}>
                {p.lastName || "Not set"}
              </div>
            </div>
            <div className="fld">
              <div className="fld-l">Email</div>
              {p.email ? (
                <a className="fld-v" href={`mailto:${p.email}`} style={{ display: "block" }}><EmailAddress address={p.email} /></a>
              ) : (
                <div className="fld-v unset">Not set</div>
              )}
            </div>
            <div className="fld">
              <div className="fld-l">Phone</div>
              <div className={p.phone ? "fld-v" : "fld-v unset"}>
                {p.phone && hasDb() && user ? (
                  <DialerDrawer
                    leadName={p.name || "this contact"}
                    phone={p.phone}
                    twilioEnabled={twilioConfigured()}
                    telnyxEnabled={telnyxConfigured()}
                    twilioSmsEnabled={twilioSmsConfigured()}
                    telnyxSmsEnabled={telnyxSmsConfigured()}
                    callSentimentHistory={p.callSentimentHistory}
                    messageThread={p.messageThread}
                    logCall={logContactActivity.bind(null, p.id)}
                    logText={logContactActivity.bind(null, p.id)}
                  />
                ) : (
                  p.phone ?? "Not set"
                )}
              </div>
            </div>
            <div className="fld">
              <div className="fld-l">LinkedIn</div>
              {linkedinValue ? (
                <a className="fld-v" href={linkedinValue} target="_blank" rel="noreferrer" style={{ display: "block" }}>
                  {linkedinValue.replace(/^https?:\/\/(www\.)?/, "")}
                </a>
              ) : (
                <div className="fld-v unset">Not set</div>
              )}
            </div>
            <CustomFieldsCard fieldDefs={extraContactDetailsDefs} values={p.customFields} bare />
          </div>
        </div>
      </EditableCard>
    ),
    "contact.activity": (
      <EditableCard
        title="Activity"
        fields={toFieldCfgs(activityFieldDefs, p.customFields)}
        action={updateContactActivityFields.bind(null, p.id)}
        locked={locked}
        editable={hasDb() && Boolean(user) && activityFieldDefs.length > 0}
        span={spanFor("contact.activity")}
        minHeight={heightFor("contact.activity")}
      >
        <ActivityTilesCard tiles={activityTiles} />
      </EditableCard>
    ),
    "contact.opportunities": (
      <EditableCard
        title="Opportunities"
        fields={toFieldCfgs(opportunitiesFieldDefs, p.customFields)}
        action={updateContactOpportunitiesFields.bind(null, p.id)}
        locked={locked}
        editable={hasDb() && Boolean(user) && opportunitiesFieldDefs.length > 0}
        span={spanFor("contact.opportunities")}
        minHeight={heightFor("contact.opportunities")}
        headerExtra={<span className="chip">{p.opportunities.length}</span>}
      >
        <div style={{ padding: "4px 0" }}>
          <OpportunitiesListCard items={p.opportunities} currency={currency} emptyText="No opportunity yet. A booked demo opens one." />
        </div>
      </EditableCard>
    ),
    "contact.additional_details": (
      <EditableCard
        title="Additional details"
        fields={additionalDetailsFields}
        action={updateContactAdditionalDetails.bind(null, p.id)}
        locked={locked}
        editable={hasDb() && Boolean(user)}
        span={spanFor("contact.additional_details")}
        minHeight={heightFor("contact.additional_details")}
      >
        <CustomFieldsCard
          fieldDefs={additionalDetailsFieldDefs}
          values={p.customFields}
          entityFieldDefs={rawFieldDefs}
          excludeKeys={additionalDetailsExcludeKeys}
          systemFields={[
            { label: "Created date", value: fmtDateTime(p.createdAt) },
            { label: "Created by", value: p.createdByName ?? "—" },
            { label: "Activity", value: p.timeline[0]?.date ?? "—" },
          ]}
        />
      </EditableCard>
    ),
    "contact.timeline": (
      <div className="card" style={{ gridColumn: `span ${spanFor("contact.timeline")}`, minHeight: heightFor("contact.timeline") }}>
        <div className="card-h">
          <h2>Timeline</h2>
          {hasDb() && user && (
            <div className="r">
              <LogActivity targetLabel={p.name || "this contact"} action={logContactActivity.bind(null, p.id)} />
            </div>
          )}
        </div>
        <div style={{ padding: "4px 0" }}>
          <Timeline
            items={p.timeline}
            editAction={hasDb() && user ? updateContactActivity.bind(null, p.id) : undefined}
            deleteAction={hasDb() && user ? deleteContactActivity.bind(null, p.id) : undefined}
          />
        </div>
        <ExtraFieldsSection
          fieldDefs={timelineFieldDefs}
          fieldCfgs={toFieldCfgs(timelineFieldDefs, p.customFields)}
          values={p.customFields}
          editable={hasDb() && Boolean(user) && !locked}
          onSave={updateContactTimelineFields.bind(null, p.id)}
        />
      </div>
    ),
  };

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <Link href="/d/contacts" className="back">
          <Icon name="arrowleft" />
          Contacts
        </Link>
        {hasDb() && user && (
          <div style={{ display: "flex", gap: 8 }}>
            <NewRecord
              button="New opportunity"
              title="New opportunity"
              subtitle="This contact becomes the primary contact"
              icon="handshake"
              submitLabel="Create opportunity"
              action={createOpportunity}
              disabledReason={p.accountId ? undefined : "This contact needs an account before an opportunity can be opened."}
              hidden={[{ name: "primaryContactId", value: p.id }]}
              fields={[
                { name: "name", label: "Opportunity name", required: true, full: true, placeholder: "Cognitive OS rollout" },
                { name: "stageLabel", label: "Stage", type: "select", options: stages.map((s) => ({ value: s.label, label: s.label })) },
                { name: "sourceLabel", label: "Source", type: "select", options: sourceRows.map((s) => ({ value: s.label, label: s.label })) },
                { name: "estimatedValue", label: `Estimated value (${currencySymbol(currency)})`, type: "number", placeholder: "25000" },
              ]}
            />
            <EnrichContact
              contactId={p.id}
              firstName={p.firstName}
              lastName={p.lastName}
              email={p.email}
              fieldDefs={editableFieldDefs}
              customFields={p.customFields}
            />
          </div>
        )}
      </div>

      <div style={{ height: 12 }} />
      <div className="card" style={{ padding: 22, position: "relative", overflow: "hidden" }}>
        <div className="record-identity">
          <AskRecord object="contacts" id={p.id} name={p.name || "Unnamed record"} />
          <MorphAvatar kind="contact" id={p.id}><AvG name={p.name || "—"} i={0} s={46} /></MorphAvatar>
          <div style={{ minWidth: 0 }}>
            <MorphName kind="contact" id={p.id}><h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>{p.name || "—"}</h1></MorphName>
            <MetaLine
              parts={[
                p.role,
                p.account && p.account !== "—" && (p.accountId ? <Link href={`/d/accounts/${p.accountId}`}>{p.account}</Link> : p.account),
                p.accountSector,
                p.ownerName && <>owned by {p.ownerName}</>,
                <>added {fmtDate(p.createdAt)}{p.createdByName && <> by {p.createdByName}</>}</>,
              ]}
            />
          </div>
        </div>
      </div>

      <MorphBody><RecordGrid entity="contact" cardMap={cardMap} /></MorphBody>
    </>
  );
}

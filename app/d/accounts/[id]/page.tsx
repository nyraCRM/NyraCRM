import { AskRecord } from "@/components/crm/AskNyra";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { AvG, MetaLine, Ring, StatusBadge } from "@/components/crm/primitives";
import NewContact from "@/components/deals/NewContact";
import EnrichAccount from "@/components/deals/EnrichAccount";
import LogActivity from "@/components/crm/LogActivity";
import Timeline from "@/components/crm/Timeline";
import CustomFieldsCard from "@/components/crm/CustomFieldsCard";
import EditableCard from "@/components/crm/EditableCard";
import RecordGrid from "@/components/crm/RecordGrid";
import ActivityTilesCard from "@/components/crm/cards/ActivityTilesCard";
import AccountContactsListCard from "@/components/crm/cards/AccountContactsListCard";
import OpportunitiesListCard from "@/components/crm/cards/OpportunitiesListCard";
import ExtraFieldsSection from "@/components/crm/ExtraFieldsSection";
import { ACCOUNT_LIFECYCLE_STATUSES } from "@/lib/crm-data";
import { fmtDate, fmtDateTime } from "@/lib/format-date";
import { getAccountDetail } from "@/lib/data/deals";
import { hasDb, getDb } from "@/lib/db/client";
import { listFieldDefs, toFieldCfgs, RESERVED_FIELD_KEYS, canSeeField } from "@/lib/db/custom-fields";
import { getCurrentCurrency } from "@/lib/db/org-settings";
import { DEFAULT_LAYOUTS } from "@/lib/record-layout/defaults";
import { getCurrentUser } from "@/lib/auth/dal";
import { isAdmin } from "@/lib/auth/rbac";
import type { Role } from "@/lib/auth/config";
import {
  updateAccountDetails,
  updateAccountAdditionalDetails,
  logAccountActivity,
  updateAccountActivity,
  deleteAccountActivity,
  updateAccountActivityFields,
  updateAccountContactsFields,
  updateAccountOpportunitiesFields,
  updateAccountTimelineFields,
} from "@/app/d/actions";
import { MorphAvatar, MorphBody, MorphName } from "@/components/crm/RecordMorph";

export const dynamic = "force-dynamic";

const LIFECYCLE = ACCOUNT_LIFECYCLE_STATUSES;
// account-level fields already surface as typed display (sector/hq/fit score/LinkedIn) — don't
// repeat them in the generic custom-field list.
const DUPLICATED_KEYS = RESERVED_FIELD_KEYS.account;

export default async function AccountDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  const [a, rawFieldDefs, currency] = await Promise.all([
    getAccountDetail(id),
    hasDb() ? listFieldDefs(getDb(), "account") : Promise.resolve([]),
    getCurrentCurrency(),
  ]);
  if (!a) notFound();

  // M128 — field-level permission chokepoint (see app/o/leads/[id]/page.tsx's identical comment).
  const role: Role = user?.role ?? "Read-only";
  const fieldDefs = rawFieldDefs.filter((f) => canSeeField(role, f));

  const nonDuplicateFieldDefs = fieldDefs.filter((f) => !DUPLICATED_KEYS.has(f.key));
  const linkedinCompanyPage = (a.customFields as { linkedin_company_page?: string } | null)?.linkedin_company_page;

  const admin = Boolean(user && isAdmin(user.role));
  const locked = a.systemCreated && !admin;

  // M127: "Details" section is admin-configurable, same treatment as Lead's Contact
  // details/Progression cards — DUPLICATED_KEYS (sector/hq/fit_score/linkedin_company_page) still
  // always lands here regardless of section (each has its own bespoke read-only row below), a new
  // admin field pointed at this section joins them.
  const DETAILS_SECTION = "account.details";
  const ACTIVITY_SECTION = "account.activity";
  const CONTACTS_SECTION = "account.contacts";
  const OPPORTUNITIES_SECTION = "account.opportunities";
  const TIMELINE_SECTION = "account.timeline";
  const ADDITIVE_SECTIONS = new Set([DETAILS_SECTION, ACTIVITY_SECTION, CONTACTS_SECTION, OPPORTUNITIES_SECTION, TIMELINE_SECTION]);
  const detailsFieldDefs = fieldDefs.filter((f) => DUPLICATED_KEYS.has(f.key) || f.section === DETAILS_SECTION);
  const extraDetailsDefs = detailsFieldDefs.filter((f) => !DUPLICATED_KEYS.has(f.key));
  const activityFieldDefs = fieldDefs.filter((f) => f.section === ACTIVITY_SECTION);
  const contactsFieldDefs = fieldDefs.filter((f) => f.section === CONTACTS_SECTION);
  const opportunitiesFieldDefs = fieldDefs.filter((f) => f.section === OPPORTUNITIES_SECTION);
  const timelineFieldDefs = fieldDefs.filter((f) => f.section === TIMELINE_SECTION);
  const detailsFields = [
    { name: "name", label: "Company name", required: true, full: true, defaultValue: a.name },
    { name: "domain", label: "Domain", defaultValue: a.domain ?? undefined },
    { name: "lifecycleStatus", label: "Status", type: "select" as const, options: LIFECYCLE.map((v) => ({ value: v, label: v })), defaultValue: a.status },
    ...toFieldCfgs(detailsFieldDefs, a.customFields),
  ];
  const additionalDetailsFields = [
    {
      name: "createdAt", label: "Created date", type: "date" as const,
      defaultValue: a.createdAt ? new Date(a.createdAt).toISOString().slice(0, 10) : undefined,
      disabled: !admin, hint: admin ? undefined : "Admin only",
    },
    ...toFieldCfgs(
      nonDuplicateFieldDefs.filter((f) => !f.section || !ADDITIVE_SECTIONS.has(f.section)),
      a.customFields
    ),
  ];

  const activityTiles = [
    { type: "email", label: "Email", icon: "mail" as const, c: "#1A8AF6", count: a.timeline.filter((i) => i.type === "email").length },
    { type: "call", label: "Call", icon: "phone" as const, c: "#3DD680", count: a.timeline.filter((i) => i.type === "call").length },
    { type: "meeting", label: "Meeting", icon: "calendar" as const, c: "#8B78F5", count: a.timeline.filter((i) => i.type === "meeting").length },
  ];

  const layout = DEFAULT_LAYOUTS.account;
  const spanFor = (cardId: string) => layout.find((e) => e.cardId === cardId)?.span ?? 6;
  const heightFor = (cardId: string) => layout.find((e) => e.cardId === cardId)?.minHeight;

  const cardMap: Record<string, React.ReactNode> = {
    "account.details": (
      <EditableCard
        title="Details"
        fields={detailsFields}
        action={updateAccountDetails.bind(null, a.id)}
        locked={locked}
        editable={hasDb() && Boolean(user)}
        span={spanFor("account.details")}
        minHeight={heightFor("account.details")}
      >
        <div className="card-b fieldgrid">
          <div className="fld">
            <div className="fld-l">Domain</div>
            <div className={a.domain ? "fld-v" : "fld-v unset"}>{a.domain ?? "Not set"}</div>
          </div>
          <div className="fld">
            <div className="fld-l">Sector</div>
            <div className={a.sector ? "fld-v" : "fld-v unset"}>{a.sector || "Not set"}</div>
          </div>
          <div className="fld">
            <div className="fld-l">HQ</div>
            <div className={a.hq ? "fld-v" : "fld-v unset"}>{a.hq || "Not set"}</div>
          </div>
          <div className="fld">
            <div className="fld-l">LinkedIn</div>
            {linkedinCompanyPage ? (
              <a className="fld-v" href={linkedinCompanyPage} target="_blank" rel="noreferrer" style={{ display: "block" }}>
                {linkedinCompanyPage.replace(/^https?:\/\/(www\.)?/, "")}
              </a>
            ) : (
              <div className="fld-v unset">Not set</div>
            )}
          </div>
          <CustomFieldsCard fieldDefs={extraDetailsDefs} values={a.customFields} bare />
        </div>
      </EditableCard>
    ),
    "account.activity": (
      <EditableCard
        title="Activity"
        fields={toFieldCfgs(activityFieldDefs, a.customFields)}
        action={updateAccountActivityFields.bind(null, a.id)}
        locked={locked}
        editable={hasDb() && Boolean(user) && activityFieldDefs.length > 0}
        span={spanFor("account.activity")}
        minHeight={heightFor("account.activity")}
      >
        <ActivityTilesCard tiles={activityTiles} />
      </EditableCard>
    ),
    "account.contacts": (
      <EditableCard
        title="Contacts"
        fields={toFieldCfgs(contactsFieldDefs, a.customFields)}
        action={updateAccountContactsFields.bind(null, a.id)}
        locked={locked}
        editable={hasDb() && Boolean(user) && contactsFieldDefs.length > 0}
        span={spanFor("account.contacts")}
        minHeight={heightFor("account.contacts")}
        headerExtra={
          <>
            <span className="chip">{a.contacts.length}</span>
            {hasDb() && user && <NewContact accountId={a.id} />}
          </>
        }
      >
        <div style={{ padding: "4px 0" }}>
          <AccountContactsListCard items={a.contacts} />
        </div>
      </EditableCard>
    ),
    "account.opportunities": (
      <EditableCard
        title="Opportunities"
        fields={toFieldCfgs(opportunitiesFieldDefs, a.customFields)}
        action={updateAccountOpportunitiesFields.bind(null, a.id)}
        locked={locked}
        editable={hasDb() && Boolean(user) && opportunitiesFieldDefs.length > 0}
        span={spanFor("account.opportunities")}
        minHeight={heightFor("account.opportunities")}
        headerExtra={<span className="chip">{a.opportunities.length}</span>}
      >
        <div style={{ padding: "4px 0" }}>
          <OpportunitiesListCard items={a.opportunities} currency={currency} />
        </div>
      </EditableCard>
    ),
    "account.additional_details": (
      <EditableCard
        title="Additional details"
        fields={additionalDetailsFields}
        action={updateAccountAdditionalDetails.bind(null, a.id)}
        locked={locked}
        editable={hasDb() && Boolean(user)}
        span={spanFor("account.additional_details")}
        minHeight={heightFor("account.additional_details")}
      >
        <CustomFieldsCard
          fieldDefs={nonDuplicateFieldDefs.filter((f) => !f.section || !ADDITIVE_SECTIONS.has(f.section))}
          values={a.customFields}
          entityFieldDefs={rawFieldDefs}
          excludeKeys={DUPLICATED_KEYS}
          systemFields={[
            { label: "Created date", value: fmtDateTime(a.createdAt) },
            { label: "Created by", value: a.createdByName ?? "—" },
            { label: "Activity", value: a.timeline[0]?.date ?? "—" },
          ]}
        />
      </EditableCard>
    ),
    "account.timeline": (
      <div className="card" style={{ gridColumn: `span ${spanFor("account.timeline")}`, minHeight: heightFor("account.timeline") }}>
        <div className="card-h">
          <h2>Timeline</h2>
          {hasDb() && user && (
            <div className="r">
              <LogActivity targetLabel={a.name} action={logAccountActivity.bind(null, a.id)} />
            </div>
          )}
        </div>
        <div style={{ padding: "4px 0" }}>
          <Timeline
            items={a.timeline}
            editAction={hasDb() && user ? updateAccountActivity.bind(null, a.id) : undefined}
            deleteAction={hasDb() && user ? deleteAccountActivity.bind(null, a.id) : undefined}
          />
        </div>
        <ExtraFieldsSection
          fieldDefs={timelineFieldDefs}
          fieldCfgs={toFieldCfgs(timelineFieldDefs, a.customFields)}
          values={a.customFields}
          editable={hasDb() && Boolean(user) && !locked}
          onSave={updateAccountTimelineFields.bind(null, a.id)}
        />
      </div>
    ),
  };

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <Link href="/d/accounts" className="back">
          <Icon name="arrowleft" />
          Accounts
        </Link>
        {hasDb() && user && (
          <div style={{ display: "flex", gap: 8 }}>
            <EnrichAccount
              accountId={a.id}
              accountName={a.name}
              accountDomain={a.domain}
              lifecycleStatus={a.status}
              fieldDefs={fieldDefs}
              customFields={a.customFields}
            />
          </div>
        )}
      </div>

      <div style={{ height: 12 }} />
      <div className="card" style={{ padding: 22, position: "relative", overflow: "hidden" }}>
        <div className="record-identity">
          <AskRecord object="accounts" id={a.id} name={a.name || "Unnamed record"} />
          <MorphAvatar kind="account" id={a.id}><AvG name={a.name} i={0} s={46} /></MorphAvatar>
          <div style={{ minWidth: 0 }}>
            <MorphName kind="account" id={a.id}><h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>{a.name}</h1></MorphName>
            <MetaLine
              parts={[
                a.sector,
                a.hq,
                a.ownerName && <>owned by {a.ownerName}</>,
                <>added {fmtDate(a.createdAt)}{a.createdByName && <> by {a.createdByName}</>}</>,
              ]}
            />
          </div>
          <div className="record-identity-actions">
            <Ring sc={a.score} />
            <StatusBadge s={a.status} />
          </div>
        </div>
      </div>

      <MorphBody><RecordGrid entity="account" cardMap={cardMap} /></MorphBody>
    </>
  );
}

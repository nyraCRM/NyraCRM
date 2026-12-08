/* Seed reference data + leads from the existing demo dataset (lib/crm-data.ts).
   The current hardcoded data becomes the first DB seed, so nothing changes visually. */
import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import {
  companies,
  contacts as demoContacts,
  leads as demoLeads,
  opps as demoOpps,
  products as demoProducts,
  msas as demoMsas,
} from "../crm-data";
import {
  accounts,
  contacts,
  leadSources,
  leadStatuses,
  leads,
  opportunities,
  opportunityContacts,
  opportunityStages,
  commercialDocuments,
  products,
  msas,
  users,
} from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

const LEAD_STATUSES = [
  { label: "Open", color: "#969696", position: 0, systemRole: "open" },
  { label: "Working", color: "#1A8AF6", position: 1, systemRole: "working" },
  { label: "Demo Booked", color: "#3DD680", position: 2, systemRole: "demo_booked" },
  { label: "Pending Qualification", color: "#8B78F5", position: 3, systemRole: "pending_qualification" },
  { label: "Disqualified", color: "#EF4444", position: 4, systemRole: "disqualified" },
];
const LEAD_SOURCES = ["Sequence", "Referral", "Inbound", "Event", "Manual"].map(
  (label, i) => ({ label, position: i })
);
// M159 — mirrors lib/db/opportunity-stages.ts's ROLE_DEFAULTS (hand-duplicated here, same
// convention LEAD_STATUSES above already uses rather than importing).
const OPP_STAGES = [
  { label: "Demo Done", color: "#E24AF2", position: 0, systemRole: "demo_done", probability: 10 },
  { label: "Qualified", color: "#1A8AF6", position: 1, systemRole: "qualified", probability: 30 },
  { label: "Technical Validation", color: "#EC4899", position: 2, systemRole: "technical_validation", probability: 45 },
  { label: "Proposal", color: "#8B78F5", position: 3, systemRole: "proposal", probability: 60 },
  { label: "Negotiation", color: "#F28B68", position: 4, systemRole: "negotiation", probability: 75 },
  { label: "Pending Payment", color: "#E6B800", position: 5, systemRole: "pending_payment", probability: 90 },
  { label: "Closed Won", color: "#3DD680", position: 6, systemRole: "closed_won", probability: 100 },
  { label: "Closed Lost", color: "#EF4444", position: 7, systemRole: "closed_lost", probability: 0 },
];
const SEED_USERS = [
  { name: "Prashanth Sridhar", email: "prashanth@example.com", role: "Admin" },
  { name: "Amelia Cross", email: "amelia@example.com", role: "Manager" },
  { name: "Daniel Osei", email: "daniel@example.com", role: "Member" },
];

function splitName(n: string): { firstName: string; lastName: string | null } {
  const p = n.trim().split(/\s+/);
  return { firstName: p[0], lastName: p.slice(1).join(" ") || null };
}
function domainOf(email?: string): string | null {
  return email && email.includes("@") ? email.split("@")[1].toLowerCase() : null;
}

/** Config tables + users + accounts + contacts (no leads). */
export async function seedReference(db: AnyPgDb) {
  await db.insert(leadStatuses).values(LEAD_STATUSES);
  await db.insert(leadSources).values(LEAD_SOURCES);
  await db.insert(opportunityStages).values(OPP_STAGES);
  await db.insert(users).values(SEED_USERS);
  const [admin] = await db
    .select()
    .from(users)
    .where(eq(users.email, "prashanth@example.com"))
    .limit(1);

  const acctIdByCompany: Record<string, string> = {};
  for (const c of companies) {
    const anyContact = demoContacts.find((p) => p.company === c.id && p.email);
    const [row] = await db
      .insert(accounts)
      .values({
        name: c.name,
        domain: domainOf(anyContact?.email),
        lifecycleStatus: c.status,
        ownerId: admin.id,
        createdBy: admin.id,
        customFields: { sector: c.sector, hq: c.hq, employees: c.employees, fit_score: c.score },
      })
      .returning();
    acctIdByCompany[c.id] = row.id;
  }

  const contactIdByDemo: Record<string, string> = {};
  for (const p of demoContacts) {
    const { firstName, lastName } = splitName(p.name);
    const [row] = await db
      .insert(contacts)
      .values({
        firstName,
        lastName,
        email: p.email,
        accountId: acctIdByCompany[p.company],
        ownerId: admin.id,
        createdBy: admin.id,
        customFields: { job_title: p.role },
      })
      .returning();
    contactIdByDemo[p.id] = row.id;
  }
  return { adminId: admin.id, acctIdByCompany, contactIdByDemo };
}

/** Leads derived from the demo leads[] (references a contact, or has inline name/company). */
export async function seedLeads(db: AnyPgDb) {
  const [admin] = await db
    .select()
    .from(users)
    .where(eq(users.email, "prashanth@example.com"))
    .limit(1);
  const statusRows = await db.select().from(leadStatuses);
  const statusId = (label: string) =>
    statusRows.find((s) => s.label === label)?.id ?? statusRows[0].id;
  const [sequenceSource] = await db
    .select()
    .from(leadSources)
    .where(eq(leadSources.label, "Sequence"))
    .limit(1);

  for (const l of demoLeads) {
    const linked = l.contact ? demoContacts.find((c) => c.id === l.contact) : undefined;
    const displayName = linked?.name ?? l.name!;
    const { firstName, lastName } = splitName(displayName);
    const org = linked
      ? companies.find((c) => c.id === linked.company)!.name
      : l.companyName!;
    await db.insert(leads).values({
      firstName,
      email: linked?.email ?? null,
      statusId: statusId(l.leadStatus),
      sourceId: sequenceSource?.id ?? null,
      leadOwnerId: admin.id,
      enrichmentStatus: l.enrich,
      outreachStatus: l.status,
      createdBy: admin.id,
      customFields: { last_name: lastName, organisation: org, job_title: linked?.role ?? l.role ?? null },
    });
  }
}

type SeedRefResult = {
  adminId: string;
  acctIdByCompany: Record<string, string>;
  contactIdByDemo: Record<string, string>;
};

/** Deals: catalog + opportunities (+ their contacts, documents) + MSAs, from the demo dataset. */
export async function seedDeals(db: AnyPgDb, ref: SeedRefResult) {
  const stageRows = await db.select().from(opportunityStages);
  const stageId = (label: string) =>
    stageRows.find((s: { label: string; id: string }) => s.label === label)?.id ?? stageRows[0].id;

  await db.insert(products).values(
    demoProducts.map((p) => ({
      sku: p.sku,
      name: p.name,
      listPrice: p.price,
      unit: p.unit,
      billingFrequency: p.freq,
      productLine: p.line,
      active: p.active,
      createdBy: ref.adminId,
    }))
  );

  const oppIdByDemo: Record<string, string> = {};
  for (const o of demoOpps) {
    const [row] = await db
      .insert(opportunities)
      .values({
        name: o.name,
        accountId: ref.acctIdByCompany[o.company],
        stageId: stageId(o.stage),
        // estimated deals hold a gut figure in estimatedValue; quoted deals derive `value`.
        value: o.estimated ? null : o.value,
        estimatedValue: o.estimated ? o.value : null,
        ownerId: ref.adminId,
        createdBy: ref.adminId,
      })
      .returning();
    oppIdByDemo[o.id] = row.id;

    for (const cid of o.contacts) {
      await db.insert(opportunityContacts).values({
        opportunityId: row.id,
        contactId: ref.contactIdByDemo[cid],
        isPrimary: cid === o.primary,
      });
    }

    if (o.doc && o.docNo) {
      await db.insert(commercialDocuments).values({
        opportunityId: row.id,
        status: o.doc,
        documentNumber: o.docNo,
        subtotal: o.value,
        total: o.value,
      });
    }
  }

  await db.insert(msas).values(
    demoMsas.map((m) => ({
      opportunityId: oppIdByDemo[m.opp],
      accountId: ref.acctIdByCompany[m.company],
      documentNumber: m.docNo,
      status: m.status,
      termMonths: m.term,
      contractValue: m.value,
      autoRenew: m.autoRenew,
      createdBy: ref.adminId,
    }))
  );
}

export async function seedAll(db: AnyPgDb) {
  const ref = await seedReference(db);
  await seedLeads(db);
  await seedDeals(db, ref);
}

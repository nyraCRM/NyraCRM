/* Lead → Opportunity conversion — port of Frappe CRM's convert_to_deal.
   See docs/lead-deal-architecture.md.

   Two deliberate design points:
   1. REUSE over create — resolves an existing Account (by domain, then name) and an
      existing Contact (by email) and attaches to them; only creates new records when
      there is no match. Callers may also pass an explicit account/contact to link to.
   2. A SINGLE validation gate — checkConvertible() is the one chokepoint. It is permissive
      today; every future precondition (booked demo, completed enrichment, ICP threshold,
      verified email, …) gets added to CONVERSION_RULES and nowhere else. */
import { eq, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import {
  accounts,
  contacts,
  leads,
  opportunities,
  opportunityContacts,
  type Lead,
  type Account,
  type Contact,
} from "./schema";
import { getOrCreateStageByRole } from "./opportunity-stages";

// Accepts any Drizzle Postgres db (postgres-js in prod, pglite in tests).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

// Lead's non-structural attributes now live in customFields JSONB, not typed columns.
type CF = Record<string, unknown>;
function cf(row: { customFields: unknown }): CF {
  return (row.customFields as CF | null) ?? {};
}
function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}
function nonNull(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v != null && v !== ""));
}

export type ConvertOptions = {
  accountId?: string; // force-link to an existing account
  contactId?: string; // force-link to an existing contact
  name?: string; // opportunity name
  estimatedValue?: number;
  actorId?: string; // user performing the conversion (createdBy)
};

export type ConvertContext = { lead: Lead; account: Account | null; contact: Contact | null };
export type Rule = (ctx: ConvertContext) => string | null; // return a reason string to block

/* The conversion gate. Permissive today. FUTURE preconditions get appended here ONLY. */
export const CONVERSION_RULES: Rule[] = [
  ({ lead }) => (lead.firstName && lead.firstName.trim() ? null : "Lead has no name"),
  ({ account }) => (account ? null : "No company to attach the opportunity to"),
  // FUTURE (disabled):
  // ({ lead }) => (lead.outreachStatus === "Meeting booked" ? null : "No booked demo yet"),
  // ({ lead }) => (lead.enrichmentStatus === "Enriched" ? null : "Lead is not enriched"),
  // ({ lead }) => ((lead.icpScore ?? 0) >= 6 ? null : "ICP score below threshold"),
];

export function checkConvertible(ctx: ConvertContext): { ok: boolean; reasons: string[] } {
  const reasons = CONVERSION_RULES.map((r) => r(ctx)).filter((x): x is string => Boolean(x));
  return { ok: reasons.length === 0, reasons };
}

export class ConversionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConversionError";
  }
}
export class ConversionBlockedError extends Error {
  reasons: string[];
  constructor(reasons: string[]) {
    super("Lead cannot be converted: " + reasons.join("; "));
    this.name = "ConversionBlockedError";
    this.reasons = reasons;
  }
}

export type ConvertResult = {
  opportunityId: string;
  accountId: string;
  contactId: string;
  accountCreated: boolean;
  contactCreated: boolean;
};

function deriveDomain(lead: Lead): string | null {
  const website = str(cf(lead).website);
  if (website) {
    const d = website.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").trim();
    if (d) return d.toLowerCase();
  }
  if (lead.email && lead.email.includes("@")) return lead.email.split("@")[1].toLowerCase();
  return null;
}

export async function convertLeadToOpportunity(
  db: AnyPgDb,
  leadId: string,
  opts: ConvertOptions = {}
): Promise<ConvertResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (db as any).transaction(async (tx: any) => {
    const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId)).limit(1);
    if (!lead) throw new ConversionError("Lead not found");
    if (lead.converted) throw new ConversionError("Lead is already converted");

    // ---- resolve Account: explicit → domain → name → create ----
    let account: Account | null = null;
    let accountCreated = false;
    if (opts.accountId) {
      [account] = await tx.select().from(accounts).where(eq(accounts.id, opts.accountId)).limit(1);
      if (!account) throw new ConversionError("Target account not found");
    } else {
      const domain = deriveDomain(lead);
      const organisation = str(cf(lead).organisation);
      if (domain) {
        [account] = await tx.select().from(accounts).where(eq(accounts.domain, domain)).limit(1);
      }
      if (!account && organisation) {
        [account] = await tx
          .select()
          .from(accounts)
          .where(sql`lower(${accounts.name}) = lower(${organisation})`)
          .limit(1);
      }
      if (!account && (organisation || domain)) {
        [account] = await tx
          .insert(accounts)
          .values({
            name: organisation || domain!,
            domain: domain,
            ownerId: lead.leadOwnerId ?? null,
            createdBy: opts.actorId ?? lead.createdBy ?? null,
            customFields: nonNull({ sector: cf(lead).industry, employees: cf(lead).no_of_employees }),
          })
          .returning();
        accountCreated = true;
      }
    }

    // ---- resolve Contact: explicit → email → create ----
    let contact: Contact | null = null;
    let contactCreated = false;
    if (opts.contactId) {
      [contact] = await tx.select().from(contacts).where(eq(contacts.id, opts.contactId)).limit(1);
      if (!contact) throw new ConversionError("Target contact not found");
    } else if (lead.email && lead.email.trim()) {
      [contact] = await tx
        .select()
        .from(contacts)
        .where(sql`lower(${contacts.email}) = lower(${lead.email})`)
        .limit(1);
      if (contact) {
        // Cascade the lead's enrichment onto the matched contact for whatever it doesn't
        // already have on file — never clobber a value the contact already has. verifiedPhone
        // (typed, E.164-normalized — see lib/leads/phone.ts) takes priority over the legacy
        // customFields.mobile/phone a CSV import may have left; verifiedEmail (Prospeo — see
        // lib/prospeo/) had no cascade path at all before this (docs/object-fields.md Appendix B
        // documented it as a target but it was never actually wired). lastName is typed on
        // Contact but only ever a customFields.last_name string on Lead (Lead's non-structural
        // attributes live in customFields, not typed columns — see this file's own header note);
        // the new-contact branch below already reads it, this cascades it onto a matched
        // existing contact the same way.
        const patch: Record<string, unknown> = {};
        if (!contact.accountId && account) patch.accountId = account.id;
        if (!str(contact.lastName) && str(cf(lead).last_name)) patch.lastName = str(cf(lead).last_name);
        const existingPhone = str(cf(contact).phone) ?? str(cf(contact).mobile);
        const leadPhone = lead.verifiedPhone ?? str(cf(lead).mobile) ?? str(cf(lead).phone);
        const existingVerifiedEmail = str(cf(contact).verifiedEmail);
        const cfPatch: Record<string, unknown> = {};
        if (!existingPhone && leadPhone) cfPatch.phone = leadPhone;
        if (!existingVerifiedEmail && lead.verifiedEmail) cfPatch.verifiedEmail = lead.verifiedEmail;
        if (Object.keys(cfPatch).length) patch.customFields = { ...cf(contact), ...cfPatch };
        if (Object.keys(patch).length) {
          await tx.update(contacts).set(patch).where(eq(contacts.id, contact.id));
          contact = { ...contact, ...patch };
        }
      }
    }
    if (!contact) {
      [contact] = await tx
        .insert(contacts)
        .values({
          firstName: lead.firstName,
          lastName: str(cf(lead).last_name),
          email: lead.email ?? null,
          accountId: account?.id ?? null,
          ownerId: account?.ownerId ?? lead.leadOwnerId ?? null, // mirror the account
          createdBy: opts.actorId ?? lead.createdBy ?? null,
          customFields: nonNull({
            job_title: cf(lead).job_title,
            phone: lead.verifiedPhone ?? cf(lead).mobile ?? cf(lead).phone,
            linkedin: cf(lead).linkedin,
            verifiedEmail: lead.verifiedEmail,
          }),
        })
        .returning();
      contactCreated = true;
    }

    // ---- validation gate (sees the resolved account/contact) ----
    const check = checkConvertible({ lead, account, contact });
    if (!check.ok) throw new ConversionBlockedError(check.reasons);
    if (!account) throw new ConversionError("No account resolved"); // defensive; rule guarantees
    if (!contact) throw new ConversionError("No contact resolved"); // defensive; always set above

    // ---- create the Opportunity at the seam stage ----
    // M159 — looked up by systemRole, not label (lib/db/opportunity-stages.ts), so renaming the
    // "Demo Done" stage in Admin → Pipeline can never strand lead conversion the way a hardcoded
    // label lookup would. getOrCreateStageByRole also self-heals an unseeded DB instead of
    // throwing, so this can never actually be null.
    const stage = await getOrCreateStageByRole(tx, "demo_done");

    const [opp] = await tx
      .insert(opportunities)
      .values({
        name: opts.name?.trim() || `${account.name} — new opportunity`,
        accountId: account.id,
        stageId: stage.id,
        leadId: lead.id,
        // M147 — carries the lead's own source forward rather than leaving the new opportunity
        // source-less; a direct id copy, not a re-resolve, since lead.sourceId already points at a
        // real lead_sources row (the same table opportunities.sourceId references).
        sourceId: lead.sourceId ?? null,
        estimatedValue: opts.estimatedValue ?? null,
        value: opts.estimatedValue ?? null,
        ownerId: account.ownerId ?? lead.leadOwnerId ?? null, // always mirror the account owner
        createdBy: opts.actorId ?? lead.createdBy ?? null,
      })
      .returning();

    await tx
      .insert(opportunityContacts)
      .values({ opportunityId: opp.id, contactId: contact.id, isPrimary: true });

    // ---- flag the lead (Frappe: converted) ----
    // Status is left untouched — by the time a lead qualifies (Demo Outcome = Qualified,
    // see setDemoOutcome in app/o/leads/actions.ts) it's already on "Demo Booked", and
    // `converted: true` is the authoritative "this lead is done" marker.
    await tx
      .update(leads)
      .set({
        converted: true,
        convertedAccountId: account.id,
        convertedContactId: contact.id,
        updatedAt: new Date(),
      })
      .where(eq(leads.id, lead.id));

    return {
      opportunityId: opp.id,
      accountId: account.id,
      contactId: contact.id,
      accountCreated,
      contactCreated,
    };
  });
}

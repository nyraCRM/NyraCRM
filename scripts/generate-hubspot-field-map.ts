/* One-off generator (M79), checked in for provenance/re-runnability — NOT part of the app build.
   Reads the HubSpot property-export CSVs the user pulled from their portal (one CSV per object)
   and emits lib/hubspot/field-map.ts: the two-way HubSpot↔CRM field mapping plus the exact
   custom-field-def specs the import route (app/api/admin/import-hubspot-fields) creates/extends.

   Run: npx tsx scripts/generate-hubspot-field-map.ts "<path to the export directory>"

   Design, per the approved plan:
   - Only 6 of the 20 exported objects have a home in this CRM's field system: contact, company,
     deal (existing lead/account/contact/opportunity custom fields) and product, quote, invoice
     (new "product"/"document" entity types, M79). The other 14 are recorded object-level as
     UNMAPPED_OBJECTS with a reason — nothing imported for them.
   - A property is USABLE if it isn't Deleted/Read-only-value/Calculated (HubSpot-internal values
     that can never be hand-entered). For contact/company/deal, usable hs_*-namespace properties
     are additionally blanket-skipped (HubSpot system plumbing, not business data) — product/
     quote/invoice are NOT blanket-skipped since almost everything useful there IS hs_*.
   - Every remaining usable property on the 6 mapped objects MUST resolve via CURATED below to a
     builtin column, an existing custom-field key, a new custom-field key, or an explicit skip
     reason — the generator throws on any gap, so the curation below is provably complete rather
     than "whatever I remembered to list."
   - Labels/types/enum options in the emitted FIELD_MAPPINGS come straight from the CSVs (not
     re-typed by hand) — the ~150-option company.industry catalog is exactly why: transcribing
     that by hand is where errors happen.
   - DEF_SPECS (what actually gets created/extended) is computed from NEW_DEFS + EXISTING_DEFS/
     EXTENSIONS below, cross-validated against every customField key CURATED actually references
     (a typo'd key in CURATED throws too — both directions are checked). */

import { readFileSync, readdirSync, writeFileSync } from "fs";
import { join } from "path";

// ---------------------------------------------------------------------------
// Minimal RFC4180 CSV parser — HubSpot's export has descriptions with embedded
// commas/newlines/quotes, so a naive split(",") would corrupt rows.
// ---------------------------------------------------------------------------
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }
    if (c === '"') {
      inQuotes = true;
      i++;
      continue;
    }
    if (c === ",") {
      row.push(field);
      field = "";
      i++;
      continue;
    }
    if (c === "\r") {
      i++;
      continue;
    }
    if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
      continue;
    }
    field += c;
    i++;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.length > 1 || (r.length === 1 && r[0] !== ""));
}

type RawRow = Record<string, string>;

function parseCsvFile(path: string): RawRow[] {
  const rows = parseCsv(readFileSync(path, "utf8"));
  const header = rows[0];
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
}

// ---------------------------------------------------------------------------
// The 6 objects this CRM has a field-capable home for, and the other 14 that don't.
// ---------------------------------------------------------------------------
const MAPPED_OBJECTS: Record<string, string> = {
  contact: "contact",
  company: "account",
  deal: "opportunity",
  product: "product",
  quote: "document",
  invoice: "document",
};

const UNMAPPED_OBJECTS: { object: string; reason: string }[] = [
  { object: "call", reason: "Activities live in interactions (calls/meetings/notes), not a custom-field object." },
  { object: "meeting", reason: "Activities live in interactions (calls/meetings/notes), not a custom-field object." },
  { object: "ticket", reason: "No support/ticketing object exists in this CRM." },
  { object: "order", reason: "No order object exists; commerce is modeled as Quote → Invoice → Receipt (commercial_documents)." },
  { object: "payment", reason: "No payment object exists; commercial_documents tracks paidAt/total only, not individual payments." },
  { object: "subscription", reason: "No subscription object exists; recurring terms live on line_items (termMonths)." },
  { object: "line-item", reason: "line_items is a typed child table of a document, not a custom-field-capable object." },
  { object: "cart", reason: "No cart/checkout object exists in this CRM." },
  { object: "contract", reason: "No contract object exists; MSAs (msas table) are the closest concept and aren't custom-field-capable either." },
  { object: "credit-memo", reason: "No credit-memo object exists." },
  { object: "marketing-email", reason: "No marketing-email object exists; outbound sequencing lives in lemlist, not this CRM." },
  { object: "marketing-event", reason: "No marketing-event object exists." },
  { object: "segment-list", reason: "No list/segment object exists in this CRM." },
  { object: "workflow", reason: "No workflow/automation object exists in this CRM." },
];

// ---------------------------------------------------------------------------
// Note on field types: every def's fieldType (NEW_DEFS/EXISTING_DEFS below) is hand-chosen, not
// auto-derived from the HubSpot property's raw type — most map directly (string->text,
// number->number, bool->checkbox, enumeration->select, datetime/date->date) but several are
// deliberate overrides (e.g. company.industry is HubSpot type "enumeration" with ~150 options but
// stays a free-text "industry" def here — see CURATED's comment there). FIELD_MAPPINGS below still
// records each property's real HubSpot type verbatim, for provenance.
// ---------------------------------------------------------------------------

/** "Label (value); Label 2 (value2)" -> [{label,value}, ...]. Splits each candidate on the LAST
 *  " (" so a label containing its own parentheses doesn't break the parse. Strips a trailing
 *  " [READ-ONLY]" annotation HubSpot adds to some option catalogs (e.g. company.industry). */
function parseOptions(raw: string): { label: string; value: string }[] {
  if (!raw.trim()) return [];
  return raw.split(";").map((part) => {
    const cleaned = part.replace(/\s*\[READ-ONLY\]\s*$/, "").trim();
    const idx = cleaned.lastIndexOf(" (");
    if (idx === -1 || !cleaned.endsWith(")")) return { label: cleaned, value: cleaned };
    return { label: cleaned.slice(0, idx).trim(), value: cleaned.slice(idx + 2, -1).trim() };
  });
}

function isUsable(r: RawRow): boolean {
  return r["Deleted"] !== "true" && r["Read only value"] !== "true" && r["Calculated"] !== "true";
}

// ---------------------------------------------------------------------------
// Curated dispositions — every usable, non-blanket-skipped property on the 6 mapped objects
// resolves here. Keyed by `${object}:${internalName}`.
// ---------------------------------------------------------------------------
type Disposition =
  | { kind: "builtin"; column: string }
  | { kind: "customField"; key: string }
  | { kind: "skip"; reason: string };

const ADDR_SENDER = "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM.";
const ADDR_COUNTERPARTY = "Company/contact address data lives on the Account/Contact, not duplicated onto every document.";
const LOCALE = "Single-language, single-timezone CRM — no locale/timezone concept per record.";
const ESIGN = "No e-signature or online-payment-collection integration in this CRM.";
const NO_DOC_OWNER = "Commercial documents have no owner concept in this CRM (createdBy tracks who created the row, not a business owner).";

const CURATED: Record<string, Disposition> = {
  // ---- contact -> Lead + Contact ----
  "contact:address": { kind: "customField", key: "address" },
  "contact:annualrevenue": { kind: "customField", key: "annual_revenue" },
  "contact:city": { kind: "customField", key: "city" },
  "contact:closedate": { kind: "skip", reason: "Redundant with the deal's own close date; not tracked at contact level in this CRM." },
  "contact:company": { kind: "skip", reason: "Contact's company relationship is the Account link (accountId), not a free-text field — HubSpot's flat 'Company Name' has no analog once a Contact is linked to a structured Account." },
  "contact:company_size": { kind: "skip", reason: "Redundant with the company-level employee count (see company.numberofemployees) and the existing no_of_employees field." },
  "contact:country": { kind: "customField", key: "country" },
  "contact:date_of_birth": { kind: "skip", reason: "B2C personal data, not relevant to a B2B GTM CRM." },
  "contact:degree": { kind: "skip", reason: "B2C education data, not relevant to a B2B GTM CRM." },
  "contact:email": { kind: "builtin", column: "contacts.email" },
  "contact:fax": { kind: "skip", reason: "No fax use case in this CRM." },
  "contact:field_of_study": { kind: "skip", reason: "B2C education data, not relevant to a B2B GTM CRM." },
  "contact:firstname": { kind: "builtin", column: "contacts.firstName" },
  "contact:gender": { kind: "skip", reason: "B2C personal data, not relevant to a B2B GTM CRM." },
  "contact:graduation_date": { kind: "skip", reason: "B2C education data, not relevant to a B2B GTM CRM." },
  "contact:hubspot_owner_id": { kind: "builtin", column: "contacts.ownerId" },
  "contact:industry": { kind: "customField", key: "industry" },
  "contact:job_function": { kind: "customField", key: "job_function" },
  "contact:jobtitle": { kind: "customField", key: "job_title" },
  "contact:lastname": { kind: "customField", key: "last_name" },
  "contact:lifecyclestage": { kind: "skip", reason: "Contact has no lifecycle-stage concept in this CRM; lifecycle lives on the Account and pipeline stage lives on the Lead/Opportunity." },
  "contact:linkedin_account": { kind: "customField", key: "linkedin" },
  "contact:marital_status": { kind: "skip", reason: "B2C personal data, not relevant to a B2B GTM CRM." },
  "contact:message": { kind: "skip", reason: "Form-submission message text, not a profile attribute." },
  "contact:military_status": { kind: "skip", reason: "B2C personal data, not relevant to a B2B GTM CRM." },
  "contact:mobilephone": { kind: "customField", key: "mobile" },
  "contact:numemployees": { kind: "skip", reason: "Different bucket scheme (1-5/5-25/…) than the existing no_of_employees select (1-10/11-50/…) — merging them would corrupt option validation for one object or the other; needs a deliberate decision, not an automatic import." },
  "contact:phone": { kind: "customField", key: "phone" },
  "contact:relationship_status": { kind: "skip", reason: "B2C personal data, not relevant to a B2B GTM CRM." },
  "contact:salutation": { kind: "customField", key: "salutation" },
  "contact:school": { kind: "skip", reason: "B2C education data, not relevant to a B2B GTM CRM." },
  "contact:seniority": { kind: "customField", key: "seniority" },
  "contact:start_date": { kind: "customField", key: "start_date" },
  "contact:state": { kind: "customField", key: "state" },
  "contact:twitterhandle": { kind: "customField", key: "twitterhandle" },
  "contact:website": { kind: "customField", key: "website" },
  "contact:work_email": { kind: "customField", key: "work_email" },
  "contact:zip": { kind: "customField", key: "zip_postal_code" },

  // ---- company -> Account ----
  "company:about_us": { kind: "customField", key: "about_us" },
  "company:address": { kind: "customField", key: "address" },
  "company:address2": { kind: "customField", key: "address2" },
  "company:annualrevenue": { kind: "customField", key: "annual_revenue" },
  "company:city": { kind: "customField", key: "city" },
  "company:closedate": { kind: "skip", reason: "Account has no close-date concept in this CRM; the deal's own close date already covers this." },
  "company:country": { kind: "customField", key: "country" },
  "company:description": { kind: "customField", key: "description" },
  "company:domain": { kind: "builtin", column: "accounts.domain" },
  "company:facebook_company_page": { kind: "skip", reason: "Low-value social link with no in-app usage; only LinkedIn is kept, matching the existing lead/contact LinkedIn precedent." },
  "company:facebookfans": { kind: "skip", reason: "Social-analytics vanity metric, not business data." },
  "company:founded_year": { kind: "customField", key: "founded_year" },
  "company:googleplus_page": { kind: "skip", reason: "Google+ was discontinued; dead field." },
  "company:hubspot_owner_id": { kind: "builtin", column: "accounts.ownerId" },
  "company:industry": { kind: "customField", key: "industry" },
  "company:is_public": { kind: "customField", key: "is_public" },
  "company:lifecyclestage": { kind: "builtin", column: "accounts.lifecycle" },
  "company:linkedin_company_page": { kind: "customField", key: "linkedin_company_page" },
  "company:linkedinbio": { kind: "skip", reason: "Redundant with About Us / LinkedIn Company Page; no dedicated bio field needed." },
  "company:name": { kind: "builtin", column: "accounts.name" },
  "company:numberofemployees": { kind: "customField", key: "employees" },
  "company:phone": { kind: "customField", key: "phone" },
  "company:state": { kind: "customField", key: "state" },
  "company:timezone": { kind: "customField", key: "timezone" },
  "company:total_money_raised": { kind: "customField", key: "total_money_raised" },
  "company:twitterbio": { kind: "skip", reason: "Social-analytics field, not business data." },
  "company:twitterfollowers": { kind: "skip", reason: "Social-analytics vanity metric, not business data." },
  "company:twitterhandle": { kind: "customField", key: "twitterhandle" },
  "company:type": { kind: "customField", key: "type" },
  "company:web_technologies": { kind: "skip", reason: "Auto-detected tech-stack list, not manually meaningful in this CRM." },
  "company:website": { kind: "customField", key: "website" },
  "company:zip": { kind: "customField", key: "zip_postal_code" },

  // ---- deal -> Opportunity ----
  "deal:amount": { kind: "builtin", column: "opportunities.estimatedValue" },
  "deal:closed_lost_reason": { kind: "customField", key: "closed_lost_reason" },
  "deal:closed_won_reason": { kind: "customField", key: "closed_won_reason" },
  "deal:closedate": { kind: "customField", key: "closed_date" },
  "deal:createdate": { kind: "builtin", column: "opportunities.createdAt" },
  "deal:dealname": { kind: "builtin", column: "opportunities.name" },
  "deal:dealstage": { kind: "builtin", column: "opportunities.stageId" },
  "deal:dealtype": { kind: "customField", key: "dealtype" },
  "deal:description": { kind: "customField", key: "description" },
  "deal:hubspot_owner_id": { kind: "builtin", column: "opportunities.ownerId" },
  "deal:pipeline": { kind: "skip", reason: "Single-pipeline CRM (opportunity_stages); HubSpot's multi-pipeline concept has no analog here." },

  // ---- product -> Product (M79) ----
  "product:createdate": { kind: "builtin", column: "products.createdAt" },
  "product:description": { kind: "builtin", column: "products.description" },
  "product:hubspot_owner_id": { kind: "skip", reason: NO_DOC_OWNER.replace("Commercial documents", "Products") },
  "product:name": { kind: "builtin", column: "products.name" },
  "product:price": { kind: "builtin", column: "products.listPrice" },
  "product:recurringbillingfrequency": { kind: "builtin", column: "products.billingFrequency" },
  "product:hs_cost_of_goods_sold": { kind: "customField", key: "cost_of_goods_sold" },
  "product:hs_images": { kind: "skip", reason: "Image asset field; no product-image display surface in this CRM yet." },
  "product:hs_pricing_model": { kind: "customField", key: "pricing_model" },
  "product:hs_product_type": { kind: "customField", key: "product_category" },
  "product:hs_recurring_billing_period": { kind: "skip", reason: "Redundant with Billing frequency (products.billingFrequency); this is HubSpot's own internal billing-engine multiplier." },
  "product:hs_sku": { kind: "builtin", column: "products.sku" },
  "product:hs_status": { kind: "builtin", column: "products.active" },
  "product:hs_url": { kind: "customField", key: "product_url" },

  // ---- quote -> Document (M79) ----
  "quote:hs_approver_id": { kind: "skip", reason: "Quote-approval workflow is a HubSpot feature not modeled in this CRM." },
  "quote:hs_archived": { kind: "skip", reason: "HubSpot soft-delete flag; this CRM has no per-document archive state." },
  "quote:hs_automated_reminders_enabled": { kind: "skip", reason: "Payment-reminder automation, not used." },
  "quote:hs_buyer_billing_address": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "quote:hs_buyer_billing_address2": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "quote:hs_buyer_billing_city": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "quote:hs_buyer_billing_country": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "quote:hs_buyer_billing_country_code": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "quote:hs_buyer_billing_state": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "quote:hs_buyer_billing_state_code": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "quote:hs_buyer_billing_zip": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "quote:hs_change_effective_date": { kind: "skip", reason: "Contract-amendment feature not modeled in this CRM." },
  "quote:hs_comments": { kind: "builtin", column: "commercial_documents.notes" },
  "quote:hs_currency": { kind: "builtin", column: "commercial_documents.currency" },
  "quote:hs_display_tcv_on_quote": { kind: "skip", reason: "Quote-template display toggle; no template engine in this CRM." },
  "quote:hs_enabled_automated_taxes": { kind: "skip", reason: "Tax automation, not used." },
  "quote:hs_esign_enabled": { kind: "skip", reason: ESIGN },
  "quote:hs_expiration_date": { kind: "builtin", column: "commercial_documents.validUntil" },
  "quote:hs_feedback": { kind: "skip", reason: "Buyer feedback on a public quote page; no public quote portal in this CRM." },
  "quote:hs_language": { kind: "skip", reason: LOCALE },
  "quote:hs_locale": { kind: "skip", reason: LOCALE },
  "quote:hs_manually_signed": { kind: "skip", reason: ESIGN },
  "quote:hs_payment_enabled": { kind: "skip", reason: ESIGN },
  "quote:hs_purchase_order_number": { kind: "customField", key: "purchase_order_number" },
  "quote:hs_quote_auth_method": { kind: "skip", reason: "Public quote page access control; no public portal in this CRM." },
  "quote:hs_quote_auth_password": { kind: "skip", reason: "Public quote page access control; no public portal in this CRM." },
  "quote:hs_quote_number": { kind: "builtin", column: "commercial_documents.documentNumber" },
  "quote:hs_quote_owner_id": { kind: "skip", reason: NO_DOC_OWNER },
  "quote:hs_sender_company_address": { kind: "skip", reason: ADDR_SENDER },
  "quote:hs_sender_company_address2": { kind: "skip", reason: ADDR_SENDER },
  "quote:hs_sender_company_city": { kind: "skip", reason: ADDR_SENDER },
  "quote:hs_sender_company_country": { kind: "skip", reason: ADDR_SENDER },
  "quote:hs_sender_company_domain": { kind: "skip", reason: ADDR_SENDER },
  "quote:hs_sender_company_image_url": { kind: "skip", reason: ADDR_SENDER },
  "quote:hs_sender_company_name": { kind: "skip", reason: ADDR_SENDER },
  "quote:hs_sender_company_state": { kind: "skip", reason: ADDR_SENDER },
  "quote:hs_sender_company_zip": { kind: "skip", reason: ADDR_SENDER },
  "quote:hs_sender_email": { kind: "skip", reason: ADDR_SENDER },
  "quote:hs_sender_firstname": { kind: "skip", reason: ADDR_SENDER },
  "quote:hs_sender_image_url": { kind: "skip", reason: ADDR_SENDER },
  "quote:hs_sender_jobtitle": { kind: "skip", reason: ADDR_SENDER },
  "quote:hs_sender_lastname": { kind: "skip", reason: ADDR_SENDER },
  "quote:hs_sender_phone": { kind: "skip", reason: ADDR_SENDER },
  "quote:hs_show_countersignature_box": { kind: "skip", reason: ESIGN },
  "quote:hs_show_signature_box": { kind: "skip", reason: ESIGN },
  "quote:hs_status": { kind: "builtin", column: "commercial_documents.status" },
  "quote:hs_store_payment_method_at_checkout": { kind: "skip", reason: ESIGN },
  "quote:hs_terms": { kind: "customField", key: "terms" },
  "quote:hs_timezone": { kind: "skip", reason: LOCALE },
  "quote:hs_title": { kind: "customField", key: "title" },
  "quote:hs_type": { kind: "customField", key: "quote_type" },
  "quote:hs_uses_company_address_for_billing_address": { kind: "skip", reason: ADDR_COUNTERPARTY },

  // ---- invoice -> Document (M79) ----
  "invoice:hubspot_owner_id": { kind: "skip", reason: NO_DOC_OWNER },
  "invoice:hs_all_assigned_business_unit_ids": { kind: "skip", reason: "Multi-business-unit feature; this is a single-tenant CRM." },
  "invoice:hs_allow_partial_payments": { kind: "customField", key: "allow_partial_payments" },
  "invoice:hs_allowed_payment_methods": { kind: "skip", reason: ESIGN },
  "invoice:hs_amount_billed": { kind: "builtin", column: "commercial_documents.total" },
  "invoice:hs_comments": { kind: "builtin", column: "commercial_documents.notes" },
  "invoice:hs_currency": { kind: "builtin", column: "commercial_documents.currency" },
  "invoice:hs_due_date": { kind: "builtin", column: "commercial_documents.dueDate" },
  "invoice:hs_enable_automated_taxes": { kind: "skip", reason: "Tax automation, not used." },
  "invoice:hs_external_createdate": { kind: "skip", reason: "External-accounting-system sync field; no external integration in this CRM." },
  "invoice:hs_external_invoice_link": { kind: "skip", reason: "Redundant with External ID / PDF URL already on the document." },
  "invoice:hs_external_recipient": { kind: "skip", reason: "External-system contact sync, not used." },
  "invoice:hs_invoice_billable": { kind: "skip", reason: "HubSpot Commerce billing-engine internal flag, not used." },
  "invoice:hs_invoice_date": { kind: "builtin", column: "commercial_documents.issuedAt" },
  "invoice:hs_invoice_status": { kind: "builtin", column: "commercial_documents.status" },
  "invoice:hs_language": { kind: "skip", reason: LOCALE },
  "invoice:hs_locale": { kind: "skip", reason: LOCALE },
  "invoice:hs_net_payment_term": { kind: "customField", key: "net_payment_term" },
  "invoice:hs_number": { kind: "builtin", column: "commercial_documents.documentNumber" },
  "invoice:hs_payment_collection_option": { kind: "skip", reason: ESIGN },
  "invoice:hs_payment_date": { kind: "builtin", column: "commercial_documents.paidAt" },
  "invoice:hs_purchase_order_number": { kind: "customField", key: "purchase_order_number" },
  "invoice:hs_received_by_recipient_date": { kind: "skip", reason: "Delivery-tracking timestamp, not modeled in this CRM." },
  "invoice:hs_recipient_company_address": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "invoice:hs_recipient_company_address2": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "invoice:hs_recipient_company_city": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "invoice:hs_recipient_company_country": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "invoice:hs_recipient_company_country_code": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "invoice:hs_recipient_company_state": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "invoice:hs_recipient_company_zip": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "invoice:hs_recipient_shipping_address": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "invoice:hs_recipient_shipping_address2": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "invoice:hs_recipient_shipping_city": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "invoice:hs_recipient_shipping_country": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "invoice:hs_recipient_shipping_country_code": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "invoice:hs_recipient_shipping_name": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "invoice:hs_recipient_shipping_state": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "invoice:hs_recipient_shipping_zip": { kind: "skip", reason: ADDR_COUNTERPARTY },
  "invoice:hs_sender_company_address": { kind: "skip", reason: ADDR_SENDER },
  "invoice:hs_sender_company_address2": { kind: "skip", reason: ADDR_SENDER },
  "invoice:hs_sender_company_city": { kind: "skip", reason: ADDR_SENDER },
  "invoice:hs_sender_company_country": { kind: "skip", reason: ADDR_SENDER },
  "invoice:hs_sender_company_domain": { kind: "skip", reason: ADDR_SENDER },
  "invoice:hs_sender_company_logo_url": { kind: "skip", reason: ADDR_SENDER },
  "invoice:hs_sender_company_name": { kind: "skip", reason: ADDR_SENDER },
  "invoice:hs_sender_company_state": { kind: "skip", reason: ADDR_SENDER },
  "invoice:hs_sender_company_zip": { kind: "skip", reason: ADDR_SENDER },
  "invoice:hs_store_payment_method_at_checkout": { kind: "skip", reason: ESIGN },
  "invoice:hs_tax_id": { kind: "skip", reason: "Tax-registration/compliance field; not needed at this CRM's current stage." },
  "invoice:hs_timezone": { kind: "skip", reason: LOCALE },
  "invoice:hs_title": { kind: "customField", key: "title" },
};

// ---------------------------------------------------------------------------
// Existing custom_field_defs (live in prod as of M78 — see drizzle/0008, 0014, 0015, 0021) and
// which additional entity types this import needs to add to each. Empty EXTENSIONS = the def
// already fully covers what's needed (included for completeness/idempotence visibility only).
// ---------------------------------------------------------------------------
type DefMeta = { label: string; fieldType: string; options?: { label: string; value: string }[]; entityTypes: string[] };

const EXISTING_DEFS: Record<string, DefMeta> = {
  job_title: { label: "Job title", fieldType: "text", entityTypes: ["lead", "contact"] },
  phone: { label: "Phone", fieldType: "text", entityTypes: ["lead", "contact"] },
  linkedin: { label: "LinkedIn", fieldType: "text", entityTypes: ["lead", "contact"] },
  mobile: { label: "Mobile", fieldType: "text", entityTypes: ["lead"] },
  last_name: { label: "Last name", fieldType: "text", entityTypes: ["lead"] },
  organisation: { label: "Organisation", fieldType: "text", entityTypes: ["lead"] },
  website: { label: "Website", fieldType: "text", entityTypes: ["lead"] },
  industry: { label: "Industry", fieldType: "text", entityTypes: ["lead"] },
  territory: { label: "Territory", fieldType: "text", entityTypes: ["lead"] },
  no_of_employees: { label: "No. of employees", fieldType: "select", entityTypes: ["lead"] },
  annual_revenue: { label: "Annual revenue (£)", fieldType: "number", entityTypes: ["lead"] },
  sector: { label: "Sector", fieldType: "text", entityTypes: ["account"] },
  hq: { label: "HQ", fieldType: "text", entityTypes: ["account"] },
  employees: { label: "Employees", fieldType: "text", entityTypes: ["account"] },
  fit_score: { label: "Fit score", fieldType: "number", entityTypes: ["account"] },
  expected_value: { label: "Expected value", fieldType: "number", entityTypes: ["opportunity"] },
  probability: { label: "Probability (%)", fieldType: "number", entityTypes: ["opportunity"] },
  currency: { label: "Currency", fieldType: "text", entityTypes: ["opportunity"] },
  expected_close_date: { label: "Expected close date", fieldType: "date", entityTypes: ["opportunity"] },
  closed_date: { label: "Closed date", fieldType: "date", entityTypes: ["opportunity"] },
  product_type: { label: "Product type", fieldType: "select", entityTypes: ["lead"] },
  lemlist_campaign_status: { label: "Campaign status", fieldType: "text", entityTypes: ["lead"] },
  city: { label: "City", fieldType: "text", entityTypes: ["lead", "account"] },
  state: { label: "State", fieldType: "text", entityTypes: ["lead", "account"] },
  country: { label: "Country", fieldType: "text", entityTypes: ["lead", "account"] },
  // Sentence case + preserve the acronym, same convention as "LinkedIn company page" below —
  // this one used to read "ZIP/Postal Code", the only Title Case outlier in the set.
  zip_postal_code: { label: "ZIP/postal code", fieldType: "text", entityTypes: ["lead", "account"] },
};

/** Entity types this import needs ADDED to each existing key, beyond what's already live. */
const EXTENSIONS: Record<string, string[]> = {
  annual_revenue: ["contact", "account"],
  city: ["contact"],
  country: ["contact"],
  industry: ["contact", "account"],
  last_name: ["contact"],
  mobile: ["contact"],
  phone: ["account"],
  website: ["contact", "account"],
  zip_postal_code: ["contact"],
};

/** Brand-new custom_field_defs this import creates. Options are hand-copied verbatim from the
 *  CSV's Options column for the corresponding property (small, verified lists only — see the
 *  comment above each). Keys that would collide with an existing DIFFERENT-meaning def are
 *  deliberately renamed (product_category, product_url) rather than reusing/overloading it. */
const NEW_DEFS: Record<string, DefMeta> = {
  address: { label: "Address", fieldType: "text", entityTypes: ["contact", "account"] },
  address2: { label: "Address line 2", fieldType: "text", entityTypes: ["account"] },
  job_function: { label: "Job function", fieldType: "text", entityTypes: ["contact"] },
  salutation: { label: "Salutation", fieldType: "text", entityTypes: ["contact"] },
  seniority: { label: "Seniority", fieldType: "text", entityTypes: ["contact"] },
  work_email: { label: "Work email", fieldType: "text", entityTypes: ["contact"] },
  start_date: { label: "Start date", fieldType: "text", entityTypes: ["contact"] },
  about_us: { label: "About us", fieldType: "text", entityTypes: ["account"] },
  founded_year: { label: "Founded year", fieldType: "text", entityTypes: ["account"] },
  is_public: { label: "Is public", fieldType: "checkbox", entityTypes: ["account"] },
  total_money_raised: { label: "Total money raised", fieldType: "text", entityTypes: ["account"] },
  // company.csv "type" options: Prospect (PROSPECT); Partner (PARTNER); Reseller (RESELLER); Vendor (VENDOR); Other (OTHER)
  type: {
    label: "Company type",
    fieldType: "select",
    entityTypes: ["account"],
    options: parseOptions("Prospect (PROSPECT); Partner (PARTNER); Reseller (RESELLER); Vendor (VENDOR); Other (OTHER)"),
  },
  linkedin_company_page: { label: "LinkedIn company page", fieldType: "text", entityTypes: ["account"] },
  timezone: { label: "Time zone", fieldType: "text", entityTypes: ["account"] },
  description: { label: "Description", fieldType: "text", entityTypes: ["account", "opportunity"] },
  twitterhandle: { label: "Twitter handle", fieldType: "text", entityTypes: ["contact", "account"] },
  // deal.csv "dealtype" options: New Business (newbusiness); Existing Business (existingbusiness)
  dealtype: {
    label: "Deal type",
    fieldType: "select",
    entityTypes: ["opportunity"],
    options: parseOptions("New Business (newbusiness); Existing Business (existingbusiness)"),
  },
  closed_lost_reason: { label: "Closed lost reason", fieldType: "text", entityTypes: ["opportunity"] },
  closed_won_reason: { label: "Closed won reason", fieldType: "text", entityTypes: ["opportunity"] },
  cost_of_goods_sold: { label: "Cost of goods sold", fieldType: "number", entityTypes: ["product"] },
  // product.csv "hs_pricing_model" options: Flat (flat); Volume-based (volume); Stair-step (stairstep); Graduated (graduated)
  pricing_model: {
    label: "Pricing model",
    fieldType: "select",
    entityTypes: ["product"],
    options: parseOptions("Flat (flat); Volume-based (volume); Stair-step (stairstep); Graduated (graduated)"),
  },
  // product.csv "hs_product_type" options: Inventory (inventory); Non-Inventory (non_inventory); Service (service)
  // Renamed from HubSpot's "product_type" — that key is already taken by the Lead demo-product def.
  product_category: {
    label: "Product category",
    fieldType: "select",
    entityTypes: ["product"],
    options: parseOptions("Inventory (inventory); Non-Inventory (non_inventory); Service (service)"),
  },
  // Renamed from HubSpot's "hs_url" — avoids overloading the existing lead-scoped "website" def.
  product_url: { label: "Product URL", fieldType: "text", entityTypes: ["product"] },
  purchase_order_number: { label: "Purchase order number", fieldType: "text", entityTypes: ["document"] },
  terms: { label: "Terms", fieldType: "text", entityTypes: ["document"] },
  title: { label: "Title", fieldType: "text", entityTypes: ["document"] },
  // quote.csv "hs_type" options: Initial (INITIAL); Change (CHANGE); Renewal (RENEWAL)
  quote_type: {
    label: "Quote type",
    fieldType: "select",
    entityTypes: ["document"],
    options: parseOptions("Initial (INITIAL); Change (CHANGE); Renewal (RENEWAL)"),
  },
  allow_partial_payments: { label: "Allow partial payments", fieldType: "checkbox", entityTypes: ["document"] },
  net_payment_term: { label: "Net payment term (days)", fieldType: "number", entityTypes: ["document"] },
};

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
type FieldMapping = {
  object: string;
  internalName: string;
  label: string;
  hubspotType: string;
  enumOptions?: { label: string; value: string }[];
  disposition: Disposition;
};

function main() {
  const dir = process.argv[2];
  if (!dir) {
    console.error("Usage: npx tsx scripts/generate-hubspot-field-map.ts <path to HubSpot export dir>");
    process.exit(1);
  }

  const files = readdirSync(dir).filter((f) => f.endsWith(".csv"));
  const mappings: FieldMapping[] = [];
  const referencedKeys = new Set<string>();

  for (const file of files) {
    const object = file.replace(/\.csv$/, "");
    const entityType = MAPPED_OBJECTS[object];
    if (!entityType) continue; // unmapped object — handled via UNMAPPED_OBJECTS, no per-row walk

    const rows = parseCsvFile(join(dir, file));
    for (const r of rows) {
      if (!isUsable(r)) continue;
      const internalName = r["Internal name"];
      if (entityType !== "product" && entityType !== "document" && internalName.startsWith("hs_")) continue; // blanket hs_* skip

      const curatedKey = `${object}:${internalName}`;
      const disposition = CURATED[curatedKey];
      if (!disposition) {
        throw new Error(
          `No curated disposition for "${curatedKey}" (label "${r["Name"]}", type ${r["Type"]}). ` +
            `Add it to CURATED in scripts/generate-hubspot-field-map.ts before regenerating.`
        );
      }
      if (disposition.kind === "customField") referencedKeys.add(disposition.key);

      mappings.push({
        object,
        internalName,
        label: r["Name"],
        hubspotType: r["Type"],
        enumOptions: r["Type"] === "enumeration" ? parseOptions(r["Options"]) : undefined,
        disposition,
      });
    }
  }

  // Cross-validate: every customField key CURATED references must be a real def (existing or new).
  for (const key of referencedKeys) {
    if (!EXISTING_DEFS[key] && !NEW_DEFS[key]) {
      throw new Error(`CURATED references custom-field key "${key}" which isn't in EXISTING_DEFS or NEW_DEFS.`);
    }
  }
  // And flag any NEW_DEFS entry nothing actually points at (dead data).
  for (const key of Object.keys(NEW_DEFS)) {
    if (!referencedKeys.has(key)) {
      throw new Error(`NEW_DEFS has key "${key}" that no CURATED entry references — remove it or fix the reference.`);
    }
  }

  // DEF_SPECS: every touched key (new, or existing-with-an-extension), full desired entityTypes.
  const defSpecs: (DefMeta & { key: string })[] = [];
  for (const [key, meta] of Object.entries(NEW_DEFS)) {
    defSpecs.push({ key, ...meta });
  }
  for (const [key, meta] of Object.entries(EXISTING_DEFS)) {
    if (!referencedKeys.has(key)) continue; // not touched by this import — leave out of DEF_SPECS
    const extra = EXTENSIONS[key] ?? [];
    const fullEntityTypes = [...new Set([...meta.entityTypes, ...extra])];
    defSpecs.push({ key, label: meta.label, fieldType: meta.fieldType, options: meta.options, entityTypes: fullEntityTypes });
  }
  defSpecs.sort((a, b) => a.key.localeCompare(b.key));

  const created = defSpecs.filter((s) => !EXISTING_DEFS[s.key]).length;
  const extended = defSpecs.filter((s) => EXISTING_DEFS[s.key] && (EXTENSIONS[s.key]?.length ?? 0) > 0).length;
  console.log(`Parsed ${files.length} CSVs, ${mappings.length} usable-and-curated properties across ${Object.keys(MAPPED_OBJECTS).length} mapped objects.`);
  console.log(`DEF_SPECS: ${defSpecs.length} total (${created} new, ${extended} extending an existing def, ${defSpecs.length - created - extended} already fully covered).`);

  const out = buildOutputFile(mappings, defSpecs, dir);
  writeFileSync(join(__dirname, "..", "lib", "hubspot", "field-map.ts"), out);
  console.log("Wrote lib/hubspot/field-map.ts");
}

function ts(v: unknown): string {
  return JSON.stringify(v, null, 2);
}

function buildOutputFile(mappings: FieldMapping[], defSpecs: (DefMeta & { key: string })[], sourceDir: string): string {
  const header = `/* GENERATED FILE — do not hand-edit. Regenerate with:
     npx tsx scripts/generate-hubspot-field-map.ts "<path to the export directory>"

   Source: ${sourceDir}
   Generated: ${new Date().toISOString().slice(0, 10)}

   Two-way HubSpot ↔ GTM Engine field mapping (M79). FIELD_MAPPINGS is one row per usable
   HubSpot property across the 6 objects this CRM has a field-capable home for (contact, company,
   deal, product, quote, invoice); DEF_SPECS is the exact set of custom_field_defs this import
   creates or extends (see app/api/admin/import-hubspot-fields and lib/hubspot/import-plan.ts).
   UNMAPPED_OBJECTS records the other 14 exported objects and why nothing was imported for them. */

import type { CustomFieldEntityType } from "@/lib/db/schema";

export type HubSpotObject = "contact" | "company" | "deal" | "product" | "quote" | "invoice";

export type Disposition =
  | { kind: "builtin"; column: string }
  | { kind: "customField"; key: string }
  | { kind: "skip"; reason: string };

export type HubSpotFieldMapping = {
  object: HubSpotObject;
  internalName: string;
  label: string;
  hubspotType: string;
  enumOptions?: { label: string; value: string }[];
  disposition: Disposition;
};

export type DefSpec = {
  key: string;
  label: string;
  fieldType: string;
  options?: { label: string; value: string }[];
  entityTypes: CustomFieldEntityType[];
};
`;

  const mappingsBlock = `export const FIELD_MAPPINGS: HubSpotFieldMapping[] = ${ts(mappings)};\n`;
  const defSpecsBlock = `export const DEF_SPECS: DefSpec[] = ${ts(defSpecs)};\n`;
  const unmappedBlock = `export const UNMAPPED_OBJECTS: { object: string; reason: string }[] = ${ts(UNMAPPED_OBJECTS)};\n`;

  const helpers = `
/** Look up how a HubSpot property maps into this CRM. */
export function crmTargetForHubspotField(object: HubSpotObject, internalName: string): HubSpotFieldMapping | undefined {
  return FIELD_MAPPINGS.find((m) => m.object === object && m.internalName === internalName);
}

/** Reverse lookup: every HubSpot property that feeds a given CRM target — a builtin column path
 *  (e.g. "accounts.domain") or a custom-field key (e.g. "industry"). */
export function hubspotFieldsForCrmTarget(target: string): HubSpotFieldMapping[] {
  return FIELD_MAPPINGS.filter(
    (m) =>
      (m.disposition.kind === "builtin" && m.disposition.column === target) ||
      (m.disposition.kind === "customField" && m.disposition.key === target)
  );
}
`;

  return header + "\n" + mappingsBlock + "\n" + defSpecsBlock + "\n" + unmappedBlock + helpers;
}

main();

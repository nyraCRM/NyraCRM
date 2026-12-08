/* The fixed, non-custom columns on each object — as opposed to admin-defined custom fields
   (lib/db/custom-fields.ts), which live in a record's `customFields` JSONB and are fully
   editable via the admin console. Built-in fields are real schema columns; this list exists
   purely so the admin console can show one complete inventory of every field on an object,
   not just the dynamic ones. Static (matches lib/db/schema.ts) — update by hand if a typed
   column is added/removed there.

   entityType reuses CustomFieldEntityType (schema.ts) rather than its own hand-rolled union —
   the two lists used to drift (this one still had only 4 of the 6 types after product/document
   were added there) until M79 tied them together, so a future 7th entity type fails to compile
   here instead of silently going unlisted. */
import type { CustomFieldEntityType } from "./schema";

export type BuiltinField = {
  label: string;
  entityType: CustomFieldEntityType;
  editableBy: "Anyone with write access" | "Admin only" | "System";
  note?: string;
};

export const BUILTIN_FIELDS: BuiltinField[] = [
  // ---- Lead ----
  { label: "First name", entityType: "lead", editableBy: "Anyone with write access" },
  { label: "Email", entityType: "lead", editableBy: "Anyone with write access" },
  { label: "Phone (verified)", entityType: "lead", editableBy: "Anyone with write access" },
  { label: "Status", entityType: "lead", editableBy: "Anyone with write access" },
  { label: "Source", entityType: "lead", editableBy: "Anyone with write access" },
  { label: "Owner", entityType: "lead", editableBy: "Anyone with write access" },
  { label: "Verified email", entityType: "lead", editableBy: "System", note: "Set by enrichment" },
  { label: "Enrichment status / source", entityType: "lead", editableBy: "System", note: "Set by enrichment" },
  { label: "ICP score", entityType: "lead", editableBy: "Anyone with write access" },
  { label: "Converted", entityType: "lead", editableBy: "System", note: "Set by lead → opportunity conversion" },
  { label: "Demo outcome", entityType: "lead", editableBy: "Anyone with write access", note: "Qualified converts the lead to an Opportunity" },
  { label: "Disqualify category", entityType: "lead", editableBy: "Anyone with write access", note: "Required when Demo outcome is Disqualified" },
  { label: "Disqualify reason", entityType: "lead", editableBy: "Anyone with write access", note: "Required when Demo outcome is Disqualified" },
  { label: "Disqualify competitor", entityType: "lead", editableBy: "Anyone with write access", note: "Optional, only relevant when the reason is \"Chose Competitor\"" },
  { label: "Do Not Contact", entityType: "lead", editableBy: "Anyone with write access", note: "Also set automatically by a Connected + Do not contact call disposition; either path blacklists the phone number" },
  { label: "Created date", entityType: "lead", editableBy: "Admin only" },

  // ---- Account ----
  { label: "Name", entityType: "account", editableBy: "Anyone with write access" },
  { label: "Domain", entityType: "account", editableBy: "Anyone with write access" },
  { label: "Lifecycle status", entityType: "account", editableBy: "Anyone with write access" },
  { label: "Owner", entityType: "account", editableBy: "Anyone with write access" },
  { label: "Created date", entityType: "account", editableBy: "Admin only" },

  // ---- Contact ----
  { label: "First name", entityType: "contact", editableBy: "Anyone with write access" },
  { label: "Last name", entityType: "contact", editableBy: "Anyone with write access" },
  { label: "Email", entityType: "contact", editableBy: "Anyone with write access" },
  { label: "Account", entityType: "contact", editableBy: "Anyone with write access" },
  { label: "Owner", entityType: "contact", editableBy: "Anyone with write access" },
  { label: "Created date", entityType: "contact", editableBy: "Admin only" },

  // ---- Opportunity ----
  { label: "Name", entityType: "opportunity", editableBy: "Anyone with write access" },
  { label: "Account", entityType: "opportunity", editableBy: "Anyone with write access" },
  { label: "Stage", entityType: "opportunity", editableBy: "Anyone with write access" },
  { label: "Estimated value", entityType: "opportunity", editableBy: "Anyone with write access" },
  { label: "Value", entityType: "opportunity", editableBy: "System", note: "Derived from the quote once one exists" },
  { label: "Owner", entityType: "opportunity", editableBy: "Anyone with write access" },
  { label: "Created date", entityType: "opportunity", editableBy: "Admin only" },

  // ---- Product (M79) ----
  { label: "SKU", entityType: "product", editableBy: "Admin only" },
  { label: "Name", entityType: "product", editableBy: "Admin only" },
  { label: "Description", entityType: "product", editableBy: "Admin only" },
  { label: "List price", entityType: "product", editableBy: "Admin only" },
  { label: "Currency", entityType: "product", editableBy: "Admin only" },
  { label: "Unit", entityType: "product", editableBy: "Admin only" },
  { label: "Billing frequency", entityType: "product", editableBy: "Admin only" },
  { label: "Product line", entityType: "product", editableBy: "Admin only" },
  { label: "Active", entityType: "product", editableBy: "Admin only" },
  { label: "Created date", entityType: "product", editableBy: "Admin only" },

  // ---- Document (Quote / Invoice / Receipt, M79) ----
  { label: "Opportunity", entityType: "document", editableBy: "Anyone with write access" },
  { label: "Status", entityType: "document", editableBy: "Anyone with write access", note: "Quote · Invoice · Receipt" },
  { label: "Document number", entityType: "document", editableBy: "Anyone with write access" },
  { label: "Subtotal", entityType: "document", editableBy: "System", note: "Derived from line items; feeds Opportunity.value" },
  { label: "Tax", entityType: "document", editableBy: "Anyone with write access" },
  { label: "Total", entityType: "document", editableBy: "Anyone with write access" },
  { label: "Currency", entityType: "document", editableBy: "Anyone with write access" },
  { label: "Issued date", entityType: "document", editableBy: "Anyone with write access" },
  { label: "Paid date", entityType: "document", editableBy: "Anyone with write access" },
  { label: "Due date", entityType: "document", editableBy: "Anyone with write access" },
  { label: "Valid until", entityType: "document", editableBy: "Anyone with write access" },
  { label: "PDF URL", entityType: "document", editableBy: "Anyone with write access" },
  { label: "External ID", entityType: "document", editableBy: "Anyone with write access", note: "Billing-tool reference" },
  { label: "Notes", entityType: "document", editableBy: "Anyone with write access" },
  { label: "Created date", entityType: "document", editableBy: "Admin only" },
];

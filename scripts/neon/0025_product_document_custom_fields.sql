-- ============================================================================
--  GTM Engine — Neon production: apply migration 0025 (product/document custom fields)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  M79: Products and commercial documents (Quotes/Invoices) become custom-field-capable
--  objects, same as lead/account/contact/opportunity — needed before the HubSpot property
--  import (app/api/admin/import-hubspot-fields) can create defs scoped to "product"/"document".
--  RUN THIS BEFORE DEPLOYING THE M79 BUILD — lib/db/custom-fields.ts's listDiscoveredFields()
--  scans products.custom_fields/commercial_documents.custom_fields unconditionally once the new
--  code is live; without these columns that whole function's single try/catch degrades the admin
--  Fields page's "Discovered" panel to empty for every object, not just these two.
-- ============================================================================

ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "custom_fields" jsonb;
ALTER TABLE "commercial_documents" ADD COLUMN IF NOT EXISTS "custom_fields" jsonb;

-- review — expect both columns present, no rows required to have data yet
SELECT column_name, data_type FROM information_schema.columns
WHERE table_name = 'products' AND column_name = 'custom_fields';
SELECT column_name, data_type FROM information_schema.columns
WHERE table_name = 'commercial_documents' AND column_name = 'custom_fields';

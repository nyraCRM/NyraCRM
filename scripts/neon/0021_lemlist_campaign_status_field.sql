-- ============================================================================
--  GTM Engine — Neon production: apply migration 0021 (Campaign Status field)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  Part of the Lemlist enrollment-webhook build (see docs/lemlist-sync.md, docs/handoff.md).
--  "Lemlist Campaign" (the campaign name) has always been a display-only derived field, resolved
--  live from listCampaigns() and injected into customFields at read time (lib/data/leads.ts) with
--  no registered field def — it only ever surfaced via CustomFieldsCard's "extra keys" fallback.
--  This gives its new sibling, "Campaign Status" (also derived, same read-time injection, key
--  lemlist_campaign_status), a real field def instead — a stable label and a row in Admin →
--  Fields, same treatment as every other Lead field. Nothing writes to this key directly; it's
--  filled in-memory on read the same way lemlist_campaign already is.
-- ============================================================================

INSERT INTO "custom_field_defs" ("key", "label", "field_type", "options", "validation", "required", "entity_types", "position")
VALUES ('lemlist_campaign_status', 'Campaign Status', 'text', NULL::jsonb, NULL::jsonb, false, ARRAY['lead'], 21)
ON CONFLICT ("key") DO NOTHING;

-- review — expect one row
SELECT key, label, field_type, entity_types, position FROM custom_field_defs WHERE key = 'lemlist_campaign_status';

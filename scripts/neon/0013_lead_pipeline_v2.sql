-- ============================================================================
--  GTM Engine — Neon production: apply migration 0013 (lead pipeline v2)
--  Run in the Neon SQL Editor (sandbox can't reach Neon). Idempotent + safe to re-run.
--
--  Two changes, together:
--  1. Adds the Demo Outcome / disqualification columns to `leads` (Qualified auto-converts
--     to an Opportunity; Pending Qualification / Disqualified move the lead's status; a
--     Disqualified lead requires a category + reason, captured here).
--  2. Renames/merges the lead pipeline from the old 6-label set to a new 5-label set:
--       New, In sequence, Replied, Meeting booked, Unqualified, Junk
--       -->
--       Open, Working, Demo Booked, Pending Qualification, Disqualified
--     "In sequence" and "Replied" both merge into "Working"; "Unqualified" and "Junk" both
--     merge into "Disqualified". Existing leads are repointed onto the surviving row BEFORE
--     the now-orphaned rows are deleted, so no lead is ever left with a dangling status_id
--     (leads.status_id is NOT NULL). "Pending Qualification" is genuinely new — no existing
--     lead should already be on it.
-- ============================================================================

-- new leads columns
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "demo_outcome" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "disqualify_category" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "disqualify_reason" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "disqualify_competitor" text;

-- repoint leads off the labels being retired, onto the label they're merging into
-- (run only if both rows exist — a fresh/already-migrated DB may be missing one side)
UPDATE leads SET status_id = (SELECT id FROM lead_statuses WHERE label = 'In sequence')
WHERE status_id = (SELECT id FROM lead_statuses WHERE label = 'Replied')
  AND EXISTS (SELECT 1 FROM lead_statuses WHERE label = 'In sequence')
  AND EXISTS (SELECT 1 FROM lead_statuses WHERE label = 'Replied');

UPDATE leads SET status_id = (SELECT id FROM lead_statuses WHERE label = 'Unqualified')
WHERE status_id = (SELECT id FROM lead_statuses WHERE label = 'Junk')
  AND EXISTS (SELECT 1 FROM lead_statuses WHERE label = 'Unqualified')
  AND EXISTS (SELECT 1 FROM lead_statuses WHERE label = 'Junk');

-- delete the now-orphaned rows (safe: no lead references them anymore)
DELETE FROM lead_statuses WHERE label IN ('Replied', 'Junk');

-- rename + recolor the survivors to the new 5-label set
UPDATE lead_statuses SET label = 'Open',         color = '#969696', position = 0 WHERE label = 'New';
UPDATE lead_statuses SET label = 'Working',      color = '#1A8AF6', position = 1 WHERE label = 'In sequence';
UPDATE lead_statuses SET label = 'Demo Booked',  color = '#3DD680', position = 2 WHERE label = 'Meeting booked';
UPDATE lead_statuses SET label = 'Disqualified', color = '#EF4444', position = 4 WHERE label = 'Unqualified';

-- upsert the full 5-row target set (covers a fresh/unseeded DB too, and adds the genuinely
-- new "Pending Qualification" row)
INSERT INTO lead_statuses (label, color, position) VALUES
  ('Open',                   '#969696', 0),
  ('Working',                '#1A8AF6', 1),
  ('Demo Booked',            '#3DD680', 2),
  ('Pending Qualification',  '#8B78F5', 3),
  ('Disqualified',           '#EF4444', 4)
ON CONFLICT (label) DO UPDATE SET color = EXCLUDED.color, position = EXCLUDED.position;

-- review — expect exactly the five rows above, in position order, and zero leads left
-- pointing at a status_id not in this set
SELECT position, label, color FROM lead_statuses ORDER BY position;
SELECT count(*) AS leads_on_unknown_status FROM leads
WHERE status_id NOT IN (SELECT id FROM lead_statuses);

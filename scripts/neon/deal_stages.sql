-- ============================================================================
--  GTM Engine — set the Opportunity pipeline stages (status-as-data)
--  Run in the Neon SQL Editor. Idempotent + safe to re-run.
--
--  Target order: Demo Booked → Qualified → Proposal → Negotiation →
--                Pending Payment → Closed Won → Closed Lost
--
--  Needed before the first lead conversion (convertLeadToOpportunity looks up
--  the "Demo Booked" stage). It does NOT affect the board columns, which the UI
--  renders from a constant — this only aligns the DB config + conversion.
-- ============================================================================

-- rename the old closing stages if a previous seed used the short names
UPDATE opportunity_stages SET label = 'Closed Won'  WHERE label = 'Won';
UPDATE opportunity_stages SET label = 'Closed Lost' WHERE label = 'Lost';

-- upsert the full ordered set (unique on label)
INSERT INTO opportunity_stages (label, color, position) VALUES
  ('Demo Booked',     '#E24AF2', 0),
  ('Qualified',       '#1A8AF6', 1),
  ('Proposal',        '#8B78F5', 2),
  ('Negotiation',     '#F28B68', 3),
  ('Pending Payment', '#E6B800', 4),
  ('Closed Won',      '#3DD680', 5),
  ('Closed Lost',     '#EF4444', 6)
ON CONFLICT (label) DO UPDATE SET color = EXCLUDED.color, position = EXCLUDED.position;

-- review — expect the seven rows above, in position order
SELECT position, label, color FROM opportunity_stages ORDER BY position;

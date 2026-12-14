WITH ranked AS (
  SELECT opportunity_id, contact_id,
         row_number() OVER (PARTITION BY opportunity_id ORDER BY contact_id) AS n
  FROM opportunity_contacts
  WHERE is_primary
)
UPDATE opportunity_contacts AS oc
SET is_primary = false
FROM ranked AS r
WHERE oc.opportunity_id = r.opportunity_id
  AND oc.contact_id = r.contact_id
  AND r.n > 1;
--> statement-breakpoint
CREATE UNIQUE INDEX "opportunity_contacts_one_primary_idx" ON "opportunity_contacts" ("opportunity_id") WHERE "is_primary" = true;

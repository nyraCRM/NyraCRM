-- M65: dial_queue_items.lemlist_task_id — captured at queue-build time from lemlist's /tasks
-- endpoint, so a logged call (any disposition, manual or auto) can mark the real lemlist task
-- done instead of leaving it open. Null for a lead with no matching pending "phone" task there.
ALTER TABLE "dial_queue_items" ADD COLUMN IF NOT EXISTS "lemlist_task_id" text;

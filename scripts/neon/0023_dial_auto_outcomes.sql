-- M62: dial_auto_outcomes — see lib/db/schema.ts's own comment for the full "why". Records why a
-- PowerDial queue call's REST-created outbound leg ended before a human ever joined (machine
-- detected, or the leg never connected at all — ring timeout/busy/failed/canceled), so the
-- browser can tell that apart from a real, human-connected call that just ended normally, and
-- auto-dispose + advance instead of showing the rep a manual wrap-up for a call nobody was on.
CREATE TABLE IF NOT EXISTS "dial_auto_outcomes" (
	"call_sid" text PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

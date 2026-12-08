# Lemlist ⇄ Engine two-way sync

Lemlist owns **leads and sequences** (all outbound sending). This engine is the **reply and call
surface** — the inbox where email/LinkedIn replies land and (soon) where dialer calls are logged.
The sync is deliberately **asymmetric**, driven by who initiated the change:

| Direction | Mechanism | Why |
|---|---|---|
| **Lemlist → Engine** | **Webhook** (real-time) + reconciliation poll (backstop) | Lemlist tells us the moment a reply/intent/unsub happens |
| **Engine → Lemlist** | **API on user action** | We call lemlist synchronously when a rep replies / logs a call / dispositions |

Polling both ways is the anti-pattern — laggy, rate-limit-hungry, and it races itself. We only poll
as a safety net for missed webhooks.

---

## What's built (slice 1–2: inbound foundation)

- **`interactions` table** (`lib/db/schema.ts`, migration `drizzle/0002`): the unified activity
  timeline for a person — replies, engagement, calls, notes. Keyed to a `lead` and/or `contact`.
  `lemlistActivityId` is **unique** — the idempotency key so a replayed webhook or a reconciliation
  poll can't double-insert. `contacts` also gained `lemlistLeadId`/`lemlistCampaignId` so replies
  still map after a lead converts.
- **`lib/lemlist/client.ts`** — thin API client (HTTP Basic, key as password). `lemlistConfigured()`
  degrades gracefully when no key is set.
- **`lib/lemlist/ingest.ts`** — `ingestLemlistActivity()`: maps a lemlist activity `type` →
  `(channel, direction, kind)`, resolves the local person (by `lemlistLeadId`, then email), and
  upserts idempotently. Shared by the webhook and the (future) poll.
- **`app/api/webhooks/lemlist/route.ts`** — token-guarded `POST` receiver. Fails closed with no
  secret, acks `200` in demo mode (no DB) so lemlist doesn't retry-storm, and swallows per-activity
  errors so one bad row can't replay the batch.

**Verify:** `npm run lemlist:ingest-smoke` (PGlite, no network — mocks the lemlist HTTP call for
the auto-create scenarios) — covers lead-id match, email fallback, idempotent replay, unknown-lead
recording, id-less rejection, and (slice 5, below) auto-create-on-reply/-connection/-positive-mark/
-positive-call-outcome, plus backfill logic including reclassifying a row stored under a stale
pre-fix `kind`. 45 checks, all passing.

### Activity → interaction mapping

| Lemlist `type` | channel | direction | kind |
|---|---|---|---|
| `emailsReplied` | email | inbound | `reply` |
| `linkedinReplied` | linkedin | inbound | `reply` |
| `emailsInterested` / `emailsNotInterested` | email | inbound | `interested` / `not_interested` |
| `emailsUnsubscribed` | email | inbound | `unsubscribed` |
| `emailsBounced` / `emailsFailed` | email | inbound | `bounced` |
| `emailsOpened` / `emailsClicked` | email | inbound | `opened` / `clicked` |
| `emailsSent` / `linkedinSent` | email/linkedin | outbound | `sent` |
| `linkedinInviteAccepted` / `linkedinConnected` / `linkedinAccepted` ⚠️ | linkedin | inbound | `connected` |
| *(any type containing "call"/"phone")* | call | inbound | the raw `type` (or `call_positive`, see below) |

> ⚠️ The `connected` row's lemlist `type` string(s) are a **best guess, not confirmed** against
> fetched docs or a live account (unlike every row above it) — lemlist's public reference didn't
> come up in the session that added this. If LinkedIn-invite-accepted events aren't triggering the
> auto-create behavior below in production, this is the first thing to check: log the real `type`
> lemlist sends for that event and add it to `mapActivityType()` in `lib/lemlist/ingest.ts`.

> **Call outcomes are detected by value, not by `type` string.** A user report ("a lead had call
> activity outcome as connected positive") surfaced that lemlist's call activities weren't handled
> at all — anything not matching a known email/LinkedIn `type` fell into a default case that
> mislabeled it as `channel: "email"`. `isPositiveCallOutcome()` in `lib/lemlist/ingest.ts` now
> checks several plausible field names (`outcome`, `callOutcome`, `disposition`, `result`,
> `status`, `type`) and normalizes the value (case/punctuation stripped) looking for something
> that contains both "connect" and "posit" — so `"Connected - Positive"`, `"connected_positive"`,
> etc. all match regardless of which field lemlist actually puts it in. This is a defensive guess,
> not a confirmed schema — same caveat as the LinkedIn `type` strings above.

> **Body hydration:** the reply webhook signals that a reply happened but doesn't always carry the
> full body. Ingest captures whatever text the event has (`text`/`body`/`message`/…); a later step
> hydrates missing bodies via the lemlist API (`getActivity()` / inbox conversation).

---

## Activate it

1. Set env (`.env.example`): `LEMLIST_API_KEY`, `LEMLIST_WEBHOOK_SECRET` (any strong random string),
   and `DATABASE_URL` (persistence must be on — the receiver drops events in demo mode).
2. Run migrations: `npm run db:migrate` (applies `0002`).
3. Register the webhook(s) — start with replies, then add intent/bounce/unsub:
   ```
   create_webhook({
     targetUrl: "https://<host>/api/webhooks/lemlist?token=<LEMLIST_WEBHOOK_SECRET>",
     type: "emailsReplied"
   })
   create_webhook({ targetUrl: "…same…", type: "linkedinReplied" })
   ```
   (Lemlist: max 200 webhooks/account, no duplicate URLs — vary the `type` per registration.)
4. Health-check the endpoint: `GET /api/webhooks/lemlist` → `{ ok: true, db: true }`.
5. Set `CRON_SECRET` (any strong random string) so Vercel's scheduled request to the
   reconciliation poll (below) is authorized — Vercel sends it automatically as
   `Authorization: Bearer $CRON_SECRET` to routes it invokes via `vercel.json`.
   ⚠️ **Vercel's Hobby plan only runs cron jobs once/day** — the `*/30 * * * *` schedule in
   `vercel.json` needs the Pro plan (or higher) to actually run every 30 minutes; on Hobby it
   silently collapses to a daily run. Adjust the schedule to match your plan.

---

## What's built (slice 3: replies UI + convert seam + pause-on-convert)

- **`lib/data/replies.ts`** — `listReplyViews()`: DB-backed reply feed from `interactions`
  (`direction=inbound`, `kind` in `reply`/`interested`/`not_interested`), joined to the owning
  lead; demo fallback when no DB. `/o/replies` and the dashboard's "Replies to action" widget both
  read from this now (previously always showed static demo data, function was still a stub).
- **Convert-to-opportunity is wired** (`app/o/replies/actions.ts` `convertReply()`): the button on
  each reply now calls the real `convertLeadToOpportunity()` seam (RBAC-gated, audit-logged),
  routes to the new opportunity on success, and flips to "View opportunity" once a lead is
  converted. Previously the seam existed with no UI trigger at all.
- **Pause-on-convert** (`lib/lemlist/client.ts` `pauseLead()`): after a successful conversion, if
  the lead has a `lemlistCampaignId` + email, we best-effort call lemlist to pause that lead in the
  campaign — a lemlist failure never blocks or unwinds the (already-committed) conversion.
  ⚠️ **This endpoint was not verified against a live lemlist account** — no lemlist credentials
  were available in the session that built it. Confirm it works against a real campaign before
  relying on it; if it 404s, check `developer.lemlist.com/api-reference`.
- **Reconciliation poll** (`app/api/cron/integrations/route.ts` + `vercel.json`): scheduled pull of
  `GET /activities` since the newest lemlist-sourced interaction on file (falls back to a 24h
  window on first run), upserted through the same idempotent `ingestLemlistActivity()` the webhook
  uses. No new migration — the cursor is derived from existing data rather than a stored-cursor
  table.

## What's built (slice 4: browse-and-import campaign leads)

- **"Import from Lemlist"** button on `/o/leads` (next to Import CSV, only rendered when
  `LEMLIST_API_KEY` is set): pick a campaign → browse who's enrolled (searchable) → select people
  → import as Leads here. `app/o/leads/lemlist-actions.ts` + `components/crm/LemlistImportModal.tsx`.
- New `lib/lemlist/client.ts` functions: `listCampaigns()`, `getCampaignLeads()`, `getLeadById()`,
  `hydrateLeads()` (batches campaign-lead ids through `getLeadById()` at 15/2s to stay under
  lemlist's 20-req/2s rate limit — the campaign-leads listing only returns sparse `{id, contactId,
  state}`, not a usable name/email/company, so each lead needs a follow-up call to get anything
  displayable).
- Imported leads carry `lemlistLeadId`/`lemlistCampaignId` (now optional fields on
  `createLeadRecord`, previously only set by the conversion seam) so replies keep matching after
  import, and `pauseLead()` can work if the lead is later converted. Company/job-title/etc. land in
  `customFields` like any other lead field (see `docs/object-fields.md` / M14).
- Dedup: an email already on a Lead or Contact is shown as "Already imported" and can't be
  re-selected; the import action re-checks server-side too.

⚠️ **Verification status** — endpoint shapes for `getCampaignLeads()` (`GET /campaigns/{id}/leads/`)
and the `Campaign` object shape were confirmed against lemlist's own fetched API reference pages in
an earlier session, still not tested against a live account. **`listCampaigns()` (`GET /campaigns`,
the plain list without an id) was not** — only the single-campaign variant (`GET /campaigns/{id}`)
was confirmed, and the list endpoint's exact response shape was assumed to match it (same object,
wrapped in an array), following REST convention. Before relying on it, click "Import from Lemlist"
against a real campaign and confirm campaigns actually load; if `listCampaigns()` 404s or returns an
unexpected shape, that's the first thing to check.

✅ **`getLeadById()`'s response shape (`GET /leads?id=...&version=v2`) — confirmed LIVE this
session (2026-08-02) via curl against a real account, and it was WRONG for most of this feature's
life.** It had been assumed flat (fields read directly off the top-level JSON object); the real
response is an **array** with the profile nested under `.variables` — the same shape
`getLeadByEmail()` already parsed correctly. Every field silently came back `null` against the real
API as a result, which meant: "Import from Lemlist" campaign-browse imports were silently skipping
every lead (no `firstName`/`email`), auto-create-a-lead-on-reply/interested/connected/positive-call
couldn't succeed, the matched-lead company backfill on new activity was a no-op, and the
`backfill-lead-organisations` route (below) did nothing for any lead with a `lemlistLeadId` set.
Fixed in `lib/lemlist/client.ts` — `getLeadById()` and `getLeadByEmail()` now share one
`parseLeadItem()` helper against the confirmed real shape. Root-caused from a real user report of
company/website fields not landing on imported leads; see `docs/handoff.md` for the fuller
cross-repo trace (this bug plus a related gap in the S9N Power Dialer's queue-sync path,
`s9n-dialer-companyacct`).

⚠️ **Fixed: serverless timeout on larger campaigns.** `hydrateLeads()` rate-limits at 15 leads per
chunk with a mandatory 2.1s sleep between chunks (to stay under lemlist's 20-req/2s limit), and
`getCampaignLeads()` requests up to 100 leads per campaign. For a 100-lead campaign that's 6
mandatory sleeps = 12.6s on sleeps alone, before any fetch time — past Vercel's 10s default
Function timeout (Hobby plan), so importing from any campaign with roughly 75+ enrolled leads
would silently time out and the modal would never resolve. Fixed by setting `export const
maxDuration = 60` on `app/o/leads/page.tsx` (Server Actions inherit `maxDuration` from the route
they're called from). Reported by the user as "still not able to import leads from Lemlist" —
**not verified against a live account** (still no network access to `api.lemlist.com` from this
sandbox), but the math is deterministic from Vercel's documented default and this code's own
constants, so it should be considered the most likely explanation unless a real campaign import
still fails after this fix ships.

## What's built (slice 5: auto-create a Lead on reply / positive mark / connection / call)

- **`lib/lemlist/ingest.ts`** `ingestLemlistActivity()`: when an activity's `kind` is `reply`
  (email or LinkedIn), `interested` (lemlist's own positive-sentiment mark on a reply), `connected`
  (accepted LinkedIn invite, see the ⚠️ above), or `call_positive` (a call outcome detected as
  positive, see the call-outcome note above), and the person doesn't already match an existing
  Lead or Contact by `lemlistLeadId`/email, a new Lead is created automatically —
  `autoCreateLeadFromActivity()` in the same file, gated on the exported `AUTO_CREATE_KINDS`
  constant. Runs through both the webhook and the reconciliation poll, since both call
  `ingestLemlistActivity()`.
- The new Lead is hydrated from lemlist's own `getLeadById()` (not just whatever fields the
  activity payload happened to carry) so it gets a real firstName/email/company/job title, same
  as the manual "Import from Lemlist" flow. Source label distinguishes which kind triggered it
  (`"Lemlist — replied"` / `"Lemlist — positive reply"` / `"Lemlist — LinkedIn connected"` /
  `"Lemlist — positive call"`) so reps can tell an auto-created lead apart from a
  manually-imported one. Audit-logged as `lead.auto_created_from_lemlist` with `actorId: null`
  (system-initiated, not a rep action).
- **Not** triggered by opens, clicks, sends, "not interested" marks, unsubscribes, bounces, or a
  non-positive call outcome (no answer, voicemail, etc.) — only a reply, a positive-sentiment
  mark, an accepted LinkedIn connection, or a positive call outcome creates a Lead.
- Race tolerance: re-checks for an existing lead (by `lemlistLeadId`, then by the hydrated email)
  immediately before inserting, to narrow — not eliminate — the window where the webhook and the
  reconciliation poll both process a brand-new person's first activity around the same time.
  There's no DB-level unique constraint on `leads.lemlistLeadId` backing this (same as the rest of
  the lemlist integration), so it's best-effort, not airtight.

⚠️ **Only fires on a newly-inserted interaction.** `ingestLemlistActivity()`'s auto-create check
runs after the interaction insert and is gated on that insert actually being new (not a replayed
duplicate of an activity id already on file). Any reply/connection/positive-mark/positive-call that
was already sitting in `interactions` from *before* this slice shipped — or before a kind was added
to `AUTO_CREATE_KINDS` — will never retroactively trigger it. That's what the backfill route below
is for; **run it once after deploying this slice, and again any time `AUTO_CREATE_KINDS` gains a
new kind that wasn't covered before** (this has already happened twice — `interested` and
`call_positive` both shipped after the first version).

### Backfill + diagnose: `/api/admin/backfill-leads`

**Real prod data surfaced a subtlety this route now accounts for:** a row's `kind` column was set
*permanently* by whatever `mapActivityType()`/`isPositiveCallOutcome()` returned **at ingest
time**. A call activity ingested before call-outcome detection existed is stuck on file with
`kind` = the literal lemlist `type` string (e.g. `aircallDone`), even after the code that would
now classify it correctly ships. Filtering by the current `kind` value in SQL — what the first
version of this route did — misses those forever. Both methods below now call `effectiveKind()`,
which re-runs `isPositiveCallOutcome()` against each unmatched row's stored raw payload
(`interactions.meta`) rather than trusting the `kind` column alone.

Route (`app/api/admin/backfill-leads/route.ts`), two methods, same auth
(`Authorization: Bearer $CRON_SECRET`, fails closed with no secret configured):

- **`POST`** — fetches every unmatched lemlist interaction (no `leadId`/`contactId`, has a
  `lemlistLeadId`), computes each row's `effectiveKind()`, and for the ones that land in
  `AUTO_CREATE_KINDS` (imported from `lib/lemlist/ingest.ts` — the single source of truth) runs
  `autoCreateLeadFromActivity()`, then links every matching interaction row (not just the first)
  to the resulting lead. Idempotent: re-running it finds nothing left to do once everything's
  linked.

  ```
  curl -X POST "https://<host>/api/admin/backfill-leads" \
    -H "Authorization: Bearer $CRON_SECRET"
  ```

  Response: `{ ok, scanned, eligible, reclassifiedAsPositiveCall, peopleSeen, created, linked,
  skipped }`. `scanned` = every unmatched lemlist interaction found; `eligible` = how many of
  those actually met an auto-create rule after re-evaluation; `reclassifiedAsPositiveCall` = how
  many only qualified because of the raw-payload re-check (i.e. their stored `kind` alone
  wouldn't have). `skipped` means a lemlist profile didn't hydrate or came back without a usable
  firstName/email — check server logs for which `lemlistLeadId`s those were.

- **`GET`** — read-only diagnostic, no writes. Same `effectiveKind()` re-evaluation as `POST`, but
  only counts/reports — a true dry-run:

  ```
  curl "https://<host>/api/admin/backfill-leads" \
    -H "Authorization: Bearer $CRON_SECRET"
  ```

  Response: `{ ok, totalLemlistInteractions, byKind, withLemlistLeadId, matchedToLead,
  matchedToContact, unmatched, eligibleAfterReevaluation, eligibleByKind, sampleMetaByKind }`.
  - `totalLemlistInteractions: 0` → no lemlist activity has been ingested at all — check whether
    the webhook is actually registered (§ "Activate it" step 3) and whether the reconciliation
    poll has run successfully, before looking at this route any further.
  - `eligibleAfterReevaluation` is what a `POST` would actually act on right now — check this
    *before* running `POST` if you want a preview.
  - `sampleMetaByKind` — one raw activity payload per `kind` seen, useful for confirming which
    field actually carries a call's outcome/disposition (`isPositiveCallOutcome()`'s field-name
    guesses are unconfirmed against real payloads, see above) without needing direct DB access.

⚠️ **Not exercised against a real Postgres/lemlist account from this sandbox** — the
`effectiveKind()`/re-evaluation logic is covered by `npm run lemlist:ingest-smoke` (Scenario N
specifically simulates a row stored under a stale `kind`, the exact shape seen in real prod data),
but the route itself depends on `lib/db/client.ts`'s real-Postgres connection and couldn't be
driven end-to-end here. Trigger it in prod and check the response counts.

## What's built (slice 6: dialer call disposition push-back, M52, corrected in M53)

The other half of the "Engine → Lemlist" row in the table at the top — previously the only
outbound push was `pauseLead()` on lead conversion (slice 3). A native `DialerDrawer`/
`PowerDialQueue` call logged with a real disposition (`lib/dialer/disposition.ts`, M52) now pushes
an equivalent action back to lemlist, so a lead's state there doesn't drift from what actually
happened on the phone:

| Call outcome (`interactions.kind`) | Lemlist action | Function |
|---|---|---|
| `do_not_contact` (Connected + "Do not contact") | Pause by lead id, **and** unsubscribe (durable, all channels — deliberate stronger action, see below) | `pauseLeadById()` + `unsubscribeLead()` |
| `call_positive` (Connected + meeting/demo/interested/existing opp) | Mark interested | `markLeadInterested(campaignId, leadId)` |
| `not_interested` (Connected + no interest/bad fit) | Mark not interested, then pause | `markLeadNotInterested(campaignId, leadId)` + `pauseLeadById()` |
| `bad_number` (wrong number / not in service) | Pause by lead id | `pauseLeadById()` |
| anything else (voicemail, no answer, "connected" with no further outcome) | nothing — no meaningful lemlist-side change | — |

`lib/lemlist/pushback.ts`'s `pushCallOutcomeToLemlist()` is the orchestrator, called from
`lib/db/interactions-write.ts`'s `logManualInteraction()` whenever a call is logged with a real
disposition for a Lead. Skips entirely if the lead has no `lemlistLeadId`/`lemlistCampaignId` (not
a lemlist-sourced lead — nothing to push to) or `LEMLIST_API_KEY` isn't set. Best-effort by design,
same posture as `pauseLead()` — a lemlist failure is logged and swallowed, never blocks or unwinds
the interaction that already committed.

**M53 correction, from reading S9N Power Dialer's real, actively-maintained `update.js`** (the user
granted read access to that repo directly this round): the table above shipped in M52 with two
real mistakes, both fixed once the real source was available to check against.
1. **Wrong key.** Every pause/interested/notInterested call was email-keyed; S9N's real code keys
   all of them by **lemlist lead id**. `pauseLead(campaignId, email)` — the pre-existing function
   used by the unrelated post-conversion pause (slice 3) — is untouched; the new
   `pauseLeadById(leadId)` (`POST /leads/pause/{leadId}`, no campaign in the path at all) is what
   call-disposition push-back actually uses now.
2. **Wrong shape.** `markLeadInterested()` was a single `POST .../interested` endpoint with an
   `{interested: boolean}` body — S9N's real code has two separate, body-less endpoints
   (`.../interested` and `.../notInterested`), now split into `markLeadInterested(campaignId,
   leadId)` / `markLeadNotInterested(campaignId, leadId)`.
3. **Too narrow a trigger.** The pause trigger was `do_not_contact`-only; S9N's real
   `BLACKLIST_TRIGGERS` also pauses on wrong-number/not-in-service and no-interest/bad-fit
   outcomes — widened to match (`bad_number`/`not_interested` kinds now pause too, not just
   `do_not_contact`).

**Confidence now, per endpoint**: `pauseLead()`/`pauseLeadById()`/`markLeadInterested()`/
`markLeadNotInterested()` are all confirmed against S9N's real, working, currently-in-production
code — not independently curled by this session, but a real system's battle-tested behavior
carries real weight. `unsubscribeLead()` is the one endpoint that's still this session's own
guess, unconfirmed either way — S9N itself doesn't unsubscribe even for DNC, only pauses; this app
keeps the stronger action deliberately (a decision already made with the user in M52 given the
legal weight of Do Not Contact, not walked back just because S9N is less strict there). "Mark task
done" (`PATCH /tasks {id, done:true}`) is confirmed real and simple in `update.js` — turns out
easier than assumed when this was first scoped — but still needs a `lemlistTaskId` this app doesn't
fetch/store anywhere; genuine fast-follow, not built.

**Verify:** `npm run lemlist:ingest-smoke` (Scenario S) — mocks both endpoint families
(campaign-scoped and lead-scoped-pause) and confirms the right action fires for each outcome
against the right campaign/lead-id, that `not_interested` doesn't also unsubscribe (only
`do_not_contact` gets that), and that a neutral outcome / a non-lemlist lead / a lead with no
`lemlistLeadId` / a disposition-less manual log all correctly push nothing. **Still not verified
against a real lemlist account** — no credentials available in this session; if `unsubscribeLead()`
404s or silently no-ops against a live campaign, that's the first thing to check
(developer.lemlist.com/api-reference, search "interested").

## What's built (slice 7: lead creation via webhook push, replacing the API-pull import)

Lemlist suggested pushing a webhook instead of this app pulling via `hydrateLeads()` — a good fit
with the "Lemlist → Engine is webhook (primary) + poll (backstop)" principle at the top of this
doc, and it removes the exact rate-limit chunking that caused the M27 timeout bug (slice 4).

**There is no "lead added to campaign" webhook event — confirmed directly from lemlist's own
Create Webhook dialog (its Events dropdown), not guessed.** The full real event catalog is
entirely activity-triggered: `contacted`, `hooked`, `attracted`, `warmed`, `interested`,
`notInterested`, every `emails*`/`linkedin*`/`whatsapp*`/`sms*`/`aircall*`/`api*`/`manual*` variant,
plus campaign-lifecycle events (`paused`, `resumed`, `stopped`, `campaignComplete`) and a handful of
account-level ones (`enrichmentDone`, `callRecordingDone`, etc.) — nothing about a lead joining a
campaign. The original plan for this slice assumed such an event existed (flagged as unconfirmed
at the time, correctly as it turned out) and needed reworking once the real list came back from the
user.

**Practical substitute: first-touch-per-channel events.** `FIRST_TOUCH_TYPES`
(`app/api/webhooks/lemlist/route.ts`) — `emailsSent`, `linkedinSent`, `whatsappMessageSent`,
`smsSent`, `aircallCreated` — are the earliest real signal lemlist actually publishes that a lead
is now live in a campaign, covering every channel a sequence's first step could use (a call-first
sequence's earliest signal is `aircallCreated`, not an email/LinkedIn send — the user caught this
gap in the first draft, which only covered the two most common channels). Semantically this is
*not quite* "enrolled": someone queued but not yet due for their first send won't appear here until
lemlist actually contacts them. Accepted tradeoff — it's the earliest event lemlist genuinely
fires, and arguably fits this app's existing "opportunity earned, not assumed" instinct better than
an artificial enrollment ping would have.

**Dual-dispatch, not a replacement.** `emailsSent`/`linkedinSent` already flowed through
`ingestLemlistActivity()` before this slice (logged as an outbound "sent" interaction on the
timeline) — rerouting them to lead-creation alone would have silently broken that. The webhook
route now does **both** for a `FIRST_TOUCH_TYPES` event: `ingestLemlistLeadAdded()` first (so a
brand-new lead exists by the time the interaction tries to match it), then the existing
`ingestLemlistActivity()` call, unchanged. Every other event type still goes through
`ingestLemlistActivity()` alone, exactly as before this slice.

- **`lib/lemlist/ingest.ts`** `ingestLemlistLeadAdded(db, activity)` — separate from
  `ingestLemlistActivity()` because this isn't a timeline event on its own (no `interactions` row
  written here; the paired `ingestLemlistActivity()` call handles that). Dedup is **email-first**
  (the definitive uniqueness key for this flow, by product decision), falling back to
  `lemlistLeadId` as a secondary match:
  - **No match** → hydrates the full profile via `getLeadById()` and creates a new Lead, same
    shape as `autoCreateLeadFromActivity()` (firstName/email/company/title/`extra` custom fields).
    Audit-logged as `lead.auto_created_from_lemlist_enrollment` (distinct from the
    reply-triggered `lead.auto_created_from_lemlist`, so the two triggers are distinguishable in
    the audit log). **Also queued** (see `queueExistingLead()` below) — an earlier version of this
    left a freshly-created lead un-queued as "out of scope," which meant it never reached a rep
    except via a manual "Build Queue" browse. Fixed after the user asked directly whether a lead
    created this way actually shows up in the dialer.
  - **Match found** → does **not** create a duplicate. Fill-only-if-missing patches
    `lemlistCampaignId` onto the existing lead if it doesn't have one yet (note: the schema stores
    a single `lemlistCampaignId` per lead, so enrollment in a *second* campaign won't overwrite the
    first — a real limitation of the current one-campaign-per-lead schema, not addressed here),
    then also queues them.
  - Both branches funnel through the same `queueExistingLead()` helper (despite the name — it now
    handles both a fresh create and a match) so there's one piece of code deciding "does this lead
    get queued," not two copies that could drift.
- **`lib/db/dial-queue.ts`** `appendToQueue(db, ownerId, leadId)` — **idempotent**: no-ops if the
  lead already has a `pending` row for that owner, otherwise inserts one at the end of the queue
  without touching what's already there (unlike `replaceQueue()`, which always wipes pending rows
  first). The idempotency check is load-bearing, not defensive-for-its-own-sake: `emailsSent`/
  `linkedinSent`/etc. fire on **every** send in a sequence, not just the first, so a lead already
  queued will hit this again on their step-2 follow-up, their step-3 follow-up, and so on — without
  the check, each repeat would insert another row for the same lead, silently inflating the rep's
  queue over the life of the sequence.
  - **Owner-assignment gap — narrowed, see slice 8 below.** `queueExistingLead()` targets whatever
    `leadOwnerId` the lead ends up with; if it has none, the touch is logged and simply not queued
    (no round-robin guess). For a *fresh* creation this is no longer a live gap (see slice 8 — every
    lemlist-sourced create now gets a deterministic owner); it can still bite a *matched* lead whose
    `leadOwnerId` was set to `null` by something outside the lemlist paths.
- **"Campaign Status" field** (new, `lemlist_campaign_status`) — `lib/data/leads.ts`'s
  `campaignNameById()` (which already live-resolves `lemlistCampaignId` → a display name, fixed in
  M36) was extended into `campaignInfoById()`, also carrying each campaign's `status` from
  `listCampaigns()` (`lib/lemlist/client.ts`, `LemlistCampaign.status`). Injected into
  `customFields` at read time exactly like the existing `lemlist_campaign` name field (fill-only-
  if-missing, never persisted) — now backed by a real field def
  (`scripts/neon/0021_lemlist_campaign_status_field.sql`, **reported run in prod by the user, not
  independently verified**) so it gets a stable "Campaign Status" label and a row in Admin →
  Fields, instead of `lemlist_campaign`'s derived-label-fallback treatment.
- **Manual "Import from Lemlist" browse-and-import UI is kept as a backstop**, same role the
  reconciliation poll already plays for activity — the only path that still shows leads enrolled
  but not yet contacted, since there's no webhook signal for that state at all. No changes made to
  it.

**Verify:** `npm run lemlist:ingest-smoke` (Scenarios T–W2) — `listCampaigns()`'s status parsing, a
brand-new touch creating a Lead, a repeat touch not duplicating the Lead and appending it to the
owner's queue, campaign-id no-clobber on a repeat touch, the no-owner skip path not throwing, and
`appendToQueue()` both leaving an existing pending queue undisturbed *and* no-op'ing on a second
call for the same owner/lead (the repeat-sequence-step case above). **Not exercised against a real
lemlist account or real webhook delivery** — same sandbox limitation as the rest of this doc; once
the webhook is registered for real, confirm a Lead appears on first contact with the right campaign
name/status, and that a lead's later sequence steps land one queue entry, not several.

## What's built (slice 8: deterministic lemlist-lead ownership)

A backfilled batch of 186 leads (slice 7's queue-backfill route) landed 28/158 across **two
different real accounts** instead of one — `createLeadRecord()`'s owner assignment had always been
"whichever user `db.select().from(users).limit(1)` happens to return" (no `ORDER BY`, so not even
guaranteed stable), not a deliberate choice. Root-caused via a new read-only diagnostic,
`/api/admin/queue-status` (groups pending `dial_queue_items` by owner — same "build the diagnostic
instead of guessing" instinct as `/api/twilio/status`), once the user reported not seeing queued
leads after the backfill ran clean.

Set the optional `LEMLIST_LEAD_OWNER_EMAIL` deployment variable to assign newly imported leads to a specific CRM user. The connector resolves the email in `lib/lemlist/owner.ts`. If the email is unset or unknown, lead creation uses the CRM's standard owner assignment.

- **Wired into every lemlist-sourced creation path**: `autoCreateLeadFromActivity()` and
  `ingestLemlistLeadAdded()`'s create branch (`lib/lemlist/ingest.ts`), `importLemlistLeads()`
  (`app/o/leads/lemlist-actions.ts`, the manual browse-import), and `buildDialQueue()`'s create
  branch (`app/o/calls/queue-actions.ts`). A **matched** (not newly-created) lead's ownership is
  deliberately left untouched on every webhook touch — reassigning it on *every* sequence-step send
  would fight any legitimate later reassignment a rep makes; the one-time correction below handles
  what's already wrong, going forward creation is simply correct from the start.
- **One-time correction**: `app/api/admin/fix-lemlist-lead-owner` — CRON_SECRET-gated GET
  diagnostic + POST action, same shape as every other admin backfill route. `misownedLemlistLeadIds()`
  finds every lead with `lemlistLeadId` set whose `leadOwnerId` isn't (or is null) the correct
  account, reassigns them. Idempotent — safe to re-run.
- **Real gap found running this live**: the first prod run reassigned `leads.leadOwnerId` but
  `/api/admin/queue-status` still showed the same 28/158 split afterward — fixing the lead column
  doesn't retroactively move a `dial_queue_items` row already inserted under the previous owner.
  New `reassignQueueOwnership()` (`lib/db/dial-queue.ts`), also called from this route, moves any
  `pending` row for the corrected leads onto the new owner. It also re-stamps every pending row now
  under that owner with one shared `createdAt`: `queueCounts()` scopes "total"/"remaining" to
  whichever exact timestamp is most recent for an owner, a trick that only works when rows arrive
  in one bulk insert sharing one Postgres `now()` (`replaceQueue()`) — the original queue-backfill
  (slice 7) added its 186 rows one at a time via `appendToQueue()`, each with its own timestamp, so
  a bulk ownership move would otherwise have silently orphaned all but the single most-recent row
  from the "X of Y" count (the rep would still be correctly offered every lead via
  `resolveCurrentQueueLead()`, which doesn't filter by `createdAt` — just the progress display
  would have been wrong).
- **A second real bug, also caught live**: after the fix above shipped, the route's *second* prod
  run reported `eligible: 0` (leads were already correct from run one) but the queue split still
  hadn't moved — because `reassignQueueOwnership()` was called with ids from
  `misownedLemlistLeadIds()`, and a lead that's already correctly owned by definition never appears
  in that list, so its still-stale queue row was silently skipped forever. Fixed with
  `allLemlistLeadIds()` — sweeps every lemlist-sourced lead's queue row on every run, independent of
  whether *that lead* needed a `leadOwnerId` fix in *this* pass; safe because
  `reassignQueueOwnership()` already no-ops on a row that's already correctly owned. The GET
  diagnostic also gained a `staleQueueRows` count, so this class of gap is visible in the response
  itself rather than only discoverable by noticing a live re-run didn't change anything.

**Verify:** `npm run db:selftest` Scenarios X, X2, and X3 — X resolves the seeded owner by email and
correctly identifies wrong-owner/null-owner/already-correct/non-lemlist candidates; X2 reassigns
both the lead and its already-queued row and unifies the merged cohort's `createdAt`; **X3
specifically reproduces the second bug** — a lead already correct at the lead level, still stale at
the queue level — and proves `allLemlistLeadIds()` (not `misownedLemlistLeadIds()`) is what catches
it. `npm run lemlist:ingest-smoke` Scenario F extended to assert an auto-created lead gets the
deliberate owner, not an arbitrary one; Scenario U's assertion flipped from "picks the only user on
file" to "picks the deliberate lemlist-lead owner regardless of who else is on file." Full suite +
build/lint/tsc green. **Confirmed end-to-end in prod**: three actual runs against the live
database — `queue-status` first showed the 28/158 split, run one fixed `leads.leadOwnerId` but
`queue-status` stayed split, run two (post-`reassignQueueOwnership`) still stayed split due to the
scoping bug, run three (post-`allLemlistLeadIds`) finally moved all 158 stale queue rows; final
`queue-status` shows all 186 under one owner, and the GET diagnostic reports both `eligible: 0` and
`staleQueueRows: 0`.

## Not built yet (next slices)

- **Outbound reply-send**: replying to a lead from the engine inbox via lemlist's API, if such an
  endpoint even exists — lemlist replies normally go through your connected mailbox, not their
  API. Deliberately not built without confirming the capability against real docs/account access.
- **Contact record timeline** (`/o/contacts/[id]`): still keyed entirely to demo data (`pById`,
  static `contacts` array) — a real DB-backed contact doesn't resolve on this route at all today.
  This is a bigger lift than the replies feed (touches opportunities/tasks too) and was left out of
  this slice.
- **Queue owner-assignment for a lead with no `leadOwnerId`**: default owner, round-robin, or
  leave for manual "Build Queue" — a product decision deferred in slice 7 above, not yet needed
  since new leads always get a default owner via `createLeadRecord()`'s existing "first user on
  file" fallback; only matters for older matched leads that predate any owner assignment.

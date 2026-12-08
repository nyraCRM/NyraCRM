# Release Notes — GTM Engine

Curated, human-readable changelog for the GTM Engine **GTM Engine** GTM CRM. Entries are
newest-first. These are **internal pre-release milestones** (the app is `0.1.0` and unpublished);
they track V1 = Outreach and the start of V2 = Deals (unblocked as of M8). The app is live in
production (Neon Postgres + auth).

Conventions: **Added** = new capability · **Changed** = behaviour/structure change ·
**Fixed** = defect · **Docs** = documentation · **Dev** = tooling/infra.

---

## M65 — Every logged Lemlist Queue call (manual or auto) marks the real lemlist task done ·
2026-08-05

**Context:** direct ask — the user noticed dispositions weren't pushing lemlist task completion
back, and asked for every log in the Lemlist Queue (manual disposition or M62's auto-disposition)
to mark the corresponding lemlist call task done, independent of which disposition it got. This is
exactly the "mark task done" feature flagged as a real, simple fast-follow since M53 — S9N's real
`update.js` has it (`PATCH /tasks {id, done:true}`), but it needed a `lemlistTaskId` this app never
fetched or stored anywhere. Confirmed the full shape directly from the user's local copy of
S9N-Dialer-CompanyAcct's source (`lemlist_contacts.js`/`update.js`) rather than guessing: task ids
come from lemlist's own `/tasks` endpoint filtered to `type: "phone"`, not from the leads/campaign
endpoints this app already used to build a queue.

**Added**
- `lib/lemlist/client.ts`: `listPhoneTasks(campaignId)` (`GET /tasks?filters=[{campaignId},
  {type:"phone"}]`) and `markTaskDone(taskId)` (`PATCH /tasks {id, done:true}`), both confirmed
  against S9N's real source.
- New `dial_queue_items.lemlist_task_id` column (nullable — a lead with no matching pending phone
  task at queue-build time just has nothing to mark done later, still fully queueable).
  `lib/db/dial-queue.ts`'s `QueueLead` gained `lemlistTaskId`; `replaceQueue()` now accepts either
  plain `leadId` strings (every existing caller, unchanged) or `{leadId, lemlistTaskId}` objects.
- `app/o/leads/lemlist-actions.ts`'s `fetchLemlistCampaignLeads()` gained an opt-in `withTasks`
  param — fetches phone tasks for the campaign and attaches each lead's matching task id onto
  `LemlistLeadRow`. Off by default (the plain browse-and-import flow, `LemlistImportModal.tsx`, has
  no use for a task id and shouldn't spend extra lemlist rate-limit budget fetching one on every
  campaign browsed); `BuildQueueModal.tsx` is the one caller that turns it on.
  `app/o/calls/queue-actions.ts`'s `buildDialQueue()` widened its param type to `LemlistLeadRow[]`
  and threads each selected lead's `lemlistTaskId` through to `replaceQueue()`.
- New `markQueueTaskDone(taskId)` action, called from `PowerDialQueue.tsx`'s `wrappedLogCall` —
  the single choke point both a rep's manual disposition **and** M62's AMD/no-answer
  auto-disposition already funnel through, so wiring it there covers both for free, exactly as
  asked ("any log, manual or auto"). Deliberately **not** gated by disposition/outcome the way
  `lib/lemlist/pushback.ts`'s `pushCallOutcomeToLemlist()` is — completing the lemlist task just
  means "this call happened," independent of what was said on it. Fire-and-forget, best-effort,
  matching every other lemlist push in this app: never blocks the queue from advancing or surfaces
  a lemlist hiccup to the rep.
- `npm run db:selftest` gained Scenario V4 (4 checks) covering the taskId plumbing end-to-end,
  including the plain-string backward-compat path. `npm run lemlist:ingest-smoke` gained
  Scenario X (5 checks) verifying `listPhoneTasks()`/`markTaskDone()`'s exact request shapes
  against mocked fixtures.

**Migration**: `scripts/neon/0024_dial_queue_lemlist_task_id.sql` — **confirmed run in prod by the
user.**

**Verification:** `build`/`tsc`/`eslint` clean, `db:selftest` + `lemlist:ingest-smoke` (both
extended with new scenarios, both fully green) + `dialer:ingest-smoke` all green — the new drizzle
migration applies cleanly against PGlite. `BuildQueueModal` opened in a local preview with
no console errors (correctly reports "LEMLIST_API_KEY is not set" in this sandbox, same graceful
degradation as every other lemlist-gated flow). **Not verified**: `listPhoneTasks()`/
`markTaskDone()` against a real lemlist account — like `markLeadInterested()` before it (M52), this
is this session's best-understanding read of S9N's real source, not independently curled; worth a
live check (`developer.lemlist.com/api-reference`) before fully trusting it, especially the
`filters` query-param encoding for `GET /tasks`.

---

## M64 — No cancel button while dialing, "logged" stage stomped by a stale setStage, Twilio hold
music removed from the wait period only · 2026-08-05

**Context:** three direct reports in one batch, right after M63, with an explicit steer to fix
these over continuing to chase the not-yet-confirmed M63 ring-timeout report. (1) No hangup/cancel
button is shown once a call starts dialing — only once it's picked up. (2) After logging an
activity, the green Call button doesn't come back until a manual page refresh. (3) Get rid of "that
Twilio music" — but only the dialing-phase music in the parallel dialer, not the receiver's actual
audio.

**Fixed**
- **No cancel-while-dialing button** — `DialerDrawer.tsx`, `PowerDialQueue.tsx`, and
  `DialpadCall.tsx` all rendered a `disabled` phone-icon button for the entire `"dialing"` stage,
  with no way to abandon a call that's still ringing (only `"connected"` had a working End Call
  button). All three now show the same red End button during dialing, wired to the existing
  `dialer.endCall()` — cancelling before pickup and hanging up after pickup are now the same
  action from the rep's point of view.
- **Stale-`setStage` bug — the real cause of "the green Call button doesn't come back until I
  refresh."** `useDialerCall.ts`'s `logRealCall()` and `endCallSimulated()` both unconditionally
  called `setStage("logged")` once the log write finished — but for `PowerDialQueue`, `logCall` IS
  `wrappedLogCall`, which already calls `dialer.reset()` (→ stage `"idle"`, device torn down)
  *itself* the moment the write succeeds, so the queue can advance to the next lead. The
  unconditional `setStage("logged")` ran straight afterward and stomped that back — and since
  `PowerDialQueue`'s JSX had no `"logged"` branch at all, the Active Call panel rendered nothing
  until a full page refresh remounted the component and reinitialized state to `"idle"`. Fixed with
  the same functional-update guard the `disconnect` handler already used —
  `setStage((s) => (s === "idle" ? s : "logged"))` — a no-op when `reset()` already won, unchanged
  behavior for `DialerDrawer`/`DialpadCall`, whose `logCall` never touches stage itself.
- **A related gap surfaced while fixing the above, hardened defensively**: `logRealCall()` used to
  discard the log write's result entirely — a failure (a DB hiccup, a dropped request) was treated
  exactly like a success, silently losing the disposition/notes the rep just filled in with no
  error shown. Now checks `result.ok`; a failure sets `dialer.callError` (now rendered in all three
  wrap-up screens) and stays on `"wrapup"` so nothing typed is lost and the rep can just retry the
  same click. `PowerDialQueue.tsx` also gained an explicit `"logged"` fallback branch (name, "Call
  ended," a Continue button resetting to idle) so it's never blank regardless of cause — this is
  reachable by design in demo mode (no `DATABASE_URL` means a simulated call has nowhere to persist
  to, so it lands here every time), not just as an edge-case failure path.
- **Twilio conference hold music, removed from the waiting period only.** `app/api/twilio/voice`'s
  PowerDial branch and `voice-join.ts`'s human-bridge branch both `dial.conference(...)` with no
  `waitUrl` set — Twilio's own default is to play generic hold music to whichever participant is
  alone in the conference so far. That's the rep's own browser leg, which joins the instant it
  dials in, well before the REST-created outbound leg has actually rung through — so every call
  opened with Twilio's stock ringback music playing in the rep's ear for the entire ring/AMD
  window. Both `dial.conference(...)` calls now set `waitUrl: ""` (Twilio's documented way to
  request silence instead). Scoped precisely to the "waiting alone" period by how Twilio's own
  conference model works — once a second participant actually joins (a real human bridged in),
  `waitUrl` has no further effect at all; live two-way call audio is completely untouched. ("The
  parallel dialer" in the report is this app's PowerDial queue — the same architecture the old,
  retired S9N app called "Parallel Dialer" in its own UI.)

**Verification:** `build`/`tsc`/`eslint` clean (zero new errors). `db:selftest` (72 scenarios) +
`lemlist:ingest-smoke` still green — untouched by this change. Re-ran the full simulated-call flow
end-to-end in a throwaway mock-data preview and directly reproduced then confirmed the fix for the
blank-panel bug: ended a call, landed on the new "Call ended" fallback screen (not blank) with a
working Continue button, which correctly returned to the green Call button with **zero page
refreshes** — the exact repro of the user's own report. **Not verified**: the conference hold-music
removal and the cancel-while-dialing button against a real Twilio call — same standing
no-network-access limitation as every Twilio-touching change; both are low-risk, config-only
changes (a documented TwiML attribute, and reusing the already-proven `endCall()` path) rather than
new mechanisms.

---

## M63 — Fixed a real production bug: a voicemail AMD couldn't classify sat bridged in for 1:42
instead of auto-disposing · 2026-08-05

**Context:** direct live production report, right after M62 shipped — a real power-dial call to
"Spencer McKee" lasted 1 minute 42 seconds despite the new 55s ring-timeout logic, with the user
confirming (via a couple of clarifying questions) that Power dialing was on, the app had already
redeployed the M62 code, and the phone genuinely never rang through to a real answer.

**Root cause**: `voice-join.ts` classified the outbound leg as "human — bridge it in" for *anything
that wasn't clearly `machine_*`/`fax`* — but Twilio's AMD has a third, well-documented outcome,
`AnsweredBy: "unknown"`, returned whenever detection can't conclusively classify the pickup within
`machineDetectionTimeout` (30s) — a slow-to-start voicemail greeting is a textbook trigger. That
`"unknown"` value fell through to the human branch by default, bridging what was actually voicemail
into the conference and leaving it there — un-disposed, un-advanced — until the rep gave up and
hung up manually. Not a ring-timeout bug at all (the 55s timeout only governs the *unanswered ring*
phase, and this leg genuinely got answered, just not by a person); a default-to-human classification
bug one layer past it.

**Fixed**
- `voice-join.ts`: flipped the check from "bridge unless `machine`/`fax`" to "bridge only when
  `AnsweredBy === "human"`, positively confirmed" — every other value (machine, fax, or the
  inconclusive `unknown`) now auto-disposes the same way a clean machine detection already did.
  This can't ever misclassify a real human as "not human" (`"human"` is Twilio's own stable value
  for a confirmed live pickup) — it only stops treating "we genuinely don't know" as "yes, a
  person," which is the safer default given the user's own "very important" requirement that only a
  real human pickup should ever be treated specially.
- New `"unknown"` value on `lib/db/dial-auto-outcomes.ts`'s `AutoOutcomeReason` union (still
  disposes as "No answer" per M62's uniform mapping — this is only for the notes/audit trail), plus
  a matching entry in `useDialerCall.ts`'s `AUTO_OUTCOME_NOTE`.
- `npm run db:selftest`'s Scenario Y gained a direct check for recording/reading the new `"unknown"`
  reason.

**Verification:** `build`/`tsc`/`eslint` clean (zero new errors), `db:selftest` (72 scenarios) +
`lemlist:ingest-smoke` green. **Not independently re-verified against a live call this session** —
this sandbox still has no Twilio network access; the fix is a direct, well-justified response to the
user's own live production report and Twilio's documented `AnsweredBy` value set, not a guess, but
the next real power-dial call to an inconclusive-AMD number is the actual confirmation.

---

## M62 — Power dialing auto-disposes AMD/no-answer/busy and advances on its own; humans stay
rep-controlled · 2026-08-05

**Context:** direct priority-ordered instruction on top of M58's Power dialing toggle: (1) when AMD
detects a machine, auto-mark the call "No answer" and move to the next lead automatically; (2) same
for the 55s ring timeout (M60) — no answer within 55s, auto-cut-off, auto-advance; (3) **very
important**: once a human actually picks up, only the rep can hang up — nothing here may touch a
real, connected call.

**The core problem**: the browser's own Twilio Call object fires the exact same `disconnect` event
whether a human just hung up after a real conversation, or `voice-join.ts`/`amd-status.ts` (M53)
auto-ended the call because AMD found a machine or the REST-created outbound leg never connected at
all — the browser has no built-in way to tell those apart.

**Added**
- New `dial_auto_outcomes` table (`callSid` PK, `reason`) — `voice-join.ts`'s machine branch and
  `amd-status.ts`'s terminal-status branch (no-answer/busy/failed/canceled) each write one row
  *before* ending the parent call, via new `lib/db/dial-auto-outcomes.ts`
  (`recordAutoOutcome`/`getAutoOutcome`, idempotent on retry). New
  `GET /api/twilio/dial-outcome/[callSid]` (any signed-in user, same posture as the existing
  transcription poll route) is what the browser checks.
- `useDialerCall.ts`'s `call.on('disconnect')` handler: for a PowerDial call only
  (`extraConnectParams.PowerDial === "1"`) it now does one `checkAutoOutcome()` fetch against that
  endpoint before deciding what to do next. **A row found** → auto-logs the call itself — always
  disposition **`"no_answer"`** regardless of the specific reason (machine, ring-timeout, busy,
  failed, canceled — none of them ever reached a human, so there's nothing else to call it; the
  specific reason still lands in the interaction's notes, e.g. "Auto-disposed — answering machine
  detected.") — through the exact same `logCall` (`PowerDialQueue`'s `wrappedLogCall`) a rep's
  manual "Log call & next lead" click uses, so it advances the queue and — since M58's toggle is
  already wired to auto-start the next lead once it lands — the next number starts dialing on its
  own, no rep interaction at all. **No row found** → falls through to the exact pre-existing manual
  wrap-up (disposition picker, "Log call & next lead") completely unchanged. Since only
  `voice-join.ts`'s *machine* branch and `amd-status.ts`'s *terminal-non-connect* branch ever write
  a row — never the *human* branch — this is architecturally incapable of firing on a real,
  connected call: **only the rep's own hang-up ends a human-connected call**, satisfying the "very
  important" requirement by construction, not by a timing heuristic.
- **A real bug caught before shipping, not in review**: the first draft's auto-path additionally
  called `setStage("logged")` after the auto-log's own `logCall` had already called
  `dialer.reset()` internally (which sets stage back to `"idle"`) — since `PowerDialQueue.tsx`'s
  JSX has no `"logged"` branch (logging normally jumps straight to the next lead, there's no
  static "logged" screen in the queue view, unlike DialerDrawer/DialpadCall), the stray extra
  `setStage` left the Active Call panel rendering nothing. Fixed by having the auto-path do nothing
  beyond calling `logCall` and rely entirely on its own existing `dialer.reset()`, mirroring how a
  manual disposition log already works.
- `npm run db:selftest` gained Scenarios Y/Y2 (5 checks) directly against
  `lib/db/dial-auto-outcomes.ts`: record/read roundtrip for each reason, idempotent re-recording,
  and the negative case — a human-connected CallSid has no row at all.

**Migration**: `scripts/neon/0023_dial_auto_outcomes.sql` — **confirmed run in prod by the user.**

**Verification:** `build`/`tsc`/`eslint` clean (zero new errors), `db:selftest` (71 scenarios,
including the 5 new ones) and `lemlist:ingest-smoke` both green — confirms the new drizzle
migration applies cleanly against PGlite. `GET /api/twilio/dial-outcome/[callSid]` curled directly
against a local `next dev` and confirmed it returns `{ok:true, reason:null}` for an unrecorded
CallSid. The full simulated-call path (unaffected by this change — the new logic only runs inside
`startCallReal()`) was re-run end-to-end in a throwaway mock-data preview to confirm no regression:
connect → live transcript → end → reset to idle, zero console errors. **Not verified**: an actual
AMD-detected machine or a real 55s ring-timeout against a live account — needs the migration run in
Neon first, then a real queue call with the user watching whether it auto-disposes and advances
correctly, and separately confirming a real human pickup still requires the rep's own hang-up. Same
standing limitation as every AMD/PowerDial milestone back to M53 — this sandbox has no network
access to Twilio.

---

## M58 — Calls page rebuilt as 4-tab nav (Dialpad · Lemlist Queue · Call costs · Call log), ported
from S9N-Dialer-CompanyAcct · 2026-08-05

**Context:** direct user asks, in order: (1) remove the "Up Next + Call Log" workspace's own mini
Call Log panel — redundant with the full Call log the page already has. (2) Restructure `/o/calls`
into a horizontal 4-tab nav: **Dialpad** (type/click any number and call it, no lead required),
**Lemlist Queue** (the existing power-dial queue, plus an on/off toggle for auto-dialing the next
lead — every real call is already transcribed live automatically, unconditionally, since M51), **Call
costs**, then **Call log** last (was the page's only view before). (3) Paginate anything over 50
records — applied to the Call log tab. For "Call costs," rather than build a cost model from
scratch, the user pointed at their local clone of the retired `S9N-Dialer-CompanyAcct` repo
(`~/Downloads/S9N-Dialer-CompanyAcct-main/`, downloaded directly rather than re-fetched from GitHub
this session) and said to copy its existing `costs.html` + `call_charges.js` + `usage_breakdown.js`
+ `balance.js` as-is, repurposed onto this app's own Twilio client and design tokens instead of
Twilio Serverless + bespoke CSS. (A same-session detour: before the user supplied the local folder,
this session tried cloning the private GitHub repo via the origin remote's embedded PAT and via an
authenticated Chrome session to read `costs.html` off `raw.githubusercontent.com` — both blocked or
capped by tooling; abandoned once the user handed over the local files directly, which was strictly
easier than either.)

**Changed**
- `components/crm/PowerDialQueue.tsx` — the right-column "Call log" mini panel (a `recentCalls`
  prop, 5 most-recent rows) is gone entirely, not just hidden; the prop was dropped from the
  component's signature since nothing else read it. The "Up Next" panel now stands alone in that
  grid column. New **Power dialing** toggle (default off): when on, the moment the queue lands on a
  new lead — after a logged call or a skip — that lead's call auto-starts on its own instead of
  waiting for the rep to press dial, i.e. genuine power-dialing rather than "queue + manual dial per
  lead." Implemented as a `useEffect` keyed on the new current lead's id (not on the `dialer` object,
  which is a fresh reference every render) plus a ref guard, so it fires exactly once per lead
  arrival and never mid-call.
- `app/o/calls/page.tsx` rebuilt around the same `?tab=` + `.tabs`/`.tab.on` `Link` pattern
  `app/o/admin/page.tsx` already established (not a new tab-bar component) — **Dialpad** is the
  first tab and the default when no `?tab=` is given, matching the user's literal ordering.
- `components/crm/CallsTable.tsx` — added client-side pagination at 50 rows/page (the underlying
  `listCallLog()` query was already capped at 200). A new search resets to page 1 directly in
  `RecordSearch`'s `onChange` handler (not a `useEffect` + `setState` sync — same cascading-render
  lint error precedent M48's Messages inbox hit and fixed the same way); a shrinking result set
  clamps back into range via a derived `safePage` instead.

**Added**
- **`components/crm/DialpadCall.tsx`** — a free-dial numeric keypad (click or type/paste a number
  into a real, focusable `<input>`, not S9N's hidden-input-behind-a-drawer trick) built on the same
  `useDialerCall()` hook `DialerDrawer`/`PowerDialQueue` already share, so the simulated-vs-real,
  disposition-capture, and live-transcript-prefill behavior is identical, not reimplemented. No lead
  is picked up front — `app/o/calls/actions.ts`'s new `logAdHocCall()` tries to attach the logged
  call to an existing Lead by exact E.164 phone match (`leads.verifiedPhone`) first, falling back to
  a lead-less entry that still shows up in the Call log tab rather than refusing to log anything.
- **`lib/twilio/costs.ts`** — direct TypeScript port of S9N-Dialer-CompanyAcct's
  `call_charges.js`/`usage_breakdown.js`/`balance.js`: `getCallCharges(since)` (every call since a
  date, joined to its recording + transcription charge by CallSid, per-day breakdown, period
  totals), `getUsageBreakdown(since)` (Twilio Usage Records — the only source for AMD spend, which
  isn't attributable per call, matched by the same description/category regex S9N used since the
  slug isn't publicly documented), `getAccountBalance()`. Same math throughout, rehomed from
  `context.getTwilioClient()` (Twilio Serverless) onto this app's own `getTwilioClient()`.
- **`components/crm/CallCostsPanel.tsx`** — the Call costs tab: a direct port of costs.html's
  `analyse()`/`render()` JS (insight banner, 6 KPI tiles, daily spend bar chart, spend-by-outcome
  breakdown, cost-by-type breakdown with AMD est-vs-actual badges, benchmark-vs-effective-rate card,
  most-expensive-calls table) rendered with this app's own `.kpis`/`.kpi`/`.card`/`.tablewrap`
  system instead of costs.html's bespoke standalone CSS — same reuse-this-app's-tokens call M56 made
  rebuilding the dialer's own layout. Data loads lazily (client-side `fetchCallCosts()` call on tab
  open/period change), not on every `/o/calls` page load. `app/o/calls/actions.ts`'s
  `fetchCallCosts(since)` fans the three cost functions out via `Promise.all`, best-effort on usage/
  balance (a permissions error on either shouldn't hide the per-call charges the rest of the
  dashboard is built from).
- New `.pd-toggle*` (power-dialing switch), `.dp-*` (dialpad grid/keys/recents), `.costs-*` (insight
  banner, cost-by-type/status rows, benchmark card, chart), and `.pager` CSS in `app/globals.css`,
  reusing existing tokens (`--p`/`--pk`/`--mint`/`--yel`/`--red`/`--t40`/`--card`/`--hair`) rather
  than costs.html's own separate palette.

**Fixed (incidental, found while wiring the new UI through this codebase's stricter lint rules)**
- Two `react-hooks/set-state-in-effect` violations that would otherwise have shipped:
  `CallCostsPanel`'s cost-fetch effect now tags its result by the `since` it answers and derives
  `loading` by comparing against the current period, rather than a separate `loading` flag set
  synchronously at the top of the effect body; `CallsTable`'s page-reset (see above) moved out of an
  effect entirely. Also one `react-hooks/refs` violation in the new power-dialing effect — updating
  `startCallRef.current` moved from directly in the render body into its own no-deps `useEffect`.

**Verification:** `npm run build`/`npx tsc --noEmit`/`npx eslint .` clean (zero new errors; the six
pre-existing unrelated lint errors in `app/api/claude`, `app/api/clay/*`, `CommandPalette.tsx` are
untouched, same as every prior session's build). `npm run db:selftest` (66 scenarios) and
`npm run lemlist:ingest-smoke` both still fully green — neither touches this UI path, confirms
nothing in `lib/db/interactions-write.ts`'s existing callers regressed. Visually verified in a
throwaway local preview route (`app/dev-preview-calls`, deleted before committing, same established
practice as M52/M56): all four tabs render and gate correctly against this sandbox's real state (no
`DATABASE_URL`, no Twilio env vars) with zero console errors; the Dialpad's full simulated-call flow
was exercised end-to-end (type a number → Call → Live timer → End → wrap-up → Logged → "Dial another
number") with the keypad, real-value text input, and dial ring/timer all rendering correctly in both
directions. **Not verified**: the Lemlist Queue tab's power-dialing auto-advance and the Call costs
tab's real Twilio data (both need a real `DATABASE_URL`/Twilio credentials this sandbox doesn't
have, the same standing limitation as every Twilio-touching milestone back to M50) — worth a live
check next session.

---

## M57 — MEDDPICC on Opportunity + Prospeo-enrich Contact creation · 2026-08-04

**Context:** two direct asks. An Account's Contacts card needed the same "email first, then Enrich
(Prospeo) or Fill manually" flow `NewLead.tsx` already has. Separately, the Opportunity detail
page's "Stakeholders" card should become "MEDDPICC" (the standard B2B qualification framework),
with Economic Buyer and Champion as real references to one of the account's Contacts, not free
text; a follow-up instruction removed the Stakeholders contact list from the card entirely, leaving
just the 8 MEDDPICC fields.

**Added**
- `components/deals/NewContact.tsx` — two-step modal cloned from `NewLead.tsx`'s pattern, but
  `accountId` is fixed (only ever rendered on that account's own page), not user-picked. New
  `lib/prospeo/mapContact.ts` (Contact has no typed enrichment columns like Lead's
  verifiedEmail/verifiedPhone, so everything but the real `lastName` column lands in `customFields`
  under the same keys `lib/db/convert.ts`'s Lead→Contact conversion already uses). New
  `enrichContactByEmail()` action, gated on account ownership (not just `canWrite`), since — unlike
  a not-yet-created Lead — the account already exists to check against.
- Opportunity detail: "MEDDPICC" card (Metrics, Economic Buyer, Decision Criteria, Decision
  Process, Paper Process, Identify Pain, Champion, Competition). Economic Buyer / Champion are real
  Contact references — new `meddpiccEconomicBuyerContactId`/`meddpiccChampionContactId` FK columns
  on `opportunities`, following the M37 `demoOutcome`-style dedicated-column precedent (the
  custom-fields system has no "reference to another record" field type and no per-record dynamic
  option lists, so a generic custom field couldn't offer "this opportunity's own contacts" as
  choices). Candidate pool is every contact on the opportunity's **account**, not just already-
  linked stakeholders. Wired through the existing single "Edit opportunity" `NewRecord` modal.

**Changed**
- Opportunity detail page no longer displays a Stakeholders contact list at all (removed per
  follow-up instruction). The underlying `opportunityContacts` linkage is untouched — it still
  feeds `primaryName` resolution and timeline scoping — just no longer shown on this page.

**Fixed**
- A migration-lag crash on every Opportunity detail page immediately after
  `scripts/neon/0022_opportunity_meddpicc.sql` was run — same failure class as the M50 missing-
  migration outage (a query referencing new columns before they were fully live in prod). Resolved
  once the migration fully landed.

**Migration**: `scripts/neon/0022_opportunity_meddpicc.sql` — confirmed run in prod.

**Verify:** build/lint/tsc clean, `db:selftest` green (new Drizzle migration applies cleanly), both
flows visually confirmed via throwaway local previews. **Not verified against a real Prospeo
account** — no credentials this session.

---

## M56 — Native dialer rebuilt as a 3-panel workspace, matching the retired S9N app's layout · 2026-08-04

**Context:** M55's cutover kept the *page* layout around the old iframe, but the user's "layout
like the old dialer" feedback turned out to mean the S9N app's own UI structure — confirmed by
loading the live S9N app directly (`https://your-dialer.example.com/index.html`, still reachable
independent of the retired embed) and comparing: a 3-column workspace (Active Call | Call Script |
Up Next + Call Log), not `PowerDialQueue`'s single centered card.

**Changed**
- `components/crm/PowerDialQueue.tsx` rebuilt into the 3-panel structure, using this app's own
  adaptive light/dark card tokens (the tokens in `app/globals.css`) rather
  than copying S9N/Pro's own branding. Left panel keeps the exact same Active Call logic
  (dial-stage/dial-ring/dialbtn CSS, disposition/sentiment/notes form); center panel repurposed as
  a live-transcript display (reusing functionality that already existed) with the real GTM Engine
  orbital mark (`Mark`) for its idle state, instead of inventing a call-script feature that
  doesn't exist yet.

**Added**
- Right panel: "Up Next" queue preview — `lib/db/dial-queue.ts` gained `listUpcomingQueueLeads()` /
  `QueueState.upcoming` — plus a compact recent Call Log, with the full `CallsTable` kept below for
  comprehensive access.
- New `.dial-workspace`/`.dial-panel*` CSS in `app/globals.css`, responsive to one column under
  980px.

**Verify:** build/lint/tsc clean, `db:selftest` + `dialer:ingest-smoke` green, visually confirmed
in both light and dark theme via a throwaway local preview with mock queue data (deleted before
committing).

---

## M55 — S9N iframe retired; native power-dial queue is now `/o/calls` · 2026-08-04

**Context:** the user confirmed a real queue-driven call worked end-to-end against a live account —
the one thing M53 shipped without live verification — then asked to cut the S9N embed over.

**Changed**
- `app/o/calls/page.tsx` no longer embeds the S9N `<iframe>` — renders `BuildQueueModal` +
  `PowerDialQueue` directly, deliberately kept in the **old iframe page's layout** (Hero → primary
  action → dialer card → Call log table) rather than `/o/calls/queue`'s different layout, per
  explicit instruction. `/o/calls/queue` now just `redirect()`s to `/o/calls` (kept, not deleted
  outright, in case anything still links to it).

**Removed**
- `lib/dialer/client.ts` (`dialerConfigured()`/`dialerUrl()`) — confirmed fully dead once the
  iframe's `import` was its only caller. `.env.example`'s `DIALER_URL` line updated to say so
  (`DIALER_WEBHOOK_SECRET` stays — separate, still guards the call-outcome ingestion webhook for
  historical S9N-sourced call data).

**Verify:** build/lint/tsc clean, `dialer:ingest-smoke` + `db:selftest` still green, visually
confirmed in a local preview — new layout renders with no console errors, `/o/calls/queue` redirects
(307) correctly.

---

## M54 — Lead creation via Lemlist webhook push, replacing the API-pull import · 2026-08-04

**Context:** the user's own suggestion, prompted by Lemlist telling them a webhook is more
efficient than this app's pull-and-chunk "Import from Lemlist" import — matches
`docs/lemlist-sync.md`'s already-stated principle ("Lemlist → Engine is webhook, not poll") better
than the M27-era browse-and-import flow did.

**Added**
- `ingestLemlistLeadAdded()` (`lib/lemlist/ingest.ts`), wired into `app/api/webhooks/lemlist/route.ts`.
  **Real discovery mid-build**: Lemlist has no "lead added to campaign" event at all (confirmed from
  the user pasting Lemlist's actual Create Webhook event list, not guessed) — every event is
  activity-triggered. Reworked to trigger off **first-touch-per-channel events** instead
  (`emailsSent`/`linkedinSent`/`whatsappMessageSent`/`smsSent`/`aircallCreated`), dual-dispatched
  alongside the existing `ingestLemlistActivity()` call so sent-email timeline logging (already
  live) keeps working unchanged. Dedups by **email**; auto-creates a Lead on no match; on a match,
  does not duplicate — patches the campaign id and gets the lead into their owner's call queue via
  new, idempotent `appendToQueue()` (`lib/db/dial-queue.ts`) instead of dropping the touch.
- New "Campaign Status" field (`lemlist_campaign_status`,
  `scripts/neon/0021_lemlist_campaign_status_field.sql`) alongside the existing campaign-name
  display, resolved live from `listCampaigns()`.
- One-off admin routes: `backfill-lemlist-queue` (queues pre-existing lemlist leads that predated
  this milestone), `fix-lemlist-lead-owner` (see Fixed below), `queue-status` (read-only diagnostic
  — pending queue items grouped by owner).

**Fixed**
- `createLeadRecord()`'s owner default was "whichever user `db.select().from(users).limit(1)`
  happens to return" — no `ORDER BY`, never a deliberate choice. Surfaced when a 186-lead queue
  backfill landed 28/158 across two different real accounts instead of one. New
  `resolveLemlistLeadOwnerId()` (`lib/db/leads-write.ts`) makes every lemlist-sourced lead belong to
  one explicit account, wired into every lemlist creation path (reply auto-create, this webhook,
  manual browse-import, dial-queue build).
- **Two more real bugs, both caught only by actually running the correction live against prod, not
  in review**: (1) fixing `leads.leadOwnerId` alone didn't move a lead already sitting in the queue
  under its old owner — new `reassignQueueOwnership()` closes that, and also re-stamps the merged
  queue cohort's `createdAt` so the "X of Y" progress counter doesn't silently orphan rows added one
  at a time by `appendToQueue()` (only works cleanly for a bulk `replaceQueue()` insert by design).
  (2) The fix for (1) was itself scoped to the wrong lead set — a lead already corrected in an
  earlier run no longer appears in "misowned" queries, so its still-stale queue row was silently
  skipped forever; fixed by sweeping every lemlist-sourced lead's queue row on every run, not just
  ones needing a fresh `leadOwnerId` correction. Full account in `docs/lemlist-sync.md`'s slice 8.
- A freshly-created lead from this webhook wasn't reaching the dialer at all — the create branch
  had left queueing out of scope; both create and match branches now funnel through one
  `queueExistingLead()` helper.

**Migration**: `scripts/neon/0021_lemlist_campaign_status_field.sql` — confirmed run in prod.

**Verify:** `npm run lemlist:ingest-smoke` (Scenarios T–W2), `db:selftest` (Scenarios X, X2, X3 —
X3 specifically reproduces bug (2) above), full suite + build/lint/tsc green. **Confirmed
end-to-end in prod**: `queue-status` first showed the 28/158 split, three actual correction runs
against the live database, final state shows all queued leads under one owner with no split
remaining.

---

## M53 — Native power-dial queue + real AMD, genuinely ported from S9N's source · 2026-08-04

**Context:** the user's own instruction: "migrate the dialer from embedded to a built in
application," then, mid-plan, gave direct read access to `the previous dialer app`
(browsed via their authenticated Chrome session — this sandbox still can't reach a private GitHub
repo any other way) with two explicit constraints: exclude `battlecard.html`, and queue-driven
calls must land in the same call log `/o/calls` already shows. Planned via `EnterPlanMode` given
the size (new data model, a hook-extraction refactor, three new Twilio webhooks, new UI) —
clarified with the user first: lemlist-campaign-sourced queues only (active campaigns), one active
queue per rep (no saved/named queues), AMD in scope for this round, not deferred.

Unlike M51/M52 (built ahead of Phase 2 from best-understanding guesses), this is a real port —
reading `voice.js`/`voice_join.js`/`amd_status.js`/`dial_out.js`/`update.js` surfaced a materially
different, better calling architecture than the async-AMD-plus-polling approach an earlier draft
of the plan assumed, and two real bugs in M52's already-shipped lemlist push-back code (see below).

**Part A — corrected M52's lemlist push-back** (`lib/lemlist/client.ts`, `lib/lemlist/pushback.ts`):
every pause/interested/notInterested call was wrongly email-keyed (S9N's real code keys them by
lemlist lead id) and `markLeadInterested()` was a single endpoint with a boolean body (S9N has two
separate body-less endpoints). New `pauseLeadById()`, split `markLeadInterested()`/
`markLeadNotInterested()`. Also widened the pause trigger from `do_not_contact`-only to also cover
`bad_number`/`not_interested` outcomes, matching S9N's real `BLACKLIST_TRIGGERS` breadth. Kept
`do_not_contact`'s additional `unsubscribeLead()` call deliberately (S9N itself only pauses, even
for DNC — this app's stronger posture was already decided with the user in M52, not walked back).
See `docs/lemlist-sync.md`'s slice 6 for the full before/after.

**Part B — the queue + AMD build:**
- **New `dial_queue_items` table** (`lib/db/schema.ts`, `scripts/neon/0020_dial_queue_items.sql`,
  **not yet run in prod**) — `leadId`/`ownerId`/`position`/`status`. One active queue per rep;
  building a new one replaces the existing `pending` rows, done/skipped rows stay as history.
  `lib/db/dial-queue.ts` holds the pure logic (matching this codebase's established `lib/db/*`
  pure vs. `app/**/actions.ts` auth-wrapped split — an earlier draft had this logic living directly
  in the actions file, caught and extracted before writing tests, since it would've made the logic
  untestable the way everything else in `db-selftest.ts` is).
- **Real synchronous AMD**, not async+polling: `machineDetection: 'Enable'` + `asyncAmd: 'false'`
  on a REST-created outbound leg blocks that leg's own connection for ~1–2s until Twilio resolves
  it, then routes straight to the answer webhook with `AnsweredBy` already populated.
  `app/api/twilio/voice`'s new `PowerDial` branch puts the browser's own leg into a named
  conference and fires the REST call in the same request; new `app/api/twilio/voice-join` (ports
  `voice_join.js`) bridges a human into that conference or kills the browser's call for a detected
  machine; new `app/api/twilio/amd-status` (ports `amd_status.js`) does the same for a leg that
  never connects at all (no-answer/busy/failed/canceled).
- **`useDialerCall` hook extraction** (`components/crm/useDialerCall.ts`) — `DialerDrawer.tsx`'s
  device-connect/disconnect, live-transcript polling, disposition capture, and logging moved out
  so the queue and the ad-hoc drawer share one implementation instead of two diverging copies.
  `DialerDrawer` is now a thin wrapper; a full simulated-call regression pass (connect → transcript
  → wrap-up → logged) confirmed byte-for-byte unchanged behavior before building anything on top.
- **`components/crm/BuildQueueModal.tsx`** — modeled directly on the proven `LemlistImportModal.tsx`
  pattern, filtered to active (running) campaigns only; an already-imported lead is still
  selectable (resolved to the existing Lead, not skipped — unlike a straight import).
- **`components/crm/PowerDialQueue.tsx`** at new route `/o/calls/queue` (`/o/calls`'s iframe
  completely untouched, just a new "Try the native power-dial queue (beta)" link added) — progress,
  current lead, manual Call/Skip buttons, the same live-transcript/disposition/notes UI
  `DialerDrawer` has via the shared hook. Logging a call auto-advances immediately; every M52 side
  effect (Do Not Contact blacklisting, lemlist push-back) fires for free through the same
  `logLeadActivity()` path — confirmed satisfies the "must land in the same call log" requirement,
  since `/o/calls`'s table already reads `interactions WHERE channel = 'call'`.

**A real bug the smoke test caught, not code review**: `total`/`remaining` initially counted every
`dial_queue_items` row for a rep, all-time — since done/skipped rows are kept as history and never
deleted, "X of Y" would have kept inflating forever across every queue a rep ever built instead of
resetting per rebuild. Fixed by scoping both counts to the latest build's cohort using `createdAt`
as a free batch marker (every row from one `replaceQueue()` call shares the exact same timestamp —
Postgres evaluates `now()` once per statement, not once per row, within a single multi-row insert)
— no separate header table needed to get this right, preserving the "no `dial_queues` table"
decision from planning.

**Explicitly not done**: N-simultaneous-line parallel dial (real, deferred Phase 3 scope); a
Leads-list multi-select queue-building alternative (lemlist-campaign-only per the user, for now);
lemlist's "mark task done" (confirmed real and simple, needs a `lemlistTaskId` this app doesn't
fetch/store anywhere yet); Google Sheets push, the billing dashboard, and `battlecard.html`
(excluded by explicit user instruction). Decommissioning `/o/calls`'s iframe stays the last step,
after this ships and is verified live — unchanged from the original roadmap.

**Verification:** `npm run db:selftest` gained 15 new checks (Scenario V) directly against
`lib/db/dial-queue.ts` — build, auto-skip of blacklisted/phone-less leads, advance, skip, and a
rebuild correctly replacing the pending set (including the progress-counter bug above, caught by
this same scenario). `npm run lemlist:ingest-smoke`'s pushback scenario updated for the corrected
endpoint shapes and widened triggers, still green. Full existing suite green,
`build`/`eslint`/`tsc` clean. `DialerDrawer` and `PowerDialQueue` both visually regression-tested
in throwaway local previews (simulated-call flow end-to-end for both; `PowerDialQueue`'s three
top-level states — empty/working/complete — individually confirmed; a real CSS gap found and fixed
along the way, `Icon` having no intrinsic size, same documented gotcha as before, this time on a
large centered empty-state icon). **Not verified**: an actual queue-driven call with real AMD
against a live account — needs the user, same standing limitation as every other Twilio piece
built this session.

---

## M52 — Fix empty "past calls" popup + drawer redesigned to match Pro · 2026-08-04

**Context:** direct user feedback after confirming M51's live transcription works correctly in
prod. Two issues: (1) the "past call sentiment" popup was showing nothing — root cause, it only
ever looked at `interactions` rows with `source: "dialer"` (the old S9N Power Dialer webhook data),
but every call made through the native `DialerDrawer` (the whole point of M50/M51) logs
`source: "manual"` instead, so a lead whose only history was recent native calls had nothing to
show. (2) `DialerDrawer`'s overlay used a full-viewport blurred/dimmed backdrop — the user wanted
it to read like the existing **Command palette** sidebar (`components/crm/Pro.tsx`) instead, i.e. a
lightweight, non-blocking panel, not a heavy modal.

**Fixed**
- `lib/data/leads.ts`'s `callSentimentHistory` now filters on `channel === "call"` instead of
  `source === "dialer"` — covers both the old S9N disposition/sentiment data (still shown with its
  real label when present) and native/manual calls, which fall back to their subject line plus a
  truncated notes excerpt (140 chars). Same underlying query as before, no new DB round-trip.

**Changed — `/impeccable`-guided redesign of `DialerDrawer`'s overlay**
- `.drawer-overlay` (`app/globals.css`) no longer dims or blurs the page behind it — background
  content stays fully visible and, since the wrapper is now `pointer-events: none` with only the
  panel itself (`pointer-events: auto`), fully interactive too. Closing is now explicit via the
  header's X only (click-outside-to-close was removed) — matching Pro, which has no backdrop at
  all and is only dismissed via its own close button.
- `.drawer` width changed from `max-width:400px` to a fixed `340px` (falling back to `max-width:
  100%` on narrow viewports) — the same width as `.coach-panel`, so the two side panels in this app now
  read as one consistent system instead of two different UI patterns.
- Scoped narrowly to `.drawer-overlay`/`.drawer`, which only `DialerDrawer` uses — `.modal-h` (the
  header pattern, shared by ~9 other modals across the app) was deliberately left untouched.

**Verification:** `npm run build`/`eslint`/`tsc` clean; full existing smoke suite still green.
Visually verified in a throwaway local-only preview route (not committed — `DialerDrawer` needs a
real DB to render on its actual page, which this session's host doesn't have) — confirmed the
panel opens without dimming the background, a background button remains genuinely clickable
(`document.elementFromPoint` resolves to the button itself, not an intercepting overlay), and the
X button still closes it correctly.

**Follow-up, same session — real disposition capture for native calls too.** The M52 fix above
made the popup show *all* past calls, but exposed a deeper asymmetry the user asked about
directly: old S9N-dialer calls carry a real structured disposition/sentiment, native
`DialerDrawer` calls carried none at all (just free-text notes) — so the popup could show a native
call, but not with the same categorical outcome an old-dialer call has.

- New `lib/dialer/disposition.ts` — the disposition/sentiment taxonomy and `mapCallOutcome()`/
  `summarizeCallOutcome()` functions, pulled out of `lib/dialer/ingest.ts` into their own pure,
  DB-free module (the old file has Drizzle imports, unsafe for a `"use client"` component) so both
  the old S9N webhook path and the new native picker share one taxonomy instead of two drifting
  copies. `lib/dialer/ingest.ts`'s own `mapDialerOutcome`/behavior is unchanged, now a thin
  re-export.
- `DialerDrawer`'s real-call wrap-up screen gained a **required Disposition** `<select>` (same 7
  values as the old dialer: Connected/Left voicemail/No answer/Busy/Wrong number/Not in
  service/Rejected) and a conditional **Outcome** `<select>` (13 sentiment values, optional, shown
  only when Disposition is "Connected") — "Log call" is disabled until a disposition is picked.
- `lib/db/interactions-write.ts`'s `logManualInteraction()` (used by `DialerDrawer` and the manual
  Log Activity button) now derives `kind`/`subject` from the disposition/sentiment via the shared
  taxonomy when one is given — e.g. Connected+Interested becomes `kind: "call_positive"`,
  `subject: "Connected — Interested"`, exactly matching what the old S9N webhook path already
  produces for the same outcome — and writes `{disposition, sentiment}` into `interactions.meta`.
  No disposition given (the pre-M52 shape, still used by simulated calls and the plain Log
  Activity button) falls back to the old generic behavior unchanged.
- `lib/data/leads.ts`'s `callSentimentHistory` needed **no further changes** — it already reads
  `subject` as the display label, so a native call with a disposition now shows the identical
  "Connected — Interested"-style label an old-dialer call does, automatically.

**Verification:** `npm run db:selftest` extended with 9 new checks (Scenario T) directly against
`logManualInteraction()` — disposition+sentiment → correct `kind`/`subject`/`meta`, a disposition
with no applicable sentiment (e.g. "No answer") still maps correctly, and the no-disposition path
is provably unchanged. Full existing smoke suite (`dialer:ingest-smoke`, `lemlist:ingest-smoke`,
`auth:selftest`, `transcription:smoke`) still green — confirms the `lib/dialer/ingest.ts` refactor
didn't change the old S9N webhook path's behavior. `build`/`eslint`/`tsc` clean. Picker UI visually
verified in a throwaway local-only preview (static markup, not the live component — reaching the
real wrap-up stage needs an actual Twilio call): both `<select>`s render with the full taxonomy in
order, the Outcome field correctly appears/disappears based on Disposition, "Log call" is disabled
with nothing picked.

**Second follow-up, same session — Do Not Contact enforcement.** Direct user ask: when a call's
disposition is Do Not Contact, the number should actually go on Twilio's Do Not Call list and the
lead record should show a Do Not Contact checkbox. This app doesn't call a separate Twilio-hosted
DNC product (no such API exists) — it has its own number-level `phone_blacklist` table, already
checked by `/api/twilio/voice` before ever dialing out (built in M50, never wired to anything
until now). "Do Not Contact" isn't a top-level disposition in the taxonomy — it's the sentiment
`do_not_contact`, only selectable when Disposition is "Connected", and `mapCallOutcome()` already
mapped that exact pair to `kind: "do_not_contact"` since M28. This work is entirely about finally
acting on that kind.

- New `leads.do_not_contact` boolean column (`scripts/neon/0019_lead_do_not_contact.sql`, **not
  yet run in prod**) plus a new `lib/db/leads-write.ts` function, `markLeadDoNotContact(db,
  leadId)` — self-fetches the lead, sets the flag, resolves its phone (verifiedPhone, falling back
  to the mobile/phone custom fields, the same precedence `getLeadDetail()` uses for display) and
  adds it to `phone_blacklist`. Deliberately one-directional: there's no matching "un-flag"
  function that also removes a number from the blacklist — a DNC entry should require a
  deliberate, explicit removal, not fall out because someone unchecked a box by mistake.
- `lib/db/interactions-write.ts`'s `logManualInteraction()` calls it automatically whenever the
  computed `kind === "do_not_contact"` for a Lead-attached call — same `if (input.leadId)` guard
  shape `promoteLeadToWorking()` already uses there, so a rep logging Connected + "Do not contact"
  through `DialerDrawer`'s new M52 picker now genuinely blacklists the number, no extra step.
  Checked against the *computed* kind rather than the raw sentiment string, so it fires from any
  future path capable of producing that kind, not just this one call site.
  `lib/db/leads-write.ts`'s `updateLeadRecord()` does the same when a rep manually checks the new
  Do Not Contact checkbox on the Edit Lead form — both paths funnel through the same function, so
  they can't drift.
- New checkbox on `EditLead.tsx` (Person section, next to Phone) — `lib/db/builtin-fields.ts`
  gained the matching Built-in Fields row (M30's established pattern: every fixed schema column
  documented there, not just custom fields). Lead detail's record header shows a red "Do Not
  Contact" badge next to the status badge when set.
- **Real bug found and fixed along the way, unrelated to DNC itself but surfaced by testing this
  checkbox**: `app/globals.css`'s `.field input{width:100%; padding:8px 10px; border-radius:...}`
  rule had no `[type="checkbox"]` exclusion, so any checkbox inside a `.field` (including the
  pre-existing one in `CustomFieldInputs.tsx` for admin-defined checkbox-type custom fields, not
  just this new one) rendered stretched to the full field width with text-input padding/border —
  visually broken, checkbox and its label wrapping onto separate lines. Fixed with a `:not()`
  exclusion; benefits both the new Do Not Contact checkbox and the pre-existing custom-fields one.

**Verification:** `npm run db:selftest` extended with 12 more checks (Scenarios U–U4): the
call-driven path flags the lead and blacklists the phone with the right reason, an unrelated
positive disposition touches neither, the manual-checkbox path has the identical effect, and
critically, an edit that doesn't mention `doNotContact` at all leaves an existing flag untouched
(catching what would otherwise be a real regression — see the note below). Full existing smoke
suite still green. `build`/`eslint`/`tsc` clean. Checkbox and header badge visually verified in a
throwaway local-only preview, confirming the CSS fix (checkbox renders at natural size, single
line) and correct layout.

**Worth knowing if this function ever gets a second caller**: `updateLeadRecord()`
unconditionally overwrites `verifiedPhone` with whatever's passed (unlike `doNotContact`, which is
guarded to leave the existing value alone when omitted) — a caller that checks the DNC box but
omits/blanks the phone field in the same request will clear the phone *before*
`markLeadDoNotContact` runs, leaving nothing to blacklist. Not a bug in the real Edit Lead form (it
always resubmits the current phone value on every save), but this is exactly the mistake this
session's own first draft of the test made — documented in `lib/db/leads-write.ts`'s comment so it
doesn't get rediscovered the hard way.

**Third follow-up, same session — lemlist push-back.** Direct user ask: "are you marking the
activities complete on lemlist?" — no, nothing in the call-logging path touched lemlist at all;
the only outbound push anywhere in this codebase was `pauseLead()` on lead conversion. This closes
that gap for disposition-carrying calls specifically (see `docs/lemlist-sync.md`'s new slice 6 for
the full writeup).

- New `lib/lemlist/client.ts` functions: `unsubscribeLead()` (same proven URL family as the
  existing `pauseLead()`) and `markLeadInterested()` (lower confidence — this session's best
  understanding of the endpoint shape, not independently curled against a live account).
- New `lib/lemlist/pushback.ts`'s `pushCallOutcomeToLemlist()` — maps a call's computed `kind` to
  a lemlist action: `do_not_contact` → unsubscribe, `call_positive` → mark interested,
  `not_interested` → mark not interested + pause. Any other outcome (voicemail, no answer, a bare
  "connected" with no further sentiment) pushes nothing — there's nothing meaningful to tell
  lemlist. Skips entirely if the lead isn't lemlist-sourced or `LEMLIST_API_KEY` isn't set.
  Best-effort, same posture as every other lemlist write in this app — never blocks or unwinds the
  interaction that already committed.
- Wired into `lib/db/interactions-write.ts`'s `logManualInteraction()`, guarded on
  `hasDisposition` — only fires for a call with a real captured disposition (i.e. logged through
  `DialerDrawer`'s M52 picker), never for the generic Log Activity button or Account/Contact/
  Opportunity-level logging, which never set disposition in the first place.
- **Deliberately not attempted**: "mark task done." That's part of the original Phase 2 wishlist
  (`docs/twilio-dialer.md` §7) but only makes sense once calls are dialed from a lemlist-provided
  task queue — the still-unbuilt native power-dial queue — where there's an actual task id to
  close out. `DialerDrawer`'s ad-hoc single-lead call has no such context to act on.

**Verification:** `npm run lemlist:ingest-smoke` extended with 9 new checks (Scenario S) — mocks
the three POST endpoints (pause/unsubscribe/interested) and confirms the right action fires per
outcome against the right campaign/email, the `interested` request body shape, and that a neutral
outcome, a non-lemlist lead, and a disposition-less manual log all correctly push nothing. Full
existing smoke suite still green. `build`/`eslint`/`tsc` clean. **Not verified against a real
lemlist account** — no credentials available this session; `markLeadInterested()` in particular
needs a live check before trusting it (see its own doc comment for exactly what to verify against
developer.lemlist.com/api-reference).

---

## M51 — Live call transcription (Phase 3 slice) + past call sentiment popup · 2026-08-04

**Context:** two direct user asks. (1) Surface the S9N Power Dialer integration's (M28/M29)
historical per-call disposition/sentiment data — today it's real, but buried in
`interactions.subject`/`meta` with no dedicated UI — as a popup right after logging a new call in
`DialerDrawer`, so a rep has context on how a lead has trended before. (2) Pull Phase 3's live call
transcription (`docs/twilio-dialer.md` §7) forward, ahead of Phase 2, to auto-fill call notes
instead of the rep typing them from scratch. **Explicitly no recording and no consent flow** —
the user's call, made after this session flagged that most US wiretap/consent statutes generally
treat live transcription the same as recording for consent purposes (the legal trigger tends to be
"capturing the content of the call," not whether audio is persisted to disk); noted here as a
standing risk, not a decision this session second-guesses further.

**Added**
- **Past call sentiment popup** — `lib/data/leads.ts`'s `getLeadDetail()` now derives
  `callSentimentHistory` from the same capped-50 interactions query `timeline` already uses (no
  new query), filtered to `source: "dialer"` rows and reading `meta.disposition`/`meta.sentiment`.
  Threaded through `app/o/leads/[id]/page.tsx` into a new `DialerDrawer` prop, rendered as a card
  right after "Logged to Activity" whenever a lead has any dialer-sourced history.
- **Live call transcription** — real-time, no recording. `app/api/twilio/voice`'s TwiML now starts
  Twilio's `<Start><Transcription>` (`track: both_tracks`, finals only — no `partialResults`) in
  parallel with `<Dial>`, whenever `TWILIO_WEBHOOK_BASE_URL` is set; unconditional for every real
  call, no per-call toggle. New `app/api/twilio/transcription` webhook receives each finalized
  utterance and appends it to a new `call_transcripts` table (`scripts/neon/0018_call_transcripts.sql`
  — **not yet run in prod**), keyed by CallSid; new `app/api/twilio/transcription/[callSid]`
  (signed-in-user-gated) is what `DialerDrawer` polls every 2s while a real call is connected.
  `DialerDrawer`'s live transcript box (previously simulated-path-only) now renders real lines on
  the Twilio path too, and the Notes textarea at wrap-up is pre-filled from the accumulated
  transcript (still fully rep-editable — one keystroke stops any further auto-fill via a
  `notesTouchedRef` guard, so a rep correcting a line never gets overwritten mid-edit).
- `lib/db/call-transcripts.ts` — `appendTranscriptLine()` (a single upsert using Postgres jsonb
  `||` concatenation so two near-simultaneous webhook deliveries can't clobber each other),
  `getTranscriptLines()`, `formatTranscript()`. New `scripts/call-transcript-smoke.ts`
  (`npm run transcription:smoke`, PGlite) exercises all three directly.

**Known gap, called out rather than guessed past:** which Twilio track (`inbound_track` /
`outbound_track`) corresponds to the rep vs. the lead on this call's leg topology is a best-effort
mapping (`lib/db/call-transcripts.ts`'s `TRACK_SPEAKER_LABEL`), not yet confirmed against a real
call — this sandbox has no network access to Twilio (same standing limitation as M50). If a live
transcript comes back with "Rep"/"Lead" swapped, flip that one map; nothing else needs to change.

**Verification:** `npm run build`, `npx eslint .`, `npx tsc --noEmit` clean; full existing smoke
suite (`db:selftest`, `dialer:ingest-smoke`, `lemlist:ingest-smoke`) still green, confirming
`lib/data/leads.ts`'s new `callSentimentHistory` field didn't regress anything sharing that query.
New `transcription:smoke` passes (append-order, cross-CallSid isolation, unknown-CallSid handling).
Manually curled the two new routes against a local `next dev` (no DB — this Mac has no local
Postgres/Docker available, unlike the Linux sandbox prior sessions used, so the real-Postgres
recipe in `docs/handoff.md` §10 couldn't be run this session): unsigned webhook POST correctly
403s, the poll route responds as expected. **Not verified**: an actual live call — needs
`scripts/neon/0018_call_transcripts.sql` run in Neon first, then a real test call with the user
watching whether transcript lines actually arrive and land under the right speaker.

---

## M50 — Native Twilio dialer, Phase 1: real Voice SDK + SMS in DialerDrawer · 2026-08-03

**Context:** the user wants the dialer "completely integrated into this GTM app and no longer just
an embedded one" — `/o/calls` today is an `<iframe>` embedding the separate
`the previous dialer app` app, and wants that repo decommissioned once native calling
covers everything it does (including its power-dial queue). Confirmed via clarifying questions:
browser softphone (Twilio Voice SDK/WebRTC), full scope including the queue, S9N repo to be
retired. Given the size (external credentials, WebRTC, a new queue data model, a UI rebuild),
scoped as a phased build — this milestone is **Phase 1**: real calling infrastructure proven on
the smallest surface (the existing ad-hoc `DialerDrawer`), before Phase 2 (native power-dial
queue, replacing the `/o/calls` iframe) and Phase 3 (parallel dial, live transcription). Read
access to the S9N repo's source was used to port its real, working Twilio logic
(`token.js`/`voice.js`/`voice_join.js`) rather than re-derive it from scratch.

**Added**
- `lib/twilio/client.ts` — `twilioConfigured()`/`twilioSmsConfigured()` gates, a lazy REST client,
  `X-Twilio-Signature` validation. Same shape as `lib/lemlist/client.ts`.
- `mintVoiceToken()` server action (`app/o/leads/actions.ts`) — mints a Voice Access Token,
  identity = the real signed-in user (S9N hardcoded `'dialer_agent'`, having no auth of its own).
- `app/api/twilio/voice` — TwiML webhook, direct `<Dial>` with a `phone_blacklist` check and a
  900s hard cap, opt-in recording with a consent whisper (`app/api/twilio/rec-notice`). Ported
  from S9N's `voice.js` direct-dial branch.
- `app/api/twilio/sms` — inbound SMS webhook, writes a real inbound `interactions` row, idempotent
  on a new `interactions.twilioMessageSid` unique column (mirrors the existing `dialerCallSid`
  pattern rather than overloading the non-unique `messageId`).
- `sendDialerSms()` server action — real `client.messages.create()`, blacklist-checked.
- New `phone_blacklist` table (`scripts/neon/0016_phone_blacklist.sql`) — a number-level Do Not
  Call list checked before every outbound call; `lib/db/phone-blacklist.ts` has the write helpers
  and the same trigger-disposition list S9N used, ready for Phase 2's disposition UI to call.
- `DialerDrawer` gained a `twilioEnabled` prop (server-computed `twilioConfigured()`) selecting
  between the pre-existing simulated flow (unchanged, still the default until Twilio env vars are
  set) and a real `@twilio/voice-sdk` `Device` call / real SMS send. The real call path has no
  live transcript yet (Phase 3), so ending a call shows a notes textarea instead of an
  auto-generated summary — everything downstream (`logLeadActivity`, the timeline, activity tiles)
  is the exact same write path both flows already used.

**Deliberately not built this milestone** (see `docs/twilio-dialer.md` §5/§7 for the full
reasoning): recording toggle in the UI, live transcription, auto-blacklisting off a disposition
(no disposition-capture UI exists yet — that's Phase 2's queue flow), the native power-dial queue
itself, N-simultaneous-line parallel dial, Google Sheets sync, the billing dashboard. `/o/calls`'s
iframe is untouched.

**Verification:** `npm run build`, `npx eslint .`, `npx tsc --noEmit` clean. **Cannot verify an
actual call/SMS placement from this sandbox** — network access to `api.twilio.com`/`twil.io` is
confirmed blocked (independently reached by a prior session working directly in the S9N repo,
too). What's verified: the code compiles/builds cleanly with the new dependencies
(`twilio`, `@twilio/voice-sdk`), and the graceful-degradation path (Twilio unconfigured, i.e.
every deployment today) keeps the drawer's existing simulated behavior byte-for-byte unchanged.
**The user needs to** set the Twilio env vars in Vercel (table in the doc), deploy, then place one
real test call and send one real test text — that's a hard requirement before Phase 1 is actually
done, not optional polish.

**Post-deploy incident (same day):** once the Twilio env vars were set and this shipped to `main`,
every Lead/Account/Contact/Opportunity detail page broke in prod ("can't open any records").
Root cause: `getLeadDetail()`/`getAccountDetail()`/`getContactDetail()`/`getOppDetail()` all load
their activity timeline via `db.select().from(interactions)...` with no explicit column list —
Drizzle enumerates every schema-known column by name, so adding `twilioMessageSid` to the
`interactions` schema meant every one of those queries immediately referenced a column
(`twilio_message_sid`) that didn't exist yet on prod's actual table. `scripts/neon/0017` existed
but wasn't flagged as a deploy-blocking prerequisite before advising the push — only the Twilio
env vars were called out. **Fixed**: the user ran `scripts/neon/0016_phone_blacklist.sql` and
`0017_twilio_message_sid.sql` in the Neon SQL Editor; schema-only fix, no redeploy needed.
Recorded in `docs/handoff.md`'s banner as a standing lesson: a new column on a table any existing
full-column `select()` already reads is exactly as deploy-blocking as a missing env var, and
needs the same explicit "run this before you push" call-out.

**Second post-deploy debugging round — real calls still failing after the migration fix (same
day), now resolved and confirmed working live:**

With records restored, the Call button kept falling back to the pre-existing *simulated* demo
instead of a real call. Traced through several rounds of live debugging against prod, each fixed
in place:

1. **`twilioConfigured()` was false** even though the user had "added them all" — root cause was
   two of the six required env vars not actually landing on the Production deployment (a stale
   build from before they were added). Fixed by triggering a fresh deploy.
2. Once configured, the real path connected but failed immediately with Twilio's
   `MalformedRequestError (31100)` at the WebSocket signaling layer, with the drawer showing a
   useless generic "Could not start the call." — two real bugs found and fixed along the way, both
   durable hardening rather than one-off patches:
   - Every `*Configured()` check trimmed whitespace when checking *presence*, but `mintVoiceToken()`/
     `sendDialerSms()` still read the raw untrimmed `process.env.X` value when actually *using* it —
     a copy-pasted credential with a trailing newline would pass the presence check but still embed
     malformed into the JWT. Fixed: every Twilio env var read now goes through one trimmed accessor
     (`lib/twilio/client.ts`'s `envVar()`), not raw `process.env` in multiple places.
   - `Device` (from `@twilio/voice-sdk`) extends `EventEmitter`; a signaling-level error fires
     asynchronously on the *device*, outside `device.connect()`'s own promise chain. With no
     `device.on('error', ...)` listener attached, that emit threw uncaught instead of being
     catchable, and `connect()`'s own rejection carried no useful detail (literally `undefined`) —
     exactly why the UI error was generic. Fixed: `DialerDrawer` now attaches a device-level error
     handler before connecting, surfacing the real `TwilioError` (message + numeric code), with a
     guard so the generic catch-block fallback can't clobber it in the race between the two.
3. Extended `/api/twilio/status` (admin-only diagnostic, added mid-incident) with a SID-format
   regex check per credential and the decoded claims of a real, freshly-minted 60-second throwaway
   token (never the signed token itself — that's a live, usable call credential; SIDs alone aren't
   secret) — turned "guess what's wrong from a cryptic Twilio error" into a one-request answer.
4. **Root cause, found via that extended diagnostic**: `TWILIO_TWIML_APP_SID` was set to the exact
   same value as `TWILIO_API_KEY_SID` (an `SK...` API Key SID sitting in the TwiML App slot, which
   needs an `AP...` value) — a copy-paste mix-up between two adjacent Console fields. Twilio's
   signaling server had no idea what an `SK...` "TwiML Application" was supposed to be, hence
   "malformed." Also ruled out along the way (not the cause, but worth having checked): the TwiML
   App's Voice Request URL still pointing at the old S9N dialer's endpoint (a real misconfiguration,
   fixed regardless), and Twilio account balance (confirmed sufficient).
5. **Fixed**: user corrected `TWILIO_TWIML_APP_SID` in Vercel to the real `AP...` SID and
   redeployed. **Confirmed**: a real call was successfully placed through `DialerDrawer`'s Voice
   SDK path — Phase 1 is now genuinely done, not just shipped-and-hoped.

`/api/twilio/status` is a keeper, not a throwaway debugging artifact — worth knowing it exists for
any future Twilio-side changes (e.g. rotating the API key, buying a new number).

---

## M49 — Fixed duplicated LinkedIn on Lead detail · 2026-08-03

**Context:** direct user report — a lead's LinkedIn URL showed twice on `/o/leads/[id]`: once in
the dedicated "Contact details" row (the canonical `customFields.linkedin` key, already correctly
excluded from Additional Details via `RESERVED_FIELD_KEYS`), and again in "Additional details".
The exact-key exclusion couldn't have let the canonical key itself leak through, so the second
occurrence had to be a differently-keyed value — most likely a raw, never-formally-assigned key
(e.g. `linkedinUrl`) landing in `customFields` via lemlist's full-field capture (M39) and
surfacing through `CustomFieldsCard`'s "unassigned extra" fallback, or a duplicate admin-created
field def under a different key. Reproduced locally by injecting a `linkedinUrl` key alongside the
canonical `linkedin` key.

**Fixed**
- `app/o/leads/[id]/page.tsx`'s Additional Details exclusion is no longer a fixed-key list for
  LinkedIn — it now also matches by normalized content (lowercased, non-alphanumerics stripped,
  `includes("linkedin")`) against every field def's key/label **and** every raw `customFields` key
  on the record, so any LinkedIn-ish key variant is caught regardless of its exact spelling in a
  given database, without needing to know the stray key in advance. The canonical `linkedin` key
  (shown in Contact details) is unaffected — this only tightens what counts as a duplicate.

**Verification:** `npm run build`, `npx eslint .`, `npx tsc --noEmit` clean. Live-reproduced and
confirmed fixed against a local Postgres + real browser (Playwright): seeded a lead with both
`customFields.linkedin` and a stray `customFields.linkedinUrl` holding the same URL, confirmed the
page previously would have shown "linkedin" twice; after the fix, the string "linkedin" appears
exactly once in the rendered page (Contact details only), Additional Details shows no LinkedIn
row, zero console errors.

---

## M48 — Messages redesigned as a real conversation inbox; Opportunity detail reorder · 2026-08-03

**Context:** two direct user asks. The Messages tab (`/o/messages`) rendered every SMS as an
isolated activity-log row, with no concept of a thread even when the same lead had several
back-and-forth texts — the user asked for a better layout. Separately, on the Opportunity detail
page, the user asked to move the "Commercial" card between Stakeholders and Additional details,
with Activity and Timeline moving up to fill Commercial's old slot in the right column. Ran the
`ui-ux-pro-max` design skill for the Messages redesign.

**Changed**
- **Messages (`/o/messages`) is now a two-pane conversation inbox** (`components/crm/
  MessagesFeed.tsx`), not a flat feed. Left pane lists conversations grouped by lead (name,
  latest-message snippet, relative time, "You:" prefix for outbound), sorted by most recent
  activity; clicking one opens its full thread in the right pane as chat bubbles — inbound
  left-aligned neutral bubbles, outbound right-aligned gradient bubbles (mirrors the existing
  `.sms-bubble`/DialerDrawer and Pro coach chat visual language already in the brand system, not
  a new pattern). Search now matches across a conversation's name/company/any message text, not
  per-row. Responsive: stacks list-above-thread under 920px instead of losing the two-pane layout.
  Selection is derived state (explicit click wins if still in the filtered set, else falls back to
  the most recent conversation) rather than a `useEffect` + `setState` sync, avoiding a
  cascading-render lint error.
- **Opportunity detail (`/d/opportunities/[id]`) card order**: left column is now Stakeholders →
  **Commercial** → Additional details (was Stakeholders → Additional details, with Commercial in
  the right column); right column is now **Activity → Timeline** at the top (was Commercial →
  Activity → Timeline). Achieved purely via DOM order against the existing explicit `gc1`/`gc2`
  grid-column classes — no new layout primitives needed.

**Verification:** `npm run build`, `npx eslint .`, `npx tsc --noEmit` clean (pre-existing unrelated
lint errors in `app/api/claude`, `app/api/clay/*`, `CommandPalette.tsx` untouched). Live-verified
against a local Postgres + real browser (Playwright): created two leads with SMS interactions
(outbound via the real DialerDrawer send path, one inbound reply seeded directly), confirmed the
Messages inbox groups them into two conversations, chat bubbles render correctly in the right
alignment/color per direction, clicking a conversation switches the thread, and the narrow-viewport
(800px) stacked layout works. Created a test Account + Opportunity and confirmed the Opportunity
detail page's card order matches exactly: Stakeholders → Commercial → Additional details (left),
Activity → Timeline (right) — zero console errors in either flow.

---

## M47 — Split Location into City/State/Country + ZIP/Postal Code (Leads + Accounts) · 2026-08-03

**Context:** direct user ask — "Location" (an ad-hoc lemlist-derived free-text string on Leads,
loosely mirrored by Account's fixed "HQ" field with no edit UI at all) needed to become structured
City/State/Country + a separate ZIP/Postal Code field, on both Leads and Accounts. The user noted a
future "billing address at checkout" flow will eventually overwrite these fields, but only at the
Account stage — explicitly not built this session.

**Added**
- Four new admin-defined custom fields — **City, State, Country, ZIP/Postal Code** — shared across
  Leads and Accounts via `entity_types: ['lead','account']`, the same one-field-def-row-covers-
  multiple-entities pattern already used for "phone" (see M8/`0008`). Seeded via
  `scripts/neon/0015_city_state_country_zip.sql`, idempotent (`ON CONFLICT (key) DO NOTHING`).

**Changed**
- Nothing in application code — the existing generic custom-fields infrastructure
  (`CustomFieldsCard`, `EditLead`'s `CustomFieldInputs`, `NewRecord`'s `toFieldCfgs`, Account's edit
  form) already renders/saves any field def it's given with zero special-casing, since none of the
  four new keys were added to `RESERVED_FIELD_KEYS`. Confirmed this live rather than assuming it —
  see Verification.
- **Deliberately additive, not a migration of old data**: existing "HQ" (Account,
  `RESERVED_FIELD_KEYS`, no edit UI today) and "Location" (Lead, raw lemlist free-text landing as an
  unassigned custom field) are untouched — neither was reliably structured enough to parse
  automatically without real prod data access. A future session can decide whether to backfill/
  retire them once real data has landed in the new structured fields.

**Verification:** local Postgres + real browser (Playwright) — applied the migration, opened a
test Lead's and a test Account's Edit form, confirmed all four new fields present and functional,
filled and saved them, confirmed the Lead detail page's Additional Details card renders "City:
Garden City", "State: New York", "Country: United States", "ZIP/Postal Code: 11530" alongside
existing fields with no page errors; confirmed the same for the Account detail page ("London",
"EC1A 1BB"). **Not yet run in prod** — `scripts/neon/0015_city_state_country_zip.sql` needs the
Neon SQL Editor (sandbox can't reach Neon); until then the four fields won't appear in
`/o/admin/fields` or any Lead/Account edit form in production.

---

## M46 — "Lead Progression" bubble, auto-promote to Demo Booked, No Show outcome · 2026-08-03

**Context:** direct follow-up on M44/M45's Lead detail restructuring — the user wanted the
Demo Outcome card renamed and consolidated with First Activity/Demo Date/Product Type (previously
split across the Activity tiles and Additional Details), a real "first call or email" definition
for First Activity, and two workflow rules: auto-advance to Demo Booked once a demo is actually
scheduled, and a "No Show" outcome option.

**Changed**
- **"Demo outcome" card renamed "Lead Progression"** (`components/crm/DemoOutcomeControl.tsx`) and
  now shows **First Activity, Demo Date, and Product Type** as simple read-only text above the
  existing Outcome control — moved out of the Activity tiles and Additional Details entirely
  (still editable via the same generic Edit Lead form; only where they're *displayed* changed).
- **Activity card reverted to 4 pure engagement counts** (Email/Call/Text/Meeting) — the M44
  repurposing of tiles 1–2 for First Activity/Demo info is gone now that those live in Lead
  Progression instead.
- **"First Activity" redefined**: was "earliest interaction of any kind" (M44); now specifically
  the **earliest call or email** (`interactions.channel IN ('call','email')`) — an SMS or a synced
  non-outreach event no longer counts. Also now shown with **date + time** (`fmtDateTime`), not
  just a date.

**Added**
- **Auto-promote to "Demo Booked"** the moment both Product Type and Demo Date are on file
  (`lib/db/leads-write.ts`'s `promoteLeadToDemoBooked()`, called from `updateLead`) — mirrors
  `promoteLeadToWorking()`'s pattern and guard style: only fires from Open/Working (never
  regresses a Disqualified/Pending Qualification lead back into the active pipeline), bypasses
  `validateTransition`'s sequential-adjacency gate by design (same precedent as
  `promoteLeadToWorking`/`setDemoOutcome` — a deliberate, system-driven move, not a board drag).
- **"No Show" demo outcome** (`lib/leads/demo-outcome.ts`'s `DEMO_OUTCOMES`) — deliberately *not*
  one of the 5 canonical pipeline statuses; recording it leaves the lead's status untouched (a
  no-show just needs rebooking, not a stage change or disqualification), unlike Pending
  Qualification/Disqualified which do move the status to match.

**Verification:** `npm run build`, `npx eslint .`, `npx tsc --noEmit` clean. `npm run db:selftest`
extended with 4 new scenarios covering `promoteLeadToDemoBooked()` (Open→Demo Booked,
Working→Demo Booked, only-one-field-set stays put, Disqualified never regresses) — all pass,
alongside the full existing suite (`lemlist:ingest-smoke`, `dialer:ingest-smoke`,
`auth:selftest`). Live-verified against a local Postgres + real browser (Playwright): created a
lead, logged a call, confirmed First Activity shows "3 Aug, 02:57" (date + time, matching the
logged call); set Product Type + Demo Date via Edit, confirmed both appear in the renamed "Lead
Progression" bubble, confirmed the status badge auto-flipped to "Demo Booked", confirmed the
Outcome dropdown lists "No Show", and confirmed Additional Details no longer shows Demo Date/
Product Type (moved, not duplicated).

---

## M45 — Lead pipeline cleanup: kill the dead "Not started" badge, Created by, Contact details
reorganized, real E.164 everywhere · 2026-08-03

**Context:** six direct user asks in one batch, all about Leads/record-detail polish and data
correctness: remove a useless status badge, show who created a record and when (every object),
relocate the Lemlist campaign display, guarantee E.164 phone formatting everywhere a phone field
exists, move First/Last name and Title into Contact details, and fix a KPI that had been silently
stuck at 0 forever.

**Fixed**
- **The "Not started" badge was structurally dead.** `leads.outreachStatus` defaults to
  "Not started" at creation and nothing anywhere in the codebase ever writes it to anything else
  — so the badge (Lead detail page) and the equivalent Kanban-card badge (Leads Board) always
  showed the same value for every real lead, and the Leads list's **"In sequence" KPI**
  (`rows.filter(l => l.status === "In sequence")`) was **always 0** for the same reason. Removed
  both badges; fixed "In sequence" to count leads whose real pipeline status
  (`leadStatuses`, M37+) is **Working** instead.
- **E.164 phone formatting, extended beyond Lead's own `verifiedPhone`.** `lib/leads/phone.ts`'s
  `normalizePhone()` already normalized Lead's dedicated phone column (M35); the generic
  admin-defined custom-fields system (used by Contact's "phone" field, and any future
  Account/Opportunity phone field) never went through it at all — `parseCustomFields()` now
  normalizes any `phone`/`mobile`-keyed field the same way, for every entity. Also replaced a
  cruder, non-standard local `normPhone()` in `lib/dialer/ingest.ts` (digits-only, no leading `+`
  — genuinely not E.164) with the real `normalizePhone()`, fixing both the format and a latent
  phone-matching bug (a dialer-synced lead's `verifiedPhone` was never going to string-match a
  properly-E.164 lead's `+1...` format).

**Changed**
- **Lead detail's Activity card**: no longer shows the "Not started" outreach badge (was already
  removed from tile content in M44; this removes the separate header badge too).
- **Contact details card** (Lead detail) now shows **First name / Last name / Title** up top —
  Last name and Title moved out of Additional Details (still editable via the same generic
  EditLead form; only *where they display* changed, to avoid losing edit capability the way an
  earlier, reverted attempt at this would have — see `lib/db/custom-fields.ts`'s
  `RESERVED_FIELD_KEYS` comment for why they're deliberately *not* in that set).
- **Lemlist campaign name** moved from a chip under Contact details into the "Lemlist Campaign"
  slot in Additional Details (a display-only derived value merged into `customFields` at read
  time — `leads.lemlistCampaignId` stays the single source of truth, nothing is persisted under
  the `lemlist_campaign` key).
- **Created date + Created by** now shown on every object's detail page (Lead, Account, Contact,
  Opportunity) — previously `createdAt` only existed as an Admin-only *editable* field buried in
  the Edit modal, never displayed read-only, and `createdBy` wasn't surfaced anywhere at all
  despite the column existing on every table. New `lib/auth/users.ts`'s `userNameById()` resolves
  `createdBy` without needing a second join to `users` (would've needed drizzle's `alias()`, since
  `ownerId` already joins `users` once on Account/Contact/Opportunity).

**Dev**
- New `scripts/tsconfig.scripts.json` + `--tsconfig` flag on the `dialer:ingest-smoke` npm script
  — `normalizePhone()`'s smoke-test coverage surfaced a `tsx`-specific (not a real app/webpack
  bug, confirmed via a real Next.js dev server + Postgres + browser pass) module-resolution
  interop bug in how `tsx` loads `libphonenumber-js`'s ESM entry under this repo's root
  `moduleResolution: "bundler"` tsconfig; forcing CommonJS resolution for this one script's tsx
  invocation avoids it without touching the main tsconfig Next.js/the editor use.
- `scripts/dialer-ingest-smoke.ts`'s phone fixtures switched from a fake "555" **area code**
  (genuinely invalid in NANP, only real as a central-office/exchange code — e.g. `212-555-xxxx` is
  fine, `555-xxx-xxxx` isn't) to `212`, since the smoke test now exercises real E.164 validation
  instead of a bypass.

**Verification:** `npm run build`, `npx eslint .`, `npx tsc --noEmit` clean. All four smoke tests
(`db:selftest`, `auth:selftest`, `lemlist:ingest-smoke`, `dialer:ingest-smoke`, the last extended
with realistic phone fixtures) pass. Live-verified against a local Postgres + real browser
(Playwright): Lead detail's "Not started" badge gone, Contact details shows First/Last
name/Title, "added 3 Aug by Test Admin" on both a Lead and a freshly-created Account, E.164 phone
(`(212) 987-6543` → `+12129876543`) confirmed round-tripping correctly through the real
`updateLead` server action (not just the smoke test). Leads Board's per-card badge removal and the
Contact/Opportunity "Created by" line verified by code review (identical pattern to the
browser-confirmed Lead/Account cases) plus a clean build, not independently screenshot-verified.

---

## M44 — Admin-only product creation, renamed Product Type, Lead detail lifecycle tiles · 2026-08-02

**Context:** three direct user asks — move product-catalog creation into the admin console,
rename the product line vocabulary, and reorganize the Lead detail page's Activity tiles to
surface First Activity and Demo Date/Product Type instead of two of the four channel counts.

**Changed**
- Product-catalog creation (`NewRecord` "Add product" form) moved from `/d/products` — reachable
  by any Manager+ (`canEditAny`) — to a new Admin-only `/o/admin/products` console tab
  (`createProductAction()` in `app/o/admin/actions.ts`, `requireAdmin()`-gated). `/d/products`
  keeps its read-only catalog table and KPIs; admins now see a "Manage catalog" link there
  instead of the create button.
- Products' "Line" field options renamed **Kit/Pro/Insights/Services →
  Kit/Pro/Insights/Enterprise** (`lib/crm-data.ts`'s `prodLineMeta`). Old names kept in the
  colour map (not the create-form options) so any pre-existing product tagged with a retired
  line name keeps its colour dot instead of falling back to grey.
- Lead detail page's Activity tiles (`app/o/leads/[id]/page.tsx`): tile 1 is now **First
  Activity** (earliest logged interaction), tile 2 shows **Demo Date + Product Type** together
  (value = Demo Date, label = Product Type) — Text and Meeting count tiles are unchanged in
  slots 3–4. Both `demo_date` and `product_type` stay out of `RESERVED_FIELD_KEYS` deliberately —
  the new tile is a read-only glance, not a second editable control, so they keep showing (and
  stay editable) in Additional Details too, unlike phone/linkedin's single-edit-location pattern.

**Added**
- `lib/data/leads.ts`'s `getLeadDetail()` gained `firstActivityAt` — a dedicated
  ascending/`limit(1)` query against `interactions`, not derived from the existing 50-row-capped
  timeline (which is newest-first and would silently misreport "first" for any lead with more
  than 50 logged interactions).
- New `product_type` custom field def for Leads (select: Kit/Pro/Insights/Enterprise), seeded by
  `scripts/neon/0014_lead_product_type_field.sql` — same idempotent `ON CONFLICT (key) DO NOTHING`
  pattern as `0008`/`0013`. **Not yet run in prod.**

**Verification:** local Postgres + real browser (Playwright) — signed in as an Admin, created a
product with the new "Enterprise" option via `/o/admin/products`, confirmed it appears on
`/d/products` (no create button there, "Manage catalog" link present), confirmed the create form
is unreachable without admin. Created a Lead, set Demo Date + Product Type via Edit, confirmed the
new tile renders both correctly ("15 Aug" / "Pro") and confirmed the First Activity tile's empty
state ("—") for a lead with no logged interactions. `npm run build` and `npx eslint .` clean, no
console/page errors during the browser pass. Not yet verified in prod — this session's branch
isn't merged to `main` yet, and `0014`'s field def hasn't been seeded in Neon.

---

## M43 — Fix Lemlist company/website fields not landing on imported leads · 2026-08-02

**Context:** direct user report — a real prod lead (`bisendra@kw.com`) had Job title/Last name
populated but Organisation/Website empty, despite lemlist genuinely having that data. Confirmed
systemic across most/all imported leads. Traced live (curl run by the user against the real
lemlist API, since this sandbox has no network access to `api.lemlist.com`) plus a second,
separate repo (`s9n-dialer-companyacct`, added to this session) that turned out to be the actual
origin of the reported lead.

**Fixed**
- `lib/lemlist/client.ts`'s `getLeadById()` (`GET /leads?id=...&version=v2`) had assumed a flat
  response shape for its entire life. Confirmed live this session: lemlist actually returns an
  **array** with the profile nested under `.variables` — the same shape `getLeadByEmail()` already
  parsed correctly. Every field silently came back `null` against the real API. This broke: the
  "Import from Lemlist" campaign-browse flow (every lead skipped, no `firstName`/`email`),
  auto-create-lead-on-reply/interested/connected/positive-call, the matched-lead company backfill
  on new activity, and the `backfill-lead-organisations` admin route for any lead with a
  `lemlistLeadId` set. Fixed by extracting one shared `parseLeadItem()` helper used by both
  `getLeadById()` and `getLeadByEmail()`.
- `lib/dialer/ingest.ts`'s `DialerQueuedContact`/`syncDialerQueueContacts()` never captured a
  `website` (company domain) field at all — only `organisation`/`job_title`/`linkedin`/`last_name`.
  Added, following the same fill-only-if-missing pattern already used for those fields, on both the
  create and matched-lead-backfill code paths.

**Root cause of the reported lead specifically:** it had zero logged interactions, which (combined
with which fields were/weren't populated) pins its origin to the S9N Power Dialer's queue-sync path
(`s9n-dialer-companyacct`'s `upload.js` → `app/api/webhooks/dialer` →
`syncDialerQueueContacts()`), not GTMEngine's own "Import from Lemlist" UI — the dialer's `main` was
found to already have this live (a stale `docs/handoff.md` §11 note claimed otherwise). That repo's
`lemlist_contacts.js`/`upload.js` never capture/forward a website field either, and its own
company-**name** lookup uses a different, seemingly less reliable lemlist endpoint than the one
confirmed reliable this session — a companion fix is needed there too (not made this session; see
`docs/handoff.md` §11 for the exact diff needed).

**Verification:** `npm run lemlist:ingest-smoke` (its mock `fetch` was rewritten to the
confirmed-real array+`variables` response shape — it previously encoded the same wrong assumption
that caused the bug) and `npm run dialer:ingest-smoke` (extended with new `website`-backfill
scenarios), both passing. `npm run build` and `npx eslint .` clean. **Not yet verified live** — not
deployed to `main`/prod this session; see `docs/handoff.md`'s new banner item -1 for what's left
(deploy, then re-run `backfill-lead-organisations`).

---

## M42 — Leads display rework + auto-promote Open → Working on activity · 2026-08-02

**Context:** the user asked for the Leads list to show a specific, simpler column set, and for a
lead to automatically move from "Open" to "Working" the moment any activity is logged against it.

**Changed**
- `LeadsTable` columns reworked from Lead/Account/Campaign/Step/Enrichment/Status/Last to exactly
  **Name, Organization, Email, Phone, Last Activity** (`components/crm/LeadsTable.tsx`). `LeadView`
  (`lib/data/leads.ts`) gained `email`/`phone` fields; phone renders via the existing
  `formatPhoneDisplay()`. "Last Activity" is now genuinely activity-based — a new
  `latestActivityByLead()` query (mirrors `latestStageChangeByOpp` in `lib/data/deals.ts`) finds
  each lead's most recent `interactions` row, replacing the old field which was really just
  `leads.updatedAt` (bumped by any field edit, not specifically activity). Search (`RecordSearch`,
  M40) and the Board view's filter updated to match the new field set.

**Added**
- `promoteLeadToWorking()` (`lib/db/leads-write.ts`) — auto-promotes a lead from "Open" to
  "Working" the instant any activity attaches to it. No-op unless the lead's current status is
  exactly "Open" (never undoes a rep's deliberate stage change or resurrects a Disqualified lead).
  Wired into every path that attaches an interaction to a lead: `logManualInteraction` (manual Log
  Activity + the `DialerDrawer`), `ingestDialerCall` (real Twilio dialer webhook), and
  `ingestLemlistActivity` (lemlist webhook/poll — including a lead auto-created by its own founding
  reply, which already counts as activity).
- One-off backfill route `app/api/admin/backfill-lead-working-status` (GET diagnostic + POST
  action, `CRON_SECRET`-gated, same shape as the sibling backfill routes) — promotes existing leads
  whose activity predates `promoteLeadToWorking()`, since that function only fires on a *new*
  interaction insert and has no way to reach back and fix leads that already had activity logged.
  **Run in prod this session — promoted 148 leads.** Also fixed `backfill-leads` (the existing
  route that links orphaned lemlist interactions to a lead via `UPDATE` rather than `INSERT`) to
  call `promoteLeadToWorking()` after linking, since that path attaches activity too and had the
  same gap.

**Fixed**
- A lead with activity logged before this session stayed on "Open" forever — no new interaction
  event would ever fire again to trigger a promotion that didn't exist yet at the time. That's what
  the one-off backfill above catches up.

**Dev**
- New Scenario Q/Q2/Q3 in `scripts/db-selftest.ts` (promotion on first activity; no-op on a lead
  already past Open; no-throw on an unknown lead id), Scenario R in `scripts/lemlist-ingest-smoke.ts`
  (matched-lead promotion, freshly-auto-created-lead lands directly on Working, no regression),
  Scenario B2/M in `scripts/dialer-ingest-smoke.ts` (same, for the dialer path), and Scenario R in
  `scripts/db-selftest.ts` for the backfill route's query logic. Verified end-to-end against a local
  Postgres + real browser.

---

## M41 — Opportunity display fixes: Additional details rename, inherited Owner, label alignment · 2026-08-02

**Changed**
- Opportunity detail's "Custom fields" card renamed to **"Additional details"**, matching the label
  already used on Lead/Account/Contact detail pages — it was the odd one out.
- Opportunity detail's top banner now shows an **Owner** field. Opportunities have no owner column
  of their own; `getOppDetail` (`lib/data/deals.ts`) gained a join through `accounts.ownerId` →
  `users.name` so the deal shows the parent account's owner (falls back to "Unassigned"), the same
  relationship the account's own detail page already surfaces.

**Fixed**
- `CustomFieldsCard` (the "Additional details" grid on every object's detail page) could render
  visibly misaligned values within a row — each cell stacks a label above its value, and a long
  admin-chosen field label would wrap onto two lines while its row-neighbor stayed on one, pushing
  that cell's value down relative to its neighbor's (CSS Grid gives every cell in a row equal
  *total* height, but each cell's own content still starts at the top). Fixed by pinning every
  label to a single line (`nowrap` + ellipsis, full text via `title` on hover) so a value's vertical
  position never depends on how long its neighbor's label happens to be.

---

## M40 — Local search on every object's records display + lemlist Website backfill fix · 2026-08-01

**Added**
- Local search box above every list/board/feed view — Leads (List + Board), Accounts, Contacts,
  Opportunities (List + Board), Campaigns, Calls, Replies, Messages, Tasks — filtering client-side
  by the fields visible in that view. Separate from the global command palette (top-right, ⌘K).
  Shared `components/crm/RecordSearch.tsx` input, reused everywhere. Accounts/Contacts/
  Opportunities' list tables were previously rendered inline in their server page components with
  no client state at all — extracted into new client components (`AccountsTable`, `ContactsTable`,
  `OpportunitiesListView`) the same way `LeadsTable`/`CallsTable` already were. `TaskRows`/
  `ReplyList` (also used as small embedded dashboard/contact-detail widgets) gained an opt-in
  `searchable` prop so those mini widgets stay uncluttered.

**Fixed**
- Lemlist's Website (`companyDomain`) never backfilled onto an existing lead the way Organization
  did. `applyOrganisationPatch()` (`lib/lemlist/ingest.ts`) only ever wrote `organisation` to the
  patch object; worse, the calling guard short-circuited on `organisation` alone, so a lead that
  already had Organization from an earlier fill could never get Website filled by any later
  activity either. Both fixed: the patch now includes `website` with the same no-clobber rule, and
  the guard checks organisation AND website before skipping the hydrate. The one-off admin backfill
  route's candidate filter (renamed `missingOrganisationFilter` → `missingCompanyFieldsFilter`) was
  broadened to match — a lead with Organisation set but Website still missing is a candidate too.

---

## M39 — Show every assigned custom field, capture every lemlist field, admin field-discovery console · 2026-07-31/08-01

**Context:** two related user reports — "all fields assigned to each object need to be visible when
a record is pulled" (a field def with no value on a given record just silently didn't show, instead
of showing "Not set"), and "can you check what all fields are pulling from lemlist to fill into
records? Seems like a lot of fields are missing" (the lemlist client only ever named ~7 fields;
everything else lemlist sent — custom CSV columns, enrichment data — was silently dropped).

**Changed**
- `CustomFieldsCard` now renders every field def *assigned* to an object, not just the ones with a
  value on this particular record (shows "Not set" instead of vanishing). Was previously filtered
  to populated-only per-page, which also made the whole card disappear on a record with zero custom
  field values set, even when fields were assigned to it.
- `LemlistLeadProfile` (`lib/lemlist/client.ts`) gained an `extra: Record<string,string>` field —
  every key lemlist returns beyond the ~7 named ones (custom CSV columns, enrichment fields) now
  flows into a lead's `customFields` on import/auto-create/backfill instead of being silently
  dropped. A key only *displays* with a proper label once an admin assigns a matching Field Def
  (see Added below) — until then it surfaces via `CustomFieldsCard`'s existing "unassigned extra
  field" fallback with an auto-humanized label.

**Added**
- Admin → Fields console gained a **"Discovered fields"** card above the custom-fields table —
  lists every `customFields` key with real data on at least one record but no matching Field Def
  (sample value + record count). "Add as a field" opens the same add/edit form, pre-filled with a
  humanized label and the right object checked, submitting with a hidden `presetKey` so the new
  Field Def reuses the exact raw key rather than minting an empty duplicate next to the data it's
  meant to cover. `createFieldDef` (`lib/db/custom-fields.ts`) gained `presetKey?: string` support;
  `listDiscoveredFields()` is the new query.

**Dev**
- New Scenario P (`db-selftest.ts`) for discovered-fields promotion; Scenario F/O/O2 extended
  (`lemlist-ingest-smoke.ts`) for `extra`-field capture on auto-create and matched-lead backfill,
  with a no-clobber check. Verified end-to-end against a local Postgres + real browser.

---

## M38 — UI fixes batch: Messages tab, dialer/layout fixes, verifiedEmail cascade, Activity Timeline edit/delete · 2026-07-30/31

**Context:** a batch of direct bug reports and small feature asks following M35's dialer mockup:
a Messages nav tab for SMS replies, the Opportunity detail page's Activity card breaking the column
grid ("commercials aren't aligned below Activity isn't"), a manual visual audit (`/impeccable`
wasn't actually installed as a skill — did a real-browser audit by hand instead), and "I should be
able to edit or delete activity that was created... notes should not be visible unless clicked...
log should include date and time" plus an activity-row alignment complaint.

**Added**
- `/o/messages` — SMS thread list (`lib/data/messages.ts`, `MessagesFeed.tsx`), nav entry alongside
  Replies.
- Activity Timeline (`components/crm/Timeline.tsx`) rows are now collapsed by default (click to
  expand notes), show date **and** time, and a manually-logged entry (`source: "manual"`) can be
  **edited or deleted** in place — a lemlist/dialer-synced entry has no such controls, since editing
  it here would just drift back out of sync on the next sync. `updateManualInteraction()`/
  `deleteManualInteraction()` (`lib/db/interactions-write.ts`), scoped to `source = 'manual'` in the
  `WHERE` clause itself so a synced row is a guaranteed no-op, not just a hidden button.

**Fixed**
- Opportunity detail's Activity/Custom fields/Timeline cards were breaking out of the two-column
  layout onto their own full-width row. Unified into one `grid12` with explicit `gc1`/`gc2` column
  placement (matches the pattern the Lead detail page already used).
- `convertLeadToOpportunity` never read `lead.verifiedPhone`/`lead.verifiedEmail` when cascading
  onto a matched Contact — Prospeo-enriched phone/email silently never made it past conversion. Now
  backfills both, fill-only-if-missing (never clobbers a Contact's existing value).
- Mobile overflow at narrow viewports (inline `style={{gridColumn}}` couldn't be overridden by the
  responsive media query — switched to `.gc1`/`.gc2` CSS classes), dark-mode invisible button text
  (a global `button{font-family:inherit}` reset was missing `color:inherit`), and breadcrumb
  overflow pushing the calendar/notification icons off-screen at narrow widths — all found via
  manual real-browser audit, not an automated tool.
- A CSS stacking-context trap (`.scroll{z-index:1}`) rendered the `DialerDrawer`/modal overlays
  *beneath* the Pro FAB — removed the unneeded `z-index` (root-caused via
  `document.elementFromPoint` in a live Playwright session).

---

## M37 — Lead pipeline v2: Demo Outcome + qualification, drag-and-drop Kanban boards · 2026-07-29

**Context:** the user asked for a Kanban view on the Leads screen, then asked for real
drag-and-drop on both Leads and Opportunities (the Opportunities board was static/click-only
before this), then redefined the lead pipeline itself: 5 statuses instead of 6, plus a new Demo
Outcome workflow with a required disqualification taxonomy.

**Changed**
- Lead statuses renamed/merged from **New, In sequence, Replied, Meeting booked, Unqualified,
  Junk** (6) to **Open, Working, Demo Booked, Pending Qualification, Disqualified** (5). Shipped as
  an idempotent prod SQL bundle (`scripts/neon/0013_lead_pipeline_v2.sql`) that repoints leads off
  the two merged-away labels (`Replied`→`Working`, `Junk`→`Disqualified`) before deleting those
  rows, so no lead is left with a dangling `status_id`. Verified against a PGlite scratch
  simulation of the old 6-row seed (rename/merge + idempotency) before the user ran it in Neon.
  **Applied in prod** (user confirmed).
- `convertLeadToOpportunity` (`lib/db/convert.ts`) no longer stamps a converted lead's status to a
  hardcoded `"Meeting booked"` lookup — that label doesn't exist post-rename. `converted: true` is
  now the sole "this lead is done" marker; status is left as whatever it was pre-conversion.
- Opportunities board (`app/d/opportunities/page.tsx`) is no longer static/click-only — see Added.

**Added**
- **Demo Outcome** field on leads (`demoOutcome`, `disqualifyCategory`, `disqualifyReason`,
  `disqualifyCompetitor` columns): Qualified / Pending Qualification / Disqualified, set via a new
  `DemoOutcomeControl` on the lead detail page (`app/o/leads/[id]/page.tsx`). Qualified
  auto-converts the lead to an Opportunity (a second trigger alongside the existing Replies-inbox
  button); Pending Qualification/Disqualified move the lead's status to match. Disqualifying
  requires a category + reason from a fixed 3-category/11-reason taxonomy
  (`lib/leads/demo-outcome.ts`) — enforced server-side in the new `setDemoOutcome` action
  (`app/o/leads/actions.ts`), since nothing in the existing admin-defined custom-fields system
  supports conditional-required validation or nested/dependent options.
- **Drag-and-drop Kanban boards** for both Leads (new) and Opportunities (replacing the old static
  one) — `@dnd-kit/core`, both behind a `?view=board|list` toggle. A new pure, shared validator
  (`lib/pipeline/transitions.ts`) enforces sequential-adjacency ("no skipping stages") for both
  pipelines, with each pipeline's terminal/exit statuses (Closed Won/Lost; Pending
  Qualification/Disqualified) exempt in both directions. Wired into `updateOpportunityStage`
  (`app/d/actions.ts`) and a new `updateLeadStatus` action — the board's drag path only; the
  existing `StageSelect` dropdown and `setDemoOutcome` are deliberate actions and bypass it by
  design. Client pre-validates a drag before ever calling the server, dimming disallowed columns.
  New generic `components/board/KanbanBoard.tsx` reused by both `LeadsBoard`/`OpportunitiesBoard`;
  state pattern mirrors the existing `StageSelect.tsx`'s proven `useTransition` +
  `router.refresh()`, not React's `useOptimistic` (no precedent on this Next.js fork).
- `lib/db/builtin-fields.ts` updated with the 4 new Demo Outcome columns so they show up in the
  admin console's Built-in Fields table (`/o/admin/fields`) — missed in the first pass, caught when
  the user asked directly whether they'd been added there.

**Verified**: `tsc`/`eslint`/`npm run build` clean; all 4 existing PGlite smoke suites
(`db:selftest`, `lemlist:ingest-smoke`, `dialer:ingest-smoke`, `auth:selftest`) still pass; a
dedicated pure-function check of `validateTransition`/`allowedTargets` (13 assertions covering both
pipelines' adjacency + terminal-exemption rules); the prod SQL bundle re-verified against a PGlite
scratch copy of the old 6-row seed (exact rename/merge behaviour + idempotent re-run). Both boards
and the Demo Outcome control visually confirmed via a headless-Chromium pass against the dev server
in demo mode (screenshots, zero console errors) — including catching and fixing a real
`@dnd-kit`/Next.js SSR hydration mismatch (`DndContext` needs an explicit stable `id` prop; its
internal accessibility id otherwise falls back to a module-level counter that drifts between
server and client renders). **Not verified against a real Postgres DB from this sandbox** (no Neon
access) — the user ran the SQL bundle in prod directly.

---

## M36 — Fix: lemlist campaign names and Organization not syncing to leads · 2026-07-29

**Context:** two related reports — imported leads showed "No campaign" regardless of which lemlist
campaign they came from, and separately, a lead's Organization wasn't filling in from lemlist.

**Fixed**
- `lib/data/leads.ts` resolved a DB-backed lead's campaign name by matching its real lemlist
  `lemlistCampaignId` (`cam_...`) against the hardcoded **demo** `sequences` array (`s1`/`s2`/`s3`)
  — a real id can never match those, so every imported lead showed no campaign name at all. Now
  resolves against real campaigns via `listCampaigns()` (the same lemlist client already used for
  browsing/importing).
- `ingestLemlistActivity()` (`lib/lemlist/ingest.ts`) — the single path both the lemlist webhook
  and reconciliation cron use — only ever wrote `customFields.organisation` on the
  create-brand-new-lead path. A lead it merely *matched* (imported without a company on file, or
  auto-created before lemlist's profile had hydrated) never got Organization backfilled no matter
  how much later activity arrived. Ported the same fill-only-if-missing backfill
  `lib/dialer/ingest.ts` already had for its matched-lead path; split the fill logic into an
  exported `applyOrganisationPatch()` so it's reusable.

**Added**
- One-time backfill route `app/api/admin/backfill-lead-organisations` (GET diagnostic + POST
  action, `CRON_SECRET`-gated, same shape as the existing `backfill-leads` route) to fix
  Organization on leads already in the DB before the `ingestLemlistActivity` fix existed. Batches
  through candidates at lemlist's rate limit, safely re-runnable. **Not yet run in prod** — the
  user couldn't retrieve `CRON_SECRET` from the Vercel dashboard this session; still open, see the
  pending list.

**Verified**: extended `scripts/lemlist-ingest-smoke.ts` (PGlite) with scenarios covering the
matched-lead backfill (fires when missing, never clobbers an existing value) and the new route's
candidate-selection SQL filter (real jsonb `->>` semantics) — all pass alongside every pre-existing
scenario.

---

## M35 — Twilio dialer/SMS mockup + phone number normalization · 2026-07-29

**Context:** requested directly — click-to-call/text from a lead record, on its own branch
(`claude/twilio-dialer-messaging-hyx3ct`), separate from the existing S9N Power Dialer (`/o/calls`,
a different tool for working the campaign queue). Ask: build the UI first, then get the list of
Twilio credentials to wire it for real. See `docs/twilio-dialer.md` for the full writeup —
architecture options for the real Twilio wiring, the complete env var list, and what goes in
Vercel vs GitHub (short answer: all of it is Vercel — this repo has no GitHub Actions workflows).

**Added**
- **`DialerDrawer`** (`components/crm/DialerDrawer.tsx`) — click a lead's phone number on
  `/o/leads/[id]` to slide in a Call/Text drawer. The call flow (ringing → connected → live
  transcript → wrap-up notes) and the SMS thread are simulated client-side, since no Twilio
  credentials exist yet — but "log to Activity" is real: it calls the same `logLeadActivity`
  server action the manual Log Activity button uses, so a completed mock call or text lands a real
  `interactions` row and shows up in the lead's timeline/activity tiles immediately. Wiring the
  real Twilio Voice SDK + a transcription webhook replaces only the simulated parts — the log-to-
  Activity path doesn't change.
- **`sms` activity type** — extended `ActivityType` (`lib/db/interactions-write.ts`), the manual-
  log action's allow-list (`app/o/leads/actions.ts`), timeline type mapping (`lib/data/leads.ts`),
  and `typeMeta`/icon set (`lib/crm-data.ts`, new `message` icon) so texts show up in the timeline
  and get their own Activity tile, same as email/call/meeting. No migration needed — `channel`/
  `kind` on `interactions` are free text, not DB enums.
- **Phone normalization** (`lib/leads/phone.ts`, new `libphonenumber-js` dependency) — every phone
  number written to a lead now goes through `normalizePhone()` to E.164 (`+14155551234`), since
  Twilio's Voice/Messaging APIs require it. Wired into: Lemlist campaign import (`LemlistLeadProfile`
  gained a `phone` field, extracted from the lead profile / `variables.phone` and normalized —
  previously **not extracted at all**, despite lemlist having the data), CSV import
  (`lib/db/import-leads.ts`), and manual create/edit (`lib/db/leads-write.ts`). Falls back to the
  cleaned raw string (not silently dropped) when a number can't be parsed, so nothing manually
  typed disappears — it just stays un-dialable until fixed.

**Not done — needs Twilio credentials, see `docs/twilio-dialer.md`**
- Real outbound calling (browser Voice SDK or server-bridged), real transcription, real SMS send/
  receive, and the webhooks that make the drawer's simulated states real.

---

## M34 — Fix: "Search records" (⌘K) never searched the database · 2026-07-28

**Context:** reported directly — "search is not working." The command palette
(`components/crm/CommandPalette.tsx`, opened via the topbar search button or ⌘K/Ctrl-K) has
existed since M1, back when the whole app was static demo data. It was never updated when the app
moved to a real Postgres backend: its index was built entirely from `lib/crm-data.ts`'s hardcoded
`contacts`/`sequences` arrays, so searching for any real Lead, Account, Contact, or Opportunity —
which is everything a live user actually has — silently returned nothing.

**Added**
- `GET /api/search?q=` (`app/api/search/route.ts`) — authenticated (401 if signed out), queries
  Leads/Accounts/Contacts/Opportunities by name/email (`ilike`, 6 results per object), returns the
  same `{ label, sub, href, icon, kind }` shape the palette already renders. No-ops (empty result)
  in demo mode (`!hasDb()`).

**Fixed**
- `CommandPalette`: debounced (200ms) fetch to `/api/search` on every query, merged with the
  existing static Pages list. Dropped the demo `contacts` array from the static index entirely —
  it pointed at the legacy, still-100%-demo `/o/contacts/[id]` route (a known gap, see roadmap)
  and, once real contacts started showing up from the DB, produced confusing duplicate entries for
  the same person pointing at two different pages. Demo `sequences` (campaigns) stay in the static
  index — Campaigns has no DB backing yet.

**Verified against a real Postgres DB**: seeded data, searched for a real lead's first name, a
real account's name, and a real contact's email — all resolved to the correct live record via the
API and through the actual UI (opened the palette, typed, clicked a result, landed on the correct
`/d/accounts/[id]` page). Confirmed the endpoint 401s with no session and returns nothing for an
empty query.

---

## M33 — Fix: opportunity activity leaking onto sibling opportunities · 2026-07-27

**Context:** asked to verify the cascade explicitly — "Activity on an opp should cascade to a
contact, which should cascade to an account. If its 2 opps then activity from each shows up on
contacts, and the same logic of contacts to accounts." Set up a real-DB test against the exact
scenario: one account with two opportunities sharing the same primary contact. Opp→Contact and
Contact→Account both cascaded correctly, but the test also surfaced an unintended side effect:
because an Opportunity's timeline was entirely *derived* — "every interaction on every contact
linked to this opp" (M32's design, forced by `interactions` having no `opportunityId` column) —
logging a call specifically against Opp A also appeared on sibling Opp B's own timeline whenever
they shared a contact, even though it had nothing to do with that deal.

**Added**
- `interactions.opportunity_id` (nullable, FK → `opportunities.id`, indexed) — migration `0011`.
  Set only when an activity is logged from an opportunity's own "Log activity" button
  (`logOpportunityActivity()` now passes it through to `logManualInteraction()`). Left `null` for
  contact/account-level manual logging and for webhook-synced activity (Lemlist, dialer), which
  stays opportunity-agnostic by design.

**Fixed**
- `getOppDetail()` (`lib/data/deals.ts`): the timeline query now filters to
  `contactId IN (opp's contacts) AND (opportunityId IS NULL OR opportunityId = this opp)`, so
  activity logged on one opportunity no longer bleeds onto a sibling opportunity that happens to
  share a contact. Contact- and account-level cascades are untouched — both still show every
  interaction on that contact/account regardless of which opportunity (if any) it's tagged with.
- Opportunity detail page: the account name linked to `/d/accounts` (the list) instead of the
  specific account's detail page — found while tracing the cascade test. Now links to
  `/d/accounts/{accountId}`.

**Verified against a real Postgres DB** (fresh instance, migrations `0000`–`0011` applied, seeded):
reproduced the exact scenario from the request — Account "Halton & Merrow LLP" with opportunities
"Cognitive OS rollout" and "Legacy DMS replacement," both with "Eleanor" as primary contact. Logged
a distinct activity on each opportunity: each stayed scoped to its own opportunity's timeline
(no cross-leakage), while both still appeared on Eleanor's Contact timeline and the account's
timeline. Also confirmed a synced, opportunity-agnostic interaction (no `opportunityId`, as a
Lemlist/dialer-sourced row would be) correctly appears on **both** opportunities' timelines, since
it isn't tied to either deal specifically.

---

## M32 — Manually log a call/email/meeting/note · 2026-07-27

**Context:** every interaction until now was webhook-driven (Lemlist activity, dialer call
outcomes) — there was no way for a rep to record something that happened outside those two
providers (an in-person meeting, a call made from a personal phone, a note). Asked directly:
"where are the call and email objects?" (answer: both are rows in the one `interactions` table,
discriminated by `channel`/`kind` — see `lib/db/schema.ts`), then "I need to be able to manually
log a call or email too."

**Added**
- `logManualInteraction()` (`lib/db/interactions-write.ts`) — writes an `interactions` row with
  `source: "manual"` (a value the schema comment already anticipated), mapping a picked
  `type` (call/email/meeting/note) + `direction` onto the same channel/kind shape the webhook
  ingest paths use, so a manually-logged entry looks identical in every timeline to a synced one.
- `LogActivity` (`components/crm/LogActivity.tsx`) — a "Log activity" button + modal (type toggle
  with icons, direction, date, subject, notes) next to the Timeline card header on **all four**
  detail pages — Lead, Account, Contact, **and Opportunity** (initially left off Opportunity on
  the reasoning that its timeline already derives from its contacts; added an "Activity" tile
  section + Log button there too for consistency once that read as a real gap, not a deliberate
  omission). `logOpportunityActivity()` has nowhere to attach directly — `interactions` has no
  `opportunityId` column — so it resolves the opportunity's primary contact (falling back to any
  linked contact) and attaches there + the account, landing on the opportunity's derived timeline
  the same way any other contact activity already does.
- `logLeadActivity()` (`app/o/leads/actions.ts`), `logAccountActivity()` / `logContactActivity()`
  / `logOpportunityActivity()` (`app/d/actions.ts`) — same `canWrite` + `canEditRecord` RBAC as
  every other write action. Logging on a Contact also stamps the contact's `accountId` onto the
  interaction (mirroring what the webhook ingest paths already do), so it rolls up onto the
  account's timeline too.
- `.field textarea` styling added to `globals.css` (previously only `input`/`select` were styled —
  this is the first `<textarea>` used inside a `.field`).

**Verified against a real Postgres DB**: logged a call/email/meeting/note across all four detail
pages; confirmed each appears in its own timeline with the right icon and the Activity tile count
updating live; confirmed a note logged on a Contact also appears on its
parent Account's timeline (accountId stamping); confirmed a call logged on an Opportunity
correctly attached to its primary contact and showed up on the opportunity's own (contact-derived)
timeline; confirmed DB rows land with the correct channel/kind/source combination.

---

## M31 — Edit Accounts, Contacts, and Opportunities; new Account/Contact detail pages · 2026-07-27

**Context:** M30 shipped Lead editing only. Asked to make sure "all objects" have edit — checked
and Opportunity had a detail page to extend, but **Account and Contact had no detail page at
all** (list rows weren't even clickable). Built both from scratch, matching Lead/Opportunity's
depth, rather than bolting edit onto a page that didn't exist.

**Added**
- **Edit Opportunity** — Edit button on the existing `/d/opportunities/[id]`: name, stage,
  estimated value, custom fields, Admin-only created date.
- **`/d/accounts/[id]`** (new) — Details (domain/sector/HQ), Activity tiles, linked Contacts and
  Opportunities (clickable), Additional details, Timeline (interactions with `accountId` = this
  account) — plus Edit. `/d/accounts` list rows now link here (previously static).
- **`/d/contacts/[id]`** (new, DB-backed — distinct from the still-demo-only `/o/contacts/[id]`,
  matches `docs/crm-plan.md §7`'s originally-specced "contact-first record") — Contact details,
  Activity tiles, linked Opportunities (primary-flagged), Additional details, Timeline — plus
  Edit. `/d/contacts` list rows now link here.
- `updateAccountRecord` / `updateContactRecord` / `updateOpportunityRecord`
  (`lib/db/deals-write.ts`) + `updateAccount` / `updateContact` / `updateOpportunity`
  (`app/d/actions.ts`) — same `canWrite` + `canEditRecord` (owner-or-Manager/Admin) RBAC and
  Admin-only-created-date pattern as Lead's M30 edit action.
- `NewRecord` (`components/deals/NewRecord.tsx`, shared by all 6 Deals create flows) extended
  with `defaultValue`/`defaultChecked`/`disabled`/`hint` on `FieldCfg` and a `submitIcon` prop —
  reused directly for editing instead of writing three near-duplicate edit-modal components.
  `toFieldCfgs()` (`lib/db/custom-fields.ts`) gained an optional `values` param to pre-fill custom
  fields the same way.
- Built-in fields table: Account/Contact/Opportunity's "Created date" flipped from "System" to
  "Admin only" now that editing exists for them too.

**Fixed (found while building the above)**
- Passing `action={(fd) => updateAccount(a.id, fd)}` from a Server Component to the Client
  Component `NewRecord` crashed with "Functions cannot be passed directly to Client Components" —
  an inline closure over a Server Action doesn't serialize across the RSC boundary, only a direct
  reference or a `.bind()`'d one does. Fixed by using `updateAccount.bind(null, a.id)` (same fix
  applied to Contact/Opportunity) — the pattern Next's own docs use for passing extra args into a
  Server Action from a parent.
- `updateOpportunityRecord` only updated `estimatedValue`, not `value` — since nothing in this
  codebase syncs `opportunities.value` from a quote after creation (the money-flow rule in
  `docs/crm-plan.md §4` isn't wired up yet), `getOppDetail`'s `value ?? estimatedValue` fallback
  would have permanently masked every edit behind the stale creation-time `value`. Now sets both,
  matching what `createOpportunityRecord` already does.

**Verified against a real Postgres DB** (same local setup/teardown as M30): list-row links to
both new detail pages, Edit on all three objects persists correctly, Opportunity's displayed
value actually changes after an edit (confirms the `value`/`estimatedValue` fix), Admin-only
created date shows correctly on the Accounts tab of the admin console's Built-in fields table.

---

## M30 — Lead editing, Admin-only created date, built-in fields on the admin console · 2026-07-27

**Added**
- **Edit a lead** (`components/crm/EditLead.tsx`, `updateLead()` in `app/o/leads/actions.ts`,
  `updateLeadRecord()` in `lib/db/leads-write.ts`) — Leads previously had no edit path at all
  once created. New Edit button on `/o/leads/[id]` opens a form pre-filled from the current
  record (first name, email, phone → `verifiedPhone`, status, source, custom fields), gated by
  the same `canWrite` + `canEditRecord` (owner-or-Manager/Admin) RBAC every other write action in
  this app uses.
- **Created date, Admin-only.** The edit form's "Created date" field is `disabled` for anyone
  below Admin (with an "Admin only" hint) and, independently, the server action rejects a
  submitted `createdAt` from a non-admin even if the disabled attribute is bypassed client-side —
  verified directly (removed the attribute via devtools-equivalent JS and resubmitted; server
  still returned "Only Admins can edit the created date.").
- **Built-in fields on the admin console** (`lib/db/builtin-fields.ts`,
  `components/admin/BuiltinFieldsTable.tsx`, on `/o/admin/fields`) — a new read-only table
  listing every fixed schema column (not just admin-defined custom fields) across Leads,
  Accounts, Contacts, and Opportunities, with an "Editable by" column (Anyone with write access ·
  Admin only · System) so Created date's new Admin-only status is documented in the same place
  admins already manage custom fields.

**Fixed (found while building the above)**
- linkedin/mobile/phone are edited via their own typed inputs (Contact details' phone maps to
  `verifiedPhone`; linkedin is enrichment-derived) rather than through the generic custom-field
  system, to avoid two inputs fighting over one concept. The edit form excludes those three keys
  from `CustomFieldInputs`, which meant they'd have been silently dropped on every save (a
  not-submitted optional field is treated as "cleared" by `parseCustomFields`) — the server
  action now re-merges them from the existing record before writing.

**Verified against a real Postgres DB this session** (spun up locally, migrated, seeded, torn
down after — see docs/handoff.md testing recipe): admin edit + createdAt write persists; a
non-owner Member is correctly blocked entirely (existing ownership RBAC); an owner-Member can
edit regular fields; the createdAt bypass attempt is rejected server-side; linkedin/mobile
survive repeated edits unchanged.

---

## M29 — Sync every dialer-queued contact to a Lead, not just call outcomes · 2026-07-27

**Context:** M28 only synced a *call outcome* into GTMEngine, via `update.js`. A contact the
dialer queued but never matched an existing Lead (e.g. a fresh CSV list, or a Lemlist campaign
never imported into GTMEngine's own Leads page) would log an orphaned, unmatched interaction —
the user asked for every queued contact to create a Lead up front, so activities always have
somewhere to land.

**Added**
- `syncDialerQueueContacts()` (`lib/dialer/ingest.ts`) — batched upsert-ish sync: matches an
  incoming batch of dialer-queued contacts against existing Leads by lemlist lead id → verified
  phone → email (three `inArray` lookups regardless of batch size, not N round trips — a CSV
  upload can queue up to ~100 contacts in one call), creates a Lead (source "Dialer queue") for
  anything unmatched with a first name, and backfills `verifiedPhone`/`lemlistLeadId` onto a
  matched lead when it was missing one (so a later call on the same person matches on it too).
  Never touches an existing lead's name/company.
- `app/api/webhooks/dialer` now handles two payload shapes on the one endpoint/secret: a single
  call-outcome object (existing, M28) or `{contacts: [...]}` (new) — branches on
  `Array.isArray(payload.contacts)`. Added `maxDuration = 60` as a safety net for the larger
  batch case (same class of bug as M27's Lemlist-import timeout).
- **S9N-Dialer-CompanyAcct v1.15.0** (branch `claude/gtmengine-lead-queue-sync`, not yet merged):
  `upload.js` posts every non-blacklisted queued contact to the same `GTMENGINE_WEBHOOK_URL` —
  no new secrets needed.
- `scripts/dialer-ingest-smoke.ts` — 5 more scenarios: phone-only creation, re-queue dedup,
  cross-key backfill, within-batch duplicate collapsing, no-name skip.

---

## M28 — S9N Power Dialer integration: Calls tab + call-log sync · 2026-07-27

**Context:** the user asked to integrate the standalone S9N Power Dialer
(`the previous dialer app`, a self-contained Twilio Serverless app) into Outreach mode
as a Calls sub-section, with call logs syncing back so they show up on the lead/opportunity
record. Twilio Functions stay serverless (on Twilio) — only the frontend is embedded here.

**Added**
- `/o/calls` — new Outreach nav entry. Embeds the live dialer in an iframe (`DIALER_URL` env
  var; degrades to a "not connected" note when unset, same pattern as `lemlistConfigured()`) plus
  a real call-log table below it (`lib/data/calls.ts`, `components/crm/CallsTable.tsx`).
- `app/api/webhooks/dialer` — inbound webhook, same shared-secret-guarded/idempotent shape as
  `app/api/webhooks/lemlist` (`DIALER_WEBHOOK_SECRET`, `?token=`). Called by the dialer's
  `update.js` right after it logs a disposition.
- `lib/dialer/ingest.ts` — `ingestDialerCall()` maps the dialer's (disposition, sentiment) pairs
  onto `interactions.kind` (e.g. connected+meeting_scheduled/demo_scheduled/interested →
  `call_positive`, matching the taxonomy `lib/lemlist/ingest.ts` already used for positive call
  outcomes; left_voicemail → `voicemail`; no_answer/busy/rejected → `no_answer`; wrong_number/
  not_in_service → `bad_number`). Matches the local Lead/Contact by lemlist lead id, then verified
  phone (leads only — contacts don't have a typed phone column), then email — same precedence
  style as the lemlist ingest path. Unmatched calls are still recorded, never dropped.
- `interactions.dialerCallSid` (unique) — the Twilio CallSid, the dialer webhook's idempotency
  key (mirrors `lemlistActivityId`). Migration `drizzle/0010`, Neon bundle
  `scripts/neon/0010_dialer_call_sid.sql`.
- `/o/leads/[id]` — new Lead detail page (Outreach previously had none; interactions only
  rendered on Opportunity detail). Shows contact info, pipeline/conversion state, custom fields,
  and a timeline of every interaction — including dialer calls. The Leads table now links every
  row here (previously only converted leads, and only to the still-demo-data `/o/contacts/[id]`).
- `scripts/dialer-ingest-smoke.ts` (`npm run dialer:ingest-smoke`) — PGlite smoke test covering
  the kind-mapping table, lead-id/phone/email match precedence, CallSid idempotency, and that
  null-CallSid batch-drop rows never collide on the unique constraint.
- **S9N-Dialer-CompanyAcct v1.14.0** (separate repo, branch `claude/gtmengine-call-log-webhook`,
  not yet merged): `update.js` gains one more outbound POST — to `GTMENGINE_WEBHOOK_URL` — right
  alongside its existing Lemlist + Google Sheets pushes; `index.html` now sends the
  already-tracked `callSid` on the single-connected-contact disposition (deliberately **not** on
  the two batch/AMD-drop paths, where every contact would share one parent CallSid and collide on
  GTMEngine's dedup).

**Fixed**
- Opportunity detail's timeline classified an interaction as a "call" only when `kind === "call"`
  exactly — dialer interactions carry granular kinds (`call_positive`, `voicemail`, …), all with
  `channel === "call"`, so they'd have silently rendered as generic notes. Now checks `channel`.

**Not yet done — needs the user:**
- Add `GTMENGINE_WEBHOOK_URL` + `GTMENGINE_WEBHOOK_SECRET` as GitHub Actions secrets on
  S9N-Dialer-CompanyAcct (the code is written but the webhook is a no-op until these exist), and
  merge/deploy that repo's `claude/gtmengine-call-log-webhook` branch.
- Set `DIALER_URL=https://your-dialer.example.com/index.html` (confirmed live URL) and
  `DIALER_WEBHOOK_SECRET` in this app's (Vercel) env.
- Apply `scripts/neon/0010_dialer_call_sid.sql` in Neon.
- Verify a real call end-to-end once both sides are configured — this session had no network
  access to Twilio, so the whole path is unit-tested (PGlite) but not exercised live.

---

## M27 — Fix: Import-from-Lemlist timing out on larger campaigns · 2026-07-27

**Context:** M15's "Import from Lemlist" had been reported as "not working" in prod with no error
detail (see M15, §3.1 in past handoffs). Confirmed this session, live: user got no error and no
result — the modal just never resolved.

**Fixed**
- `hydrateLeads()` (`lib/lemlist/client.ts`) rate-limits at 15 leads/chunk with a mandatory 2.1s
  sleep between chunks (lemlist's 20-req/2s cap), and `getCampaignLeads()` requests up to 100
  leads per campaign. For a 100-lead campaign that's 6 mandatory sleeps = 12.6s on sleeps alone,
  before any fetch time — already past Vercel's 10s default Function timeout on the Hobby plan.
  Any campaign with roughly 75+ enrolled leads would silently time out.
- Added `export const maxDuration = 60` to `app/o/leads/page.tsx` — Server Actions inherit
  `maxDuration` from the route they're called from, so this covers `fetchLemlistCampaignLeads`
  without truncating how many leads a campaign can show.
- ⚠️ **Not verified against a live account** — still no network access to `api.lemlist.com` from
  this sandbox. The math is deterministic from Vercel's documented default and this code's own
  rate-limit constants, but confirm a real large campaign actually imports before treating this as
  closed. See `docs/lemlist-sync.md`.

---

## M26 — Real Prospeo person enrichment, keyed by email · 2026-07-27

**Added**
- `lib/prospeo/client.ts` — `enrichPersonByEmail()`, mirrors the lemlist client's pattern
  (`PROSPEO_KEY` env var, `prospeoConfigured()` gate, typed `ProspeoError`). Calls
  `POST https://api.prospeo.io/enrich-person` with `{data:{email}}`.
- `lib/prospeo/mapLead.ts` — maps the response onto `verifiedEmail`/`verifiedPhone` (typed lead
  columns) plus `job_title`, `linkedin`, `organisation`, `website`, `industry`, `territory`,
  `mobile`, `last_name`, and a rebucketed `no_of_employees` (custom fields). **Deliberately skips
  `annual_revenue`** — Prospeo reports it in USD with no FX conversion, and that field is
  £-denominated, so writing it unconverted would be quietly wrong; left for the rep to fill in.
- `NewLead.tsx`'s "Enrich" step — previously a pure UI stub (flipped a boolean, no network call) —
  now calls a new `enrichLeadByEmail` server action and pre-fills the create form with the result.
  Degrades honestly on no-match or a Prospeo/config error, same tone as every other "not connected
  yet" surface in the app. `CustomFieldInputs` gained an optional `values` prop
  (`defaultValue`/`defaultChecked`) to support the pre-fill; `NewRecord`'s unrelated usage is
  unaffected.
- Settings' Connections list and the Enrichment page's Prospeo card now derive their "Connected"
  badge from `prospeoConfigured()` instead of a hardcoded string — both moved to
  `force-dynamic` since they read live env config now.

**Verified live:** user tested against a real email and got "No Prospeo match for this email" —
confirms the integration reaches Prospeo and handles a clean no-match correctly (Prospeo's B2B
database doesn't cover every email; that's expected, not a bug). The happy path (a real match
populating fields) has not yet been separately confirmed.

**Open:** user asked about routing enrichment through **Floqer** (a separate workflow-automation
platform that offers Prospeo as one of several waterfall providers) instead of/alongside the direct
call. This is a materially different integration shape (async workflow/rows/polling vs. a single
synchronous REST call) — paused pending specifics only the user has (existing Floqer workflow ID?
API key env var name? replace `lib/prospeo/client.ts` or keep it as a fallback?). Not started.

---

## M25 — Fix: Fields admin Edit button appeared to do nothing · 2026-07-27

**Fixed**
- Clicking **Edit** (or **Add field**) on `/o/admin/fields` opens a form above the table — with
  production's ~19+ custom field defs, the row you clicked could be well below the fold, so the
  form opened off-screen with no indication anything happened. Scrolled the form into view
  (`formRef.current?.scrollIntoView`) when it opens.

---

## M24 — Bold visual redesign rollout, staying within Brand v6 · 2026-07-27

Follow-on to M23: once the consistency pass was done, extended the Deals-dashboard flagship
redesign to every screen.

**Added**
- Colour-accented `.kpi` tiles (icon + top accent bar, real computed data — no fabricated numbers)
  replacing the flat `.stats` grid on: Outreach dashboard, Leads, Campaigns, Replies, Tasks, both
  Admin screens (Users + Fields), and every Deals list page (Opportunities, Accounts, Contacts,
  Products, Quote, MSAs). `.kpis` uses `auto-fit` so 3-tile and 4-tile rows both lay out correctly.
- Segmented stage-distribution strip on the Deals dashboard and Opportunities list — one glanceable
  bar showing pipeline shape across stages, above the existing per-stage breakdown.
- Ring-chart treatment for win rate (Deals) and discovery coverage (Vidya), replacing plain
  fraction text.
- Contact detail's record header now matches Opportunity detail's boxed-card treatment (was a bare
  flex row); removed the now-unused `.rechead` CSS.
- Opportunity detail's header gets a stage-coloured accent bar, consistent with the KPI tiles'
  accent-bar language.
- Welcome screen's mode cards get a "Live" badge (both Outreach and Deals are live) in place of the
  old grey placeholder styling.
- Command palette panel: added an honest "scripted preview" disclosure note next to its "Grounded" badge —
  the badge and source citations were a stronger claim than the panel's actual static demo content
  supports.

**Verified** with `npm run build`, `eslint` (no new errors beyond the pre-existing `any`s in
`app/api/{claude,clay}/*`), and a full route-by-route Playwright sweep (no runtime errors).

---

## M23 — Design consistency sweep across every screen · 2026-07-27

A full-app audit, applied as targeted fixes rather than a visual overhaul (the app was already
close to Brand v6 spec). Highlights:

**Fixed**
- **Stale "Deals is V2" copy**, in four places — Deals had been fully live for a while, but the
  welcome screen's Deals card was still locked/"Coming soon", and Settings, the Contact detail
  page, and the CSV import path all still referenced a "V2" that had already shipped.
- **Systemic colour-token bug** — several admin/auth forms (login, invite-user, change-password,
  field admin) coloured error text with `--pk` (decorative pink) instead of `--red`, and used a
  stray `#35B37E` green instead of the real `--mint` token.
- **`.err` class scoping bug** — only defined as `.modal-f .err`, so two real error messages
  (email validation, reply-convert) rendered completely unstyled outside a modal footer.
- **Dead icon-rail avatar** — a hardcoded "PS" initials div with no click handler, unrelated to
  whoever was actually signed in on a live multi-user system. Wired to the real signed-in user via
  a new `AccountMenu` "rail" variant.
- **⌘K search only indexed Outreach pages** despite Deals being fully live — added every Deals
  route.
- **Missing hover states** on several elements that had `cursor:pointer` with no `:hover` (a
  clickable list, a segmented-row class shared by two dashboards, board-view opportunity cards, a
  campaign-picker row in the Lemlist import modal).
- Removed the Outreach dashboard's hardcoded fake Hero stats (a leftover pre-M16 relic — the real
  `CampaignStatsPanel` already superseded it).
- Consolidated Opportunity detail's timeline/stakeholder rows onto the existing shared `.tl`/
  `.assoc` classes instead of a one-off reimplementation.

---

## M22 — Fix: backfill only re-checked already-eligible kinds · 2026-07-23

**Context:** running the M21 backfill in prod returned real data —
`{"totalLemlistInteractions":100,"byKind":{"aircallDone":11,"aircallEnded":15,"aircallCreated":8,
"opened":15,"sent":36,"bounced":2,"conditionChosen":13},"unmatched":100}`. Every one of the 34
Aircall (call) rows was stuck under its raw lemlist `type` as `kind` (`aircallDone` etc.) —
because they were ingested *before* M21's call-outcome detection existed, and a row's `kind`
column is set permanently at ingest time. The M20/M21 backfill only looked at the *stored* `kind`
column, so it could never have found these no matter how many times it was re-run.

**Fixed**
- **Backfill now re-evaluates the raw payload, not just the stored `kind`.** New `effectiveKind()`
  in `app/api/admin/backfill-leads/route.ts` re-runs `isPositiveCallOutcome()` (now exported from
  `lib/lemlist/ingest.ts`) against each unmatched interaction's `meta` JSON, so a stale
  pre-fix `kind` no longer hides it from the backfill.

**Added**
- `POST` response gained `eligible` (rows that actually qualified after re-evaluation) and
  `reclassifiedAsPositiveCall` (how many only qualified because of the raw-payload re-check).
- `GET` diagnostic gained `eligibleAfterReevaluation` / `eligibleByKind` (a true dry-run preview
  of what `POST` would do) and `sampleMetaByKind` (one raw activity payload per kind seen) — the
  latter exists specifically so the real shape of a lemlist/Aircall payload can be confirmed
  without needing direct database access, since `isPositiveCallOutcome()`'s field-name guesses
  are still unconfirmed.
- `scripts/lemlist-ingest-smoke.ts` Scenario N: stores an interaction under a stale `kind`
  (`aircallDone`) exactly as prod data showed, then confirms the raw-payload re-check catches it.
  45 checks total, all passing.

**Next step:** re-run `POST /api/admin/backfill-leads` in prod — this is the version that can
actually reach the 34 Aircall rows already on file.

**Fixed**
- **`mapActivityType()` had no handling for call activities** — anything that wasn't a known
  email/LinkedIn `type` string fell into a default case that labeled it `channel: "email"`,
  silently wrong. Surfaced by a user report: a lead's call activity outcome was "Connected
  Positive" and no lead was created. Calls are now detected two ways: (1) any activity `type`
  containing "call"/"phone" gets `channel: "call"` instead of the wrong default; (2) a new
  `isPositiveCallOutcome()` checks several plausible fields (`outcome`, `callOutcome`,
  `disposition`, `result`, `status`, `type`) for a normalized value containing both "connect" and
  "posit" — catching `"Connected - Positive"`, `"connected_positive"`, etc. regardless of which
  field lemlist actually uses (unconfirmed against a live account, same caveat as the LinkedIn
  `type` guesses). A match sets a new `call_positive` kind, added to `AUTO_CREATE_KINDS`.
- **`AUTO_CREATE_KINDS` was defined twice** (once in `ingest.ts`, once duplicated in the backfill
  route) — how `interested` and now `call_positive` both needed a second edit to actually take
  effect in the backfill. `ingest.ts` now exports one `AUTO_CREATE_KINDS` constant; the backfill
  route imports it instead of keeping its own copy.

**Added**
- **`GET /api/admin/backfill-leads`** (same auth as the existing `POST`): read-only diagnostic —
  every lemlist-sourced interaction broken down by `kind`, plus counts already-matched-to-Lead /
  -to-Contact / unmatched. Added after a live `POST` returned `scanned: 0`, which is ambiguous on
  its own (no backlog? no data ingested at all? data under a kind this route doesn't know about?)
  — this makes it possible to tell those apart without direct DB access.
- `scripts/lemlist-ingest-smoke.ts` gained Scenarios L–M (positive call outcome auto-creates a
  Lead; a non-positive outcome like "No answer" does not). 41 checks total, all passing.

**Scope note:** call-outcome detection is a best guess at field names and value spelling — flag it
if leads still aren't appearing after this ships, and paste the raw activity payload (via the new
`GET` diagnostic's `byKind` breakdown, or server logs) so the real shape can be confirmed.

---

## M20 — Fix: M19 didn't retroactively backfill, and missed "positive" replies · 2026-07-23

**Fixed**
- **The M19 auto-create check only ran on a genuinely new interaction insert** — any reply,
  positive mark, or LinkedIn connection lemlist had already sent *before* M19 shipped was already
  sitting in `interactions` with no `leadId`, and re-processing that same activity id just hit the
  idempotent "duplicate" branch and skipped the check entirely. In practice this meant **no
  historical activity ever created a lead** — only activity arriving after the deploy would. This
  is almost certainly why leads weren't showing up as expected.
- **`AUTO_CREATE_KINDS` was missing `interested`** — lemlist tags a reply's positive sentiment as
  its own event (`emailsInterested`), separate from the plain `reply` kind M19 covered. Added, with
  its own source label (`"Lemlist — positive reply"`) so it's distinguishable from a plain reply or
  a LinkedIn connection.

**Added**
- **`POST /api/admin/backfill-leads`** (new route): one-off, re-scans `interactions` for rows that
  predate auto-create (or predate `interested` being added) and are still unmatched, and runs the
  same lead-creation logic against them retroactively — linking every matching interaction row,
  not just the first, to the resulting lead. Idempotent; safe to re-run. Same auth as the
  reconciliation poll (`Authorization: Bearer $CRON_SECRET`). **Needs to be triggered once** to
  clear the backlog — see `docs/lemlist-sync.md` slice 5 for the exact curl command.
- `lib/lemlist/ingest.ts`'s `autoCreateLeadFromActivity()` is now exported (was previously
  module-private) so the backfill route can reuse it directly.
- `scripts/lemlist-ingest-smoke.ts` gained Scenario I (positive-mark auto-create) and Scenarios
  J–K (backfill query/loop logic, run directly against PGlite since the route itself depends on
  the real-Postgres client). 34 checks total, all passing.

⚠️ The backfill route's query/loop logic is tested against PGlite; the route itself (which depends
on `lib/db/client.ts`'s real-Postgres connection) has not been exercised end-to-end from this
sandbox. Check the response body (`{ ok, scanned, created, linked, skipped }`) after triggering it
in prod.

---

## M19 — Auto-create a Lead on a Lemlist reply or accepted connection · 2026-07-23

**Deployed:** pushed to `main` (commit `a62dfb3`) — live in production.

**Added**
- **`ingestLemlistActivity()` (`lib/lemlist/ingest.ts`) now auto-creates a Lead** when an inbound
  activity is a reply (email or LinkedIn) or an accepted LinkedIn connection request, and the
  person doesn't already match an existing Lead/Contact. Runs through both the webhook and the
  reconciliation poll (both funnel through this one function). The new Lead is hydrated from
  lemlist's `getLeadById()` for a real name/email/company, tagged with a distinct source
  (`"Lemlist — replied"` / `"Lemlist — LinkedIn connected"`) and `lemlistLeadId`/
  `lemlistCampaignId`, and audit-logged as `lead.auto_created_from_lemlist`.
- New `interactions.kind` value `connected`, and best-guess `mapActivityType()` cases for
  LinkedIn-invite-accepted (`linkedinInviteAccepted`/`linkedinConnected`/`linkedinAccepted`) — ⚠️
  **not confirmed** against fetched docs or a live account, unlike the existing email/reply
  mappings. If accepted-connection events aren't creating leads in prod, check the real `type`
  string lemlist sends first.
- `scripts/lemlist-ingest-smoke.ts` gained 3 new scenarios (F–H) covering auto-create-on-reply,
  no-duplicate-on-a-second-activity-from-the-same-new-person, and auto-create-on-connection —
  mocks the lemlist HTTP call so the smoke test stays network-free. All 25 checks (old + new) pass.

**Scope note:** deliberately *not* triggered by opens, clicks, sends, "interested"/"not interested"
marks, unsubscribes, or bounces — only a reply or an accepted connection, per what was asked for
this session. If "interested" marks should also create a Lead, that's a one-line addition to
`AUTO_CREATE_KINDS` in `ingest.ts` — flagging in case the intent was broader.

---

## M18 — Campaign status filter on /o/campaigns · 2026-07-23

**Deployed:** pushed to `main` (commit `fba77e8`) — live in production.

**Added**
- **Status filter dropdown** on `/o/campaigns` — **Active** (default), **Paused**, or **All
  statuses**. Client-side filter (`components/crm/CampaignList.tsx`) over the same campaign list
  the page already fetches, so switching the filter is instant with no extra Lemlist calls. Shows
  a "no {status} campaigns" nudge toward "All statuses" when the current filter has zero matches
  but the unfiltered list doesn't.

---

## M17 — Sequences renamed to Campaigns; page now reads live Lemlist data · 2026-07-23

**Deployed:** pushed to `main` (commit `227c376`) — live in production.

**Changed**
- **"Sequences" renamed to "Campaigns"** everywhere in the UI, for homogeneity with Lemlist's own
  vocabulary: nav item, route (`/o/sequences` → `/o/campaigns`), breadcrumbs, command palette
  entry + search placeholders, dashboard card title ("Sequence performance" →
  "Campaign performance"), leads table column, settings/Pro/landing copy. `lib/crm-data.ts`'s
  demo dataset itself (the `sequences` export, `Sequence` type, `seqById`) is untouched — it's
  internal plumbing feeding several other demo surfaces (tasks, leads, replies), not user-facing.
- **`/o/campaigns` (formerly `/o/sequences`) is now a one-way, read-only sync from Lemlist**
  instead of always showing the hardcoded demo dataset: it lists every real Lemlist campaign with
  lifetime stats (enrolled, reply rate, meetings) and a real per-step breakdown (sent/opened/
  replied per step, mapped from Lemlist's `taskType` to the existing email/LinkedIn/call icons).
  Falls back to the demo campaigns when `LEMLIST_API_KEY` isn't set or a live call fails (with an
  error note in the latter case) — same demo-fallback convention as the rest of the app.
- **Dashboard's "Campaign performance" card now shares this same live data** (via
  `lib/data/campaigns.ts`'s `listCampaignViews()`) instead of its own hardcoded numbers, so the
  dashboard and the Campaigns page never show conflicting figures. Also fixed a latent bug in the
  reply-rate bar fill (`width: replyRate/10*100%` assumed demo data never exceeded 10% reply —
  now clamped to 100%, since live reply rates can be higher).

**Added**
- `lib/lemlist/client.ts`: `getCampaignStats()` now also returns a normalized `steps` array
  (`LemlistCampaignStepStat[]`) from the stats response; new `stepChannel()` maps a step's
  `taskType` (email/linkedinVisit/linkedinInvite/linkedinSend/phone/manual/conditional) to the
  three channel keys the UI already has icons for. `sumCampaignStats()` (dashboard's overall-stats
  reducer) explicitly excludes `steps` from the sum — a per-step breakdown doesn't mean anything
  aggregated across unrelated campaigns' sequences.
- `lib/data/campaigns.ts` (new): `listCampaignViews()` — the shared data layer behind both
  surfaces above. Chunks lemlist calls 15/2s (same rate-limit pattern as `hydrateLeads()` and the
  dashboard's `fetchDashboardStats()`). Uses a fixed `2020-01-01` → now range as a stand-in for
  "all time," since lemlist's stats endpoint requires explicit start/end dates.

⚠️ Same live-account caveat as M16: `getCampaignStats()` (including the newer `steps` field) has
not been exercised against a real lemlist account from this sandbox. Degrades safely to demo data
either way, but check the actual numbers once someone with prod credentials looks.

---

## M16 — Dashboard: Lemlist campaign + overall stats panel · 2026-07-23

**Deployed:** pushed to `main` (commit `e2bfb05`) — live in production.

**Added**
- **`/o` dashboard** now has a **"Lemlist performance" card** with a calendar-range picker
  (**Today · This week · Last week · This month**) and, within that range: **overall stats summed
  across every campaign**, plus a **campaign dropdown** to see the same stat set
  (emails sent/delivered, opened, replied, meetings booked) for one campaign at a time. Replaces
  the old hardcoded top-of-dashboard stat row.
- `lib/lemlist/client.ts` gained `getCampaignStats(campaignId, startDate, endDate)` (`GET
  /v2/campaigns/{id}/stats` — note this route is on `/v2/`, not the rest of the client's
  unversioned paths) and `sumCampaignStats()` to fold multiple campaigns' stats into one.
- `lib/lemlist/ranges.ts` (new): pure date-math for the four range presets, Monday-start weeks,
  computed off the server clock.
- `app/o/dashboard-actions.ts` (new): `fetchDashboardStats(range)` — lists campaigns, then fetches
  each one's stats for the range (chunked 15/2s, same rate-limit pattern as `hydrateLeads()`), and
  returns `{ campaigns, overall, perCampaign }` in one round trip so the campaign dropdown switches
  client-side with no extra fetch.

⚠️ **`getCampaignStats()` was not exercised against a live lemlist account** (no network access to
`api.lemlist.com` from this sandbox) — the response shape follows the documented OpenAPI schema
pasted into this session, and the panel degrades to the same "LEMLIST_API_KEY is not set" /
error-note treatment as the rest of the lemlist UI if a call fails, so it shouldn't break the
dashboard even if the shape is off, but the numbers themselves are unverified. Check this first if
the panel loads but shows all-zero or obviously-wrong stats.

---

## M15 — Import leads from Lemlist · 2026-07-23

**Added**
- **"Import from Lemlist"** on `/o/leads` (next to Import CSV, shown only when `LEMLIST_API_KEY`
  is set): pick a campaign, browse/search who's enrolled, select people, import as Leads. Imported
  leads carry `lemlistLeadId`/`lemlistCampaignId` (so replies keep matching, and pause-on-convert
  can work) and land their company/title/etc. in `customFields` like any other lead field.
- `lib/lemlist/client.ts` gained `listCampaigns()`, `getCampaignLeads()`, `getLeadById()`, and a
  rate-limit-aware `hydrateLeads()` (lemlist's campaign-leads listing only returns sparse ids, not
  a usable profile, so each one needs a follow-up call — batched at 15/2s to respect lemlist's
  20-req/2s cap).

⚠️ **Reported not working in production.** Built and shipped without live-account testing (this
sandbox has no network access to `api.lemlist.com`) — endpoint shapes for lead-by-id and
campaign-leads were confirmed against lemlist's own fetched docs, but the plain campaign-*list*
endpoint's shape was only assumed. The user clicked "Import from Lemlist" against a real campaign
after this shipped to `main` and reported it "not working yet," without further detail yet on
where it failed (button/campaigns/leads/import step). **Unresolved as of this writing** — see
`docs/handoff.md` §3.1 for the triage checklist and `docs/lemlist-sync.md`'s verification note for
what's confirmed vs. assumed.

---

## M14 — Every non-structural field is now a custom field · 2026-07-23

**Added**
- **Fields moved off the users/audit admin page onto their own sidebar item** (`/o/admin/fields`,
  under Workspace nav — was a `?tab=fields` tab on `/o/admin`). The Fields page now has a **search
  box** (matches label/key/type/applies-to) and **sortable columns** (click any header to sort
  asc/desc).
- **19 more fields migrated off hardcoded JSX + typed columns into `custom_field_defs`**, joining
  the system built in M13: Lead's lastName/organisation/website/mobile/phone/job_title/linkedin/
  industry/territory/no_of_employees/annual_revenue; Account's sector/hq/employees/fit_score;
  Contact's job_title/phone/linkedin (shared defs with Lead — one definition, independent values
  per record, since `job_title`/`phone`/`linkedin` mean the same thing on both objects); and
  Opportunity's expected_value/probability/currency/expected_close_date/closed_date — the last five
  were dead, unused columns before this and are now visible/editable for the first time.
- `lib/db/convert.ts` (the Lead→Opportunity conversion seam) rewritten to read Lead's migrated
  fields from `customFields` JSONB and write Account/Contact's migrated fields into *their*
  `customFields`, including a key **translation** (Lead's `industry`/`no_of_employees` →
  Account's `sector`/`employees`, since those are separate defs with different labels) and a
  same-key passthrough for the fields Lead and Contact share. Fixes a pre-existing gap where
  conversion never copied `linkedin` from Lead to the new Contact at all.

**Changed**
- `contacts.role` (saved, never displayed anywhere, a duplicate of `jobTitle`) is **removed
  entirely** — not migrated, no longer exists.
- Migrations `0008`/`0009`: `0008` seeds the 19 field defs and backfills every existing row's
  current column values into `customFields` JSONB; `0009` drops the now-unused columns. Prod bundle:
  `scripts/neon/0008_migrate_custom_fields.sql` — idempotent even after the columns are already
  gone (each backfill `UPDATE` is guarded by an `information_schema` existence check).

**Dev**
- `db-selftest` gained end-to-end coverage of the `convert.ts` rewrite: a Lead with the full
  migrated-field set converts to an Account/Contact carrying the translated/passthrough values at
  the right keys; a Lead with no `customFields` at all still converts cleanly; migration `0008`'s
  seeded defs are asserted to have the right labels/entity-types (this also proves the migration's
  SQL runs without error, since `db:selftest` applies every migration file against PGlite).

---

## M13 — Admin-defined custom fields (Leads/Accounts/Contacts/Opportunities) · 2026-07-23

**Added**
- **Custom fields** (`/o/admin/fields` as of M14, was a tab under `/o/admin` at launch): Admins can define a field once — label, type (Text,
  Number/Amount, Checkbox, Dropdown, Date), optional validation (max length / min-max range),
  required flag — and attach it to any combination of Leads/Accounts/Contacts/Opportunities via
  checkboxes. A field's *definition* is shared across the objects it's attached to; its *values*
  are independent per record (a Lead's "Budget" and an unrelated Opportunity's "Budget" don't
  sync — same schema, separate data). Values are stored in a `custom_fields` JSONB column on each
  object's own table (`lib/db/custom-fields.ts`), not a separate values table — simpler, no join
  overhead, and the sharing requirement is a definition-level concern, not a value-level one.
- Dynamic fields render automatically on **New lead** (Outreach) and **Add account / Add contact /
  New opportunity** (Deals) via a shared `CustomFieldInputs` component; validated server-side
  before insert (`parseCustomFields`). The Opportunity detail page shows any filled custom fields
  in their own card. Out of scope for now: table/list-view columns (forms + detail views only).
- Migrations `0006`/`0007` (`custom_field_defs` table + `custom_fields` JSONB columns; dropped the
  now-unused `salutation`/`twitter`/`facebook` lead columns in the same pass) —
  `scripts/neon/0006_custom_fields.sql` for prod.

**Changed**
- Removed **Salutation**, **X (Twitter)**, and **Facebook** from the lead form entirely (form,
  actions, write path, schema).
- **`/o/accounts` removed** — Accounts now live only in Deals (`/d/accounts`), matching the locked
  object model (Outreach holds Leads only; Account is born at conversion). Removed its nav entry,
  command-palette entries, and repointed the one dangling link on the Outreach contact detail page.

**Dev**
- `db-selftest` Scenario G — end-to-end coverage of the shared-across-objects field definition
  model: create a field attached to two entity types, confirm it's scoped correctly per object,
  required/range/select validation, and persisted values on both a lead and an account.

---

## M12 — Deploy pipeline fixed, lemlist cron live, prod SQL bundles applied · 2026-07-22

**Fixed**
- **Vercel deploys were silently dead for 2 days.** Two stacked causes, both invisible in the
  dashboard's normal views:
  1. `vercel.json`'s `*/30 * * * *` cron schedule is a **hard build-time rejection** on the Hobby
     plan (not a silent daily-collapse, as previously assumed here and in `docs/handoff.md` §3) —
     every deploy attempt (git push, dashboard redeploy, deploy hook) failed at the build step with
     no visible error. Fixed: reconciliation poll now runs once/day (`0 6 * * *`) — webhooks remain
     the real-time primary path, this only affects the backstop's freshness.
  2. Once (1) was fixed, git-triggered deploys were still rejected — the local git identity
     (`user.email`) wasn't a recognized GitHub account, and Vercel blocks deploys from unrecognized
     committers. Fixed by correcting the local git config; confirmed a plain `git push origin main`
     now auto-deploys cleanly end to end.
- Confirmed via `npx vercel --prod` (bypassing the dashboard/webhook path entirely) as the
  diagnostic that isolated cause (1), then a real `git push` as the diagnostic that isolated (2).

**Ops**
- **Both pending Neon SQL bundles applied in production**: `scripts/neon/deal_stages.sql` (seeds
  the 7 opportunity stages) and `scripts/neon/0005_audit_log.sql` (audit_logs table — turned out to
  already be applied). Conversion and the admin audit log are now fully live, not just crash-safe.
- **`CRON_SECRET` and `LEMLIST_API_KEY` set in prod** — the lemlist reconciliation poll
  (`/api/cron/lemlist-poll`) is verified working end-to-end against the real lemlist account
  (`{"ok":true,"fetched":100,"inserted":100}` on first run).

---

## M11 — Full-bleed layout, Vidya rename, admin audit tab, lemlist convert seam, CSV import v2 · 2026-07-21

**Added**
- **Lemlist replies + convert seam**: `/o/replies` and the dashboard's replies widget now read
  real activity from `interactions` instead of static demo data. **Convert-to-opportunity is wired
  to the real seam for the first time** (`convertLeadToOpportunity`, RBAC-gated, audit-logged) —
  it existed with zero UI trigger before this. Best-effort pauses the lead in lemlist on
  conversion (`lib/lemlist/client.ts` `pauseLead()` — **unverified against a live account**, see
  `docs/handoff.md` §3). Reconciliation-poll cron (`app/api/cron/lemlist-poll` + `vercel.json`) as
  a webhook backstop, cursor derived from existing data (no new migration).
- **CSV import v2**: rebuilt as a modal (`CsvImportModal`) with an editable column-mapping step
  (`lib/leads/field-mapping.ts`), a live preview highlighting rows missing a required field, and a
  post-import report listing every skipped row and why. **Lead source** is now an importable/
  required field (previously every import hardcoded it to "CSV import"); required fields are
  First name, Last name, Email, Lead source — rows missing any are skipped, not the whole file.
- **New lead** (`NewLead.tsx`) redesigned: starts with email (required), then a choice of Enrich
  (honest "not connected yet" note, Prospeo/Clay are still stubs) or Fill manually.
- **Admin — Audit log is its own tab** (`?tab=users|audit`) with an **Export CSV** button.

**Changed**
- **"Demo mode" renamed to "Vidya"** end-to-end (route `/o/demo` → `/o/vidya`, nav, breadcrumb,
  page copy).
- **App fills the screen everywhere** — `.content`'s 1080px reading-width cap was stopping every
  `/o` and `/d` page short of the right edge on wide screens; removed. Vidya specifically also had
  a guessed `100dvh - 300px` height offset that left dead space below the card on shorter headers;
  replaced with a real flex-fill chain (`.fill-page`) that reaches the bottom of the viewport
  regardless of header height, and still reflows/shrinks correctly when the Command palette panel opens.

**Fixed**
- **Admin console 500** — `listAuditLog()` crashed the whole `/o/admin` page when `audit_logs`
  doesn't exist yet (prod never got migration 0005). Now returns `[]` instead of throwing; the
  migration is still needed for real audit history, just no longer required for the page to open.
- **"Import CSV" was a dead-end redirect** — the Leads page's button was a plain
  `<Link href="/o/enrichment">`, not an upload action.
- **Opportunity detail page back-link** — used `className="backlink"`, which doesn't exist in
  `globals.css` (the real class is `"back"`); rendered as a giant unstyled arrow icon. Found via
  the newly-wired convert flow, which is the first thing that ever navigated a real user here.

**Dev**
- `db:selftest` Scenario E rewritten for the CSV import's new explicit-mapping contract.
- Documented a reliable local-Postgres testing recipe (`docs/handoff.md` §4) — used repeatedly
  this session to verify auth/RBAC/conversion/CSV-import end to end against real Postgres instead
  of PGlite, since those code paths need postgres-js specifically.

---

## M10 — Ownership, RBAC enforcement & audit log · 2026-07-20

**Added**
- **Manager role** — roles are now Admin > Manager > Member > Read-only (`lib/auth/rbac.ts`).
  Managers + Admins can edit any record; the admin console stays Admin-only. New predicates
  `canEditAny` / `canEditRecord`.
- **Account ownership → "book of business"** — an Account is owned by a member; its **Contacts and
  Opportunities always mirror that owner** (on create and on conversion). Reassigning an account's
  owner (`setAccountOwner`, inline control on `/d/accounts`, Manager/Admin or the owner) **cascades**
  to the whole book in one transaction. Add-account gets an Owner picker (Managers/Admins assign;
  Members own what they create).
- **Audit log** (`audit_logs`, migration `0005`) — captures all record activity + admin actions;
  `lib/audit.ts` (`logAudit`/`listAuditLog`), surfaced as a new **Audit log** card in `/o/admin`.

**Changed**
- **Edit permissions enforced** on the mutating server actions: Read-only can't create; a Member can
  only create under accounts/opportunities they own; the catalog (products) is Manager/Admin-only.
  Enforcement bites in production (demo mode = synthetic Admin).

**Dev / Ops**
- `scripts/neon/0005_audit_log.sql` — idempotent bundle to apply `0005` in the Neon SQL editor.
- Seed gives one user the **Manager** role. Verified end-to-end on embedded Postgres: RBAC matrix,
  owner mirror, cascade reassign, audit logging, and conversion-owner all pass.

## M9 — Live-discovery demo + shell UX · 2026-07-19

**Added**
- **Demo mode** (`/o/demo`, new Outreach "Live" nav item) — an **animated live-discovery space**:
  a scripted call transcript streams in real time (speaking orb via `Mark`, brand aurora), scored
  live against a **discovery framework**; **Pro flags incomplete discovery** (e.g. "Budget and
  Timeline still open") before the rep wraps. Data/logic in `lib/demo/discovery.ts` (scripted
  transcript + framework + keyword coverage), UI in `components/coach/LiveDiscovery.tsx` — built to
  swap in a real **Granola / Fireflies** feed later and to nest onto an individual record.
- **Command palette** is now a persistent **bottom-right FAB** (opens the side panel; hides when open); the
  redundant top-right button is gone and the panel defaults closed.

**Changed**
- The **account control moved to the bottom-left footer** (`AccountMenu variant="footer"`, dynamic
  user, upward menu with Admin console / Sign out), removing the duplicated top-right avatar and the
  old hardcoded footer. Top bar keeps search + calendar + notifications.

**Docs**
- **`docs/gmail-sync.md`** — requirements-first Gmail sync: the Google Cloud setup checklist
  (Internal OAuth client + Gmail API + `gmail.readonly` + offline refresh token) and the build outline.

## M8 — Deals mode (V2 kickoff) · 2026-07-19

The **Deals** half of the funnel goes live. `/d` is no longer a "coming in V2" screen — it's a full
AE workspace over the same funnel, DB-backed with demo fallback, deployed to production.

**Added**
- **Deals shell + surfaces** — a Deals mode mirroring Outreach (icon rail, mode toggle, ⌘K):
  **Dashboard** (open pipeline, weighted forecast, win rate, stage breakdown), **Opportunities**
  (Board **and** List views via `?view=`), **Accounts**, **Contacts**, **Products**, **Quote**,
  **MSAs**, and an **Opportunity record** (stakeholders, commercial + MSA, timeline).
- **New objects** (migration `0004`): `products`, `commercial_documents`, `line_items`, `msas`
  (a first-class Opportunity-level contract, separate from the money chain), `status_change_logs`.
- **DB wiring** — `lib/data/deals.ts` view layer (DB when `DATABASE_URL` is set, demo dataset
  otherwise); every `/d` page is `force-dynamic` so it reads per-request. `seedDeals()` seeds the
  catalog/opportunities/documents/MSAs.
- **Create flows for all six Deal objects** (Account, Contact, Opportunity, Product, Quote, MSA):
  a reusable config-driven modal (`components/deals/NewRecord.tsx`), `"use server"` actions with the
  demo-mode guard (`app/d/actions.ts`), and write helpers (`lib/db/deals-write.ts`). Opportunity
  create find-or-creates its stage; Contact/Opportunity and Quote/MSA get account / opportunity pickers.

**Changed**
- **Object-model pivot (locked 2026-07-19)** — **Outreach is Leads-only**; the **Account is the
  supreme parent**, born **only at conversion**: `Account → Contact → Opportunity →
  { MSA · Quote → Invoice → Receipt }`. Supersedes the eager-create idea and refines
  `crm-plan.md` §2 and `lead-deal-architecture.md` §5/§7.
- **Deals nav** — **Pipeline → Opportunities** (with the board+list toggle); **Documents → Quote**;
  **Quote and MSAs removed from the sidebar** (reached from within an Opportunity). Sidebar is now
  Dashboard · Opportunities · Accounts · Contacts · Products.
- **Pipeline stages** — added **Pending Payment**; renamed **Won → Closed Won** and
  **Lost → Closed Lost**: Demo Booked → Qualified → Proposal → Negotiation → Pending Payment →
  Closed Won → Closed Lost.

**Docs**
- **`docs/object-fields.md`** (new) — the complete field list for all 14 objects, grounded in the
  Frappe CRM doctypes, with fieldtype/doctype/conversion maps.
- `crm-plan.md` and `lead-deal-architecture.md` updated to the locked model and the new stages.

**Dev / Ops**
- **`scripts/neon/0004_apply_and_purge.sql`** — idempotent bundle to apply migration `0004` and
  purge junk accounts/contacts (Outreach = Leads-only) in the Neon SQL editor (the sandbox can't
  reach Neon). **`scripts/neon/deal_stages.sql`** — upsert the seven pipeline stages in prod.
- Prod diagnostics confirmed the database was clean (no accounts/contacts/leads), so the purge was a
  no-op. All DB-path work verified against a local/embedded Postgres.

## M7 — Admin console v1 (user management) · 2026-07-19

**Added**
- **`/o/admin`** (admin-only, via `requireAdmin()`): **Team** management — list users, **invite**
  (name/email/role/temp password), change **role** inline, **deactivate/reactivate**, and **reset
  password**. Plus a self-service **change-password** card. Reached from the account menu (Admin only).
- **Lockout guards** — can't demote/deactivate the last active admin, or deactivate yourself.
- Demo mode shows an explainer instead of user data (needs production mode).

**Changed**
- Admin gets its **own sidebar** — the Outreach/Deals mode toggle and outreach nav are hidden;
  instead a **Workspace** nav (Users) + a **Back to Outreach** link. Breadcrumb reads *Workspace › Admin*.

**Dev**
- `lib/auth/users.ts` gains `listUsers`/`setUserRole`/`setUserActive`/`updatePassword`/`activeAdminCount`.

## M6 — Auth foundation (admin console floor) · 2026-07-18

**Added**
- **Authentication** on Next 16 native primitives (Jose JWT cookie + bcryptjs + DAL + `proxy.ts`),
  **not NextAuth** (this fork renamed `middleware`→`proxy`). Two login methods: **email+password**
  and **Google Workspace SSO** (domain-restricted, invitation-only — no auto-provisioning).
- **RBAC** — Admin/Member/Read-only predicates (`lib/auth/rbac.ts`); DAL helpers
  `requireUser`/`requireRole`/`requireAdmin` re-read role+active each request.
- **Demo-mode seam** — auth is OFF until `DATABASE_URL` + `SESSION_SECRET` are both set; the open
  demo (synthetic Demo Admin) is unchanged. Shell gains an account menu + sign-out.
- Scripts: `auth:create-admin` (bootstrap first admin), `auth:selftest` (PGlite, 20 checks).

**Changed**
- `users` gains `passwordHash`, `googleSub`, `image`, `lastLoginAt` — migration `0003`.

**Docs**
- `docs/admin-console.md` — auth foundation + the console feature roadmap (tiers).

## M5 — Lemlist inbound sync foundation · 2026-07-18

**Added**
- **`interactions` table** (migration `0002`) — unified reply/call/engagement timeline, idempotent
  on `lemlistActivityId`; `contacts` gain `lemlistLeadId`/`lemlistCampaignId`.
- **Lemlist webhook receiver** (`/api/webhooks/lemlist`, token-guarded) + client + idempotent
  ingest (`lib/lemlist/*`). Inbound = webhook-driven; see `docs/lemlist-sync.md`.
- Script: `lemlist:ingest-smoke` (PGlite).

## M4 — Manual lead creation · 2026-07-18

**Added**
- **New lead** button on the Leads page opens a modal with the **full Frappe CRM Lead field set**,
  grouped Person / Company / Pipeline (salutation, name, job title, email, mobile, phone, LinkedIn;
  organisation, website, industry, territory, employee band, annual revenue, X/Twitter, Facebook;
  status + source). Saves via a server action; the list refreshes on success.
- Leads can now be created three ways: **manually**, by **CSV import**, or (later) from Lemlist.

**Changed**
- Schema gains the remaining Frappe fields (`linkedin`, `twitter`, `facebook`, `territory`) —
  migration `0001`.

**Dev**
- Self-test extended to 20 checks (manual create saves all fields, sets defaults, rejects blank
  first name).

---

## M3 — Persistent backend + CSV import · 2026-07-18

**Added**
- **Postgres backend** (Drizzle, standard `DATABASE_URL`): `users`, `accounts`, `contacts`,
  `leads` (Frappe-derived + Prospeo/Lemlist/ICP fields), `opportunities`, `opportunity_contacts`,
  and config tables for statuses/sources/stages. Base migration `0000`.
- **`convertLeadToOpportunity()`** — the lead→opportunity seam (port of Frappe `convert_to_deal`):
  reuses an existing Account (by domain→name) and Contact (by email) or creates them, opens the
  Opportunity at **Demo Booked**, links the primary contact, back-links the lead, flags it.
- **Single conversion validation gate** (`checkConvertible`) — one chokepoint for future
  preconditions (booked demo, enrichment complete, ICP threshold, verified email).
- **CSV lead import** on Enrichment: upload → live preview → import with header auto-mapping and
  de-dup by email (against existing leads + contacts, and within the file).
- Seed script from the demo dataset; `db:generate` / `db:migrate` / `db:push` / `db:seed` /
  `db:selftest` npm scripts.

**Changed**
- The **Leads page reads from the database when connected, and falls back to demo data otherwise**,
  so the live app keeps working with no DB. Manual/CSV actions show a friendly "connect Postgres"
  message until a database is provisioned.

**Dev**
- In-process **PGlite self-test** verifies the model end-to-end without provisioning a database.

---

## M2 — Architecture guardrails · 2026-07-18

**Docs**
- **`docs/lead-deal-architecture.md`** — adopt the Lead/Deal model and conversion seam from
  **Frappe CRM**. Introduces a **first-class Lead entity**, which **supersedes** the earlier
  "no separate Lead / Contact-as-lead" stance in `crm-plan.md` (§1/§9).
- **`docs/portability.md`** — cloud-portability guardrail: open standards only, avoid `@vercel/*`,
  target a lift-and-shift to **GCP (Cloud Run + Cloud SQL/AlloyDB)**. Includes the layer-by-layer
  mapping and a checklist.

---

## M1 — Outreach V1 app · 2026-07-18

**Added**
- Real **Next.js 16 App-Router app** ported from the clickable prototype (was static HTML).
- **Welcome / mode select** at `/` — Outreach live; **Deals blocked** ("Coming soon"), with a
  `/d` coming-in-V2 screen.
- **Outreach mode**: dashboard, leads, enrichment (Prospeo + Vendor 2 stubs), sequences (link out
  to Lemlist), accounts, replies, my tasks, shared contact record, and settings.
- **Shell**: icon rail, pathname-active nav, topbar, **Command palette** panel (front-end only), light/dark
  toggle, **⌘K command palette**, mobile nav drawer, branded 404.
- Brand v6 styling ported to `app/globals.css` (plain CSS); demo data + shared UI components.

**Changed**
- Root `page.tsx` replaced by the welcome screen; the original GTM-Engine API routes are untouched.

**Fixed**
- **Production 404 on Vercel**: `main` was a README-only branch, so Vercel deployed an empty repo.
  Fast-forwarded the app onto `main`; documented the "ensure Framework Preset = Next.js" and
  "don't rebuild under a live `next start`" gotchas.

---

## Not yet started (roadmap)

- **"My records" list filtering** — ownership gates *edits*; list views still don't scope to "my
  accounts/pipeline" by owner.
- **Contact record timeline** (`/o/contacts/[id]`) — still 100% demo data; a real DB-backed contact
  doesn't resolve on this route at all today. Bigger lift than it sounds (touches
  opportunities/tasks too).
- **Lemlist outbound reply-send** — only build once it's confirmed lemlist actually exposes an API
  for it (unconfirmed as of M11).
- **Quote depth** — a line-item editor (Products → Line Items) so `subtotal` is derived, plus
  Invoice/Receipt transitions; deal **forecast** view.
- GCP-readiness: `output:'standalone'` + `Dockerfile`.
- Live **Prospeo** enrichment.
- **Verify `pauseLead()`** (`lib/lemlist/client.ts`) against a real lemlist campaign — the API key
  now works (confirmed via the reconciliation poll), but this specific function, which fires on
  lead conversion, hasn't been exercised yet.
- Rotate the bootstrap admin password and the Neon connection string (both were chosen/pasted in
  chat sessions at some point) — see `docs/handoff.md` §3.

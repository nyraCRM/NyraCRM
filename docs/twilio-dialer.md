# Twilio dialer + SMS — native calling in GTMEngine

_Branch: `claude/gtmengine-handoff-review-0uomyh` · status: **Phase 1 shipped and confirmed live
(M50)** — a real call has been successfully placed through `@twilio/voice-sdk` browser calling in
`DialerDrawer`. SMS is built the same way (`sendDialerSms()`) but deliberately not yet configured
in prod — the user is holding off pending privacy-policy/consent-copy work before turning texting
on for real; nothing to build there, just env vars to add when ready (§3). **Live call
transcription (a Phase 3 item, pulled forward — M51) is also built, build/lint/tsc-clean and
PGlite-smoke-tested, but not yet verified against a real call** — needs
`scripts/neon/0018_call_transcripts.sql` run in Neon, then one real test call. **Deliberately no
recording and no consent flow** — see the callout right below before touching this again. **Phase 2
(native power-dial queue) is now built too — M53, this session** — a queue built from an active
lemlist campaign, `/o/calls/queue` (new route, `/o/calls`'s iframe untouched), real synchronous AMD
(machine detection), auto-advance. Ported from S9N's real, currently-maintained `voice.js`/
`voice_join.js`/`amd_status.js` — the user granted read access to that repo directly this round, so
this isn't guessed the way M51/M52 initially were (and in fact **corrected two wrong guesses in
M52's already-shipped lemlist push-back code** along the way — see §5b). Not yet verified against a
real call (same standing limitation as every Twilio piece this session — no live account access
here). N-simultaneous-line parallel dial is the one piece of the original Phase 2/3 roadmap still
genuinely deferred — see §7.*

**⚠️ Read this before extending live transcription further.** Real-time transcription of a call is
generally treated the same as *recording* under most US wiretap/consent statutes (all-party-
consent states — California, Florida, Pennsylvania, Washington, and roughly a dozen others — are
the strict end) — the legal trigger tends to be "capturing the content of the call," not whether
audio bytes are ever written to disk, so "we don't record" doesn't obviously get this feature out
from under those laws. This was flagged explicitly to the user before building M51; they asked to
proceed without a consent notice anyway (SMS, by contrast, is deliberately paused pending
privacy-policy work — see above). Not legal advice, just the standing risk on record so a future
session doesn't have to rediscover it.

**Goal (per the user): retire the standalone S9N Power Dialer entirely** (`/o/calls`'s
`<iframe>` embedding `the previous dialer app`) and bring all real calling natively into
this app. Phase 1 below is the calling-infrastructure foundation (proven working shapes ported
from S9N's own `token.js`/`voice.js`/`voice_join.js` — read access to that repo was used to port
its real, working TwiML/REST logic rather than reinvent it). `/o/calls`'s iframe is **untouched by
Phase 1** — decommissioning it is still a Phase 2+ step, not done yet.

**Getting a real call working took a real debugging session against prod** — see §8 for the full
story (a missing-migration outage, then a run of Twilio-signaling failures traced down to a
copy-paste mix-up between two Console SID fields). Worth reading before touching this again; it's
also where `/api/twilio/status` — a genuinely useful standing diagnostic, not a throwaway — comes
from.

## 1 · What's built now (Phase 1, M50)

- **`lib/twilio/client.ts`** — `twilioConfigured()`/`twilioSmsConfigured()` gates (mirrors
  `lib/lemlist/client.ts`'s `lemlistConfigured()` pattern), a lazy REST client, and
  `validateTwilioSignature()` for verifying `X-Twilio-Signature` on inbound webhooks.
- **`mintVoiceToken()`** (`app/o/leads/actions.ts`) — mints a short-lived Twilio Voice Access
  Token, identity = the signed-in user's id (S9N's `token.js` hardcoded `'dialer_agent'`; this app
  has real auth, so it uses it). Outgoing-only (`incomingAllow: false`) — nothing here answers
  inbound calls yet.
- **`app/api/twilio/voice`** — the TwiML App's Voice Request URL. Direct `<Dial>` to the lead's
  number, `MAX_CALL_SECS` cap (900s), a `phone_blacklist` check before ever dialing, opt-in
  recording (`record-from-answer-dual` + a consent whisper via `app/api/twilio/rec-notice`).
  Ported from S9N's `voice.js` — **direct-dial branch only**; the conference/AMD Power Dial branch
  is Phase 2.
- **`app/api/twilio/sms`** — inbound SMS webhook, writes a real inbound `interactions` row,
  idempotent on `interactions.twilioMessageSid` (a new dedicated unique column, same pattern as
  the existing `dialerCallSid`).
- **`phone_blacklist` table** (`scripts/neon/0016_phone_blacklist.sql`) — a number-level Do Not
  Call list, checked by the voice webhook. Not yet auto-populated (that needs a disposition UI —
  Phase 2); ready as a primitive (`lib/db/phone-blacklist.ts`'s `addToBlacklist()`/
  `isPhoneBlacklisted()`, `BLACKLIST_TRIGGER_DISPOSITIONS` matching S9N's own trigger list).
- **`DialerDrawer`** (`components/crm/DialerDrawer.tsx`) — now has **two call/text paths**, chosen
  by a new `twilioEnabled` prop (`twilioConfigured()`, computed server-side in
  `/o/leads/[id]/page.tsx`):
  - **Simulated** (still the default until Twilio env vars are set) — unchanged from before:
    ringing → connected → mock live transcript → auto-summarized notes → logged.
  - **Real** — `@twilio/voice-sdk` `Device.connect()` places an actual browser WebRTC call
    bridged to the lead's number. No live transcript yet (Phase 3), so ending the call shows a
    notes textarea for the rep to type what happened, then "Log call" writes it the same way the
    simulated path always did (`logLeadActivity` — that path was never touched).
  - **Text tab** real path calls a new `sendDialerSms()` server action
    (`client.messages.create()`, blacklist-checked) instead of a timeout; on success, logs exactly
    like before.
- Both `mintVoiceToken()` and `sendDialerSms()` return `{ ok: false, error }` on any failure
  (not signed in, Twilio not configured, blacklisted number, a real Twilio API error) — the drawer
  shows it inline rather than silently failing.
- **`app/api/twilio/status`** (admin-only, added mid-debugging, keep it) — reports exactly which
  required env vars are set, whether any have stray whitespace, a SID-format check per credential,
  and the decoded claims of a real freshly-minted 60-second throwaway token. Visit it logged in as
  Admin any time something Twilio-side looks wrong; see §8 for why it exists.

**✅ Confirmed live**: a real call has been placed through `DialerDrawer`'s Voice SDK path against
production. This sandbox still can't reach `api.twilio.com`/`twil.io` directly (confirmed blocked,
same finding independently reached in the S9N repo's own session notes), so every fix along the
way was verified build/lint/tsc-clean here and then confirmed live by the user — see §8 for the
full path from "still broken" to working.

## 2 · Twilio-side setup (do this in the Twilio Console, once)

1. **Twilio account** — if you don't have one already (the S9N dialer already runs on one — reuse
   that account/number rather than buying a second, unless you want them fully separate during the
   cutover).
2. **Buy/reuse a phone number** with Voice + SMS capability.
3. **Create a TwiML App** (Console → Voice → TwiML Apps) — Voice Request URL:
   `https://<your-vercel-host>/api/twilio/voice`.
4. **Create an API Key/Secret** (Console → Account → API keys) — used to mint Access Tokens
   server-side.
5. **(Optional, recommended for SMS deliverability) Create a Messaging Service** (Console →
   Messaging → Services) and attach the number to it — set its "A message comes in" webhook to
   `https://<your-vercel-host>/api/twilio/sms`. If skipping this, set `TWILIO_SMS_NUMBER` instead
   and configure that webhook directly on the phone number.
6. **Voice Intelligence** (transcription) — not needed for Phase 1; revisit for Phase 3.

## 3 · Environment variables — go in **Vercel**, not GitHub

This repo has no GitHub Actions workflows — it deploys straight from `main` to Vercel. Every
credential below is a **Vercel → Project → Settings → Environment Variables** entry, same shape as
`LEMLIST_API_KEY`/`PROSPEO_KEY` today (see `.env.example`, already updated with these — comments
inline).

| Variable | From | Used for |
|---|---|---|
| `TWILIO_ACCOUNT_SID` | Console → Account | Every Twilio API call |
| `TWILIO_AUTH_TOKEN` | Console → Account | Validating inbound webhook signatures |
| `TWILIO_API_KEY_SID` / `TWILIO_API_KEY_SECRET` | Console → Account → API keys | Minting Voice Access Tokens |
| `TWILIO_TWIML_APP_SID` | Console → Voice → TwiML Apps | Voice SDK routing |
| `TWILIO_CALLER_NUMBER` | the number you bought | Outbound caller ID (E.164) |
| `TWILIO_MESSAGING_SERVICE_SID` (or `TWILIO_SMS_NUMBER`) | Console → Messaging | Sending texts |
| `TWILIO_WEBHOOK_BASE_URL` | your Vercel prod URL | Constructs the exact URL Twilio's signature is validated against — must match what's configured in the Console |

## 4 · Live-verification status

- ✅ **Voice SDK connects and bridges audio** — confirmed with a real call.
- ✅ **`X-Twilio-Signature` validation passes** against the real deployed URL — implied by the
  above (a mismatch would 403 the `/api/twilio/voice` webhook and the call would never bridge).
- ⬜ **SMS** — not yet configured in prod (user deliberately holding off, see the status line at
  the top) — `sendDialerSms()`/inbound `/api/twilio/sms` are built and build/lint/tsc-clean, but
  nothing has sent or received a real text yet.
- ⬜ **The `phone_blacklist` check rejecting a call to a blacklisted number** (`twiml.reject()`) —
  not yet exercised against a real blacklisted number (nothing auto-populates the table yet
  either, see §5).
- ⬜ **Live transcription (M51)** — built (see the callout at the top of this doc), not yet
  confirmed against a real call. `scripts/neon/0018_call_transcripts.sql` needs running in Neon
  first.

## 5 · Deliberately not built in Phase 1

- **Recording** — the voice webhook supports `Record=1` (ported from S9N), but `DialerDrawer` has
  no toggle exposing it yet. Small follow-up once Phase 1 is verified live.
- **Auto-blacklisting off a disposition** — `BLACKLIST_TRIGGER_DISPOSITIONS` exists
  (`lib/db/phone-blacklist.ts`) but nothing calls `addToBlacklist()` yet; DialerDrawer's ad-hoc
  call has no disposition-capture UI (that's the queue/Power Dial flow, Phase 2).

## 5a · Live transcription + past call sentiment (M51, pulled forward from Phase 3)

Built this session, ahead of Phase 2 — the user asked for it directly rather than waiting for the
queue rebuild. Two separate features, both in `DialerDrawer`:

- **Past call sentiment popup**: `getLeadDetail()` (`lib/data/leads.ts`) derives
  `callSentimentHistory` from the S9N dialer integration's real disposition/sentiment data
  (`interactions.meta`, source `"dialer"` — M28/M29), off the same query `timeline` already runs.
  Shown as a card in `DialerDrawer` right after "Logged to Activity". The native Twilio call path
  itself doesn't produce structured sentiment (just notes text) — this surfaces what already
  exists from the old integration, it doesn't add new sentiment capture.
- **Live transcription, no recording**: `app/api/twilio/voice` starts Twilio's
  `<Start><Transcription>` (`both_tracks`, finalized utterances only) alongside `<Dial>`, whenever
  `TWILIO_WEBHOOK_BASE_URL` is set — unconditional, no per-call toggle. New
  `app/api/twilio/transcription` webhook appends each utterance to a new `call_transcripts` table
  (`lib/db/call-transcripts.ts`), keyed by CallSid; `DialerDrawer` polls
  `/api/twilio/transcription/[callSid]` every 2s while connected (Vercel serverless can't hold a
  websocket open, hence polling not push) and pre-fills the wrap-up Notes field from it — one
  keystroke in Notes stops any further auto-fill, so a rep editing never gets overwritten mid-edit.
  **⚠️ No consent flow, no recording** — see the callout at the top of this doc.
- **Known gap**: which Twilio track (`inbound_track`/`outbound_track`) is the rep vs. the lead is a
  best-effort guess (`lib/db/call-transcripts.ts`'s `TRACK_SPEAKER_LABEL`) — flip that one map if a
  live call comes back with speakers swapped.
- **Verification**: `npm run transcription:smoke` (new, PGlite) covers the storage layer for real —
  append-order, cross-CallSid isolation, unknown-CallSid handling. The TwiML/webhook/UI wiring is
  build/lint/tsc-clean and was curled against a local `next dev` for the auth/signature gates, but
  **not exercised against a real Twilio call** — no network to Twilio from any sandbox this project
  has used, and this session's host had no local Postgres/Docker either (unlike §10's Linux-sandbox
  recipe), so this needed more trust-the-review than usual. Treat it the same as M50's Phase 1 was
  treated before its own live-debugging round: real, but unproven until a real call is placed.

## 5b · Native power-dial queue + real AMD (M53, Phase 2 — genuinely ported this time)

The user gave direct read access to `the previous dialer app` this round (browsed via
their authenticated Chrome session — this sandbox still can't reach GitHub for a private repo any
other way). Unlike M51/M52, which built Phase 2/3 items ahead of schedule from best-understanding
guesses, this is a real port of the actively-maintained `voice.js`/`voice_join.js`/`amd_status.js`/
`dial_out.js`/`update.js` — and reading them surfaced two real bugs in M52's already-shipped
lemlist push-back code (see below), fixed as part of this round.

**Calling architecture** — genuinely different from what M50/M51's direct `<Dial><Number>` does,
and from what an earlier draft of this plan guessed (async AMD + client polling):
- `machineDetection: 'Enable'` + `asyncAmd: 'false'` on a REST-created outbound leg makes AMD
  **synchronous** — Twilio blocks that leg's own connection for ~1–2s until detection resolves,
  then routes straight to the leg's answer webhook with `AnsweredBy` already populated. No polling,
  no separate status round trip for the detection itself.
- `app/api/twilio/voice`'s new `PowerDial` branch: instead of `<Dial><Number>`, the *browser's own*
  leg joins a named conference (`pd_<CallSid>`), and the same request fires a REST
  `client.calls.create()` for the actual contact, targeting the new `voice-join` webhook.
- `app/api/twilio/voice-join` (ports `voice_join.js`, single-leg branch): human → bridges into the
  same conference the browser already joined. Machine/fax → ends the browser's own call via the
  REST API and hangs up — the browser's existing `call.on('disconnect')` handler already reacts to
  that, no new event plumbing needed.
- `app/api/twilio/amd-status` (ports `amd_status.js`): the outbound leg's terminal-failure
  callback (no-answer/busy/failed/canceled) — same "end the browser's call" response.

**Call mechanics reuse** — `DialerDrawer.tsx`'s device-connect/disconnect, live-transcript polling,
disposition capture, and logging were extracted into `components/crm/useDialerCall.ts` so the queue
(`components/crm/PowerDialQueue.tsx`) and the ad-hoc drawer share one implementation instead of
two diverging copies. `DialerDrawer` itself is now a thin wrapper around the hook — same UI, same
behavior, confirmed via a full simulated-call regression pass (connect → transcript → wrap-up →
logged) before anything else was built on top of it.

**Data model** — `dial_queue_items` (`leadId`, `ownerId`, `position`, `status`). One active queue
per rep: "my queue" is that rep's own `pending` rows; building a new one replaces them (done/
skipped rows stay as history, never deleted). No separate `dial_queues` header table — deliberate,
confirmed with the user. `lib/db/dial-queue.ts` holds the pure logic (`resolveCurrentQueueLead()`
auto-skips a blacklisted or phone-less lead, marking it `skipped` in the same pass — a rep should
never be offered someone they can't legally/practically call); `app/o/calls/queue-actions.ts` wraps
it with RBAC, matching this codebase's established `lib/db/*` (pure) vs. `app/**/actions.ts`
(auth-wrapped) split — an earlier draft of this had the pure logic living inside the actions file
directly, which would have made it untestable in `db-selftest.ts`'s PGlite style; caught and fixed
before writing tests, not after.

**A real progress-tracking bug caught by the smoke test, not by inspection**: `total`/`remaining`
initially counted *every* `dial_queue_items` row for a rep, all-time — since done/skipped rows are
never deleted, "X of Y" would have kept inflating forever across every queue a rep ever built, not
reset per rebuild. Fixed by scoping both counts to the latest build's cohort, using `createdAt` as
a free batch marker (every row from one `replaceQueue()` call shares the exact same timestamp,
since Postgres evaluates `now()` once per statement, not once per row, within a single multi-row
insert) — no header table needed to get this right.

**Queue building** (`components/crm/BuildQueueModal.tsx`) — modeled directly on the proven
`LemlistImportModal.tsx` pattern (campaign-pick → hydrate → checkbox multi-select → submit), with
two differences: only **active (running)** campaigns are offered (a queue only makes sense against
a currently-sending sequence — user's explicit ask), and an already-imported lead is still
selectable (the queue *resolves* it to the existing Lead rather than skipping it the way a straight
import would, since queuing an existing CRM record for a call is a completely normal thing to want).

**New UI**: `/o/calls/queue` (new route — `/o/calls`'s iframe stays completely untouched, with a
"Try the native power-dial queue (beta)" link added pointing to it). `PowerDialQueue.tsx` shows
progress, the current lead, a manual Call button (never auto-dials without a click), a Skip button,
and — once connected — the exact same live-transcript/disposition-picker/notes UI `DialerDrawer`
already has, via the shared hook. Logging a call auto-advances to the next lead immediately
(`advanceQueue()` marks the current item `done`); every M52 side effect (Do Not Contact
blacklisting, lemlist push-back) already fires for free through the same `logLeadActivity()` path.

**Corrected in M52's shipped lemlist push-back code, found while reading `update.js`**:
1. `pauseLead`/`markLeadInterested` were email-keyed; S9N's real, working code keys every one of
   these by **lemlist lead id**. New `pauseLeadById()`, and `markLeadInterested()`/
   `markLeadNotInterested()` split into two real body-less endpoints (the original guessed a single
   endpoint with an `{interested: boolean}` body — wrong on both counts).
2. The blacklist-pause trigger was `do_not_contact`-only; S9N's real `BLACKLIST_TRIGGERS` also
   pauses on `wrong_number`/`not_in_service` (this app's `bad_number` kind) and `no_interest`/
   `bad_fit` (`not_interested`) — widened to match. `do_not_contact` additionally still calls
   `unsubscribeLead()` (a deliberate divergence from S9N, which only pauses even for DNC — kept
   because that stronger-for-DNC decision was already made with the user in M52 given the legal
   weight, not walked back just because S9N itself is less strict there).

**Explicitly still not done**: N-simultaneous-line parallel dial (`voice_join.js`'s Sync-doc-
coordinated branch — real added coordination complexity, deliberately deferred, same as the
original roadmap said); a Leads-list multi-select queue-building alternative (lemlist-campaign-only
for now, per the user); lemlist's "mark task done" (`PATCH /tasks`, confirmed real and simple in
`update.js`, but needs a `lemlistTaskId` this app doesn't fetch/store anywhere yet); Google Sheets
push, the billing dashboard, and `battlecard.html` (explicitly excluded by the user).

**Verification**: `npm run db:selftest` gained 15 new checks (Scenario V) directly against
`lib/db/dial-queue.ts` — build/auto-skip/advance/skip/rebuild-replaces-pending, including the
progress-counter bug above. `npm run lemlist:ingest-smoke`'s existing pushback scenario updated for
the corrected endpoint shapes, still green. Full existing suite green, `build`/`eslint`/`tsc`
clean. `DialerDrawer`'s full simulated-call flow (connect → transcript → wrap-up → logged)
regression-tested in a throwaway local preview after the hook extraction; `PowerDialQueue`'s three
states (empty/working/complete) and its own simulated-call flow visually confirmed the same way.
**Not verified**: an actual queue-driven call with real AMD against a live account — needs the
user, same as every other Twilio piece here.

## 6 · Object model reused, not rebuilt

Everything downstream of "a call happened" was already real and battle-tested before this session
— Phase 1 only had to make the call itself real:
- `interactions.dialerCallSid`/`twilioMessageSid` — idempotency, already-established pattern.
- `promoteLeadToWorking()` — a logged call/text still auto-advances Open → Working.
- `logLeadActivity` → `logManualInteraction` — the exact same write path DialerDrawer, the manual
  Log Activity button, and every other "log this call" surface in the app already share.

## 7 · Roadmap — Phase 2 and Phase 3

**Phase 2 — native power-dial queue, replaces `/o/calls`'s iframe:** ~~the cutover itself~~ **done
M55 — `/o/calls` now renders the native queue directly (old iframe page's layout kept), `/o/calls`'s
iframe removed, `/o/calls/queue` redirects to `/o/calls`. See `docs/handoff.md`'s M55 entry.**
- ~~Build a queue from existing Leads / a Lemlist campaign pull.~~ **Built M53 — see §5b.**
  Lemlist-campaign-sourced only for now (active campaigns only, per the user); a Leads-list
  multi-select alternative is a real fast-follow candidate, not started.
- ~~New `dial_queue_items` table, sequential auto-advance.~~ **Built M53 — see §5b.**
- ~~AMD (answering-machine detection) skip.~~ **Built M53, genuinely ported from S9N's real
  `voice_join.js`/`amd_status.js` this time (the user granted read access) — see §5b.**
  Single-line only, as scoped — no N-simultaneous-line race-to-human coordination, that's still
  Phase 3 below.
- ~~Disposition capture~~ and ~~lemlist push-back (interested/notInterested/pause)~~ **Built
  M51/M52, and corrected against S9N's real `update.js` in M53 — see §5b.** "Mark task done"
  specifically is confirmed real and simple (`PATCH /tasks`) but still needs a `lemlistTaskId`
  this app doesn't fetch/store anywhere — genuine remaining fast-follow, not done.
- Explicitly **not** porting: Google Sheets sync (GTMEngine is now the system of record), the
  billing dashboard (`balance`/`call_charges`/`usage_breakdown`/Costs page), or `battlecard.html`
  (excluded by explicit user instruction, M53).

**Phase 3 — stretch:**
- N-simultaneous-line "Parallel Dial" — needs an atomic claim in place of S9N's Sync `ifMatch`
  revision lock (Postgres `SELECT ... FOR UPDATE` or a conditional `UPDATE ... WHERE status =
  'pending'`). The real Sync-doc-coordinated logic for this now exists to reference in
  `voice.js`/`voice_join.js`/`amd_status.js` (read this session, M53) whenever it's picked up.
- ~~Live call transcription → auto-filled notes~~ **Built M51, pulled forward ahead of Phase 2 —
  see §5a.** Not yet confirmed against a real call.

**Decommissioning S9N-Dialer-CompanyAcct**: last step, after Phase 2 ships and the user verifies
native queue-dialing works end-to-end in prod. Phase 2's core (queue + AMD) is now built (M53) but
**not yet verified live** — this is still not ready to start.

## 8 · How Phase 1 actually got to "confirmed live" (worth reading before touching this again)

Shipping the code was the easy part; getting a real call to actually connect took a full
live-debugging session against prod, in two rounds. Full detail in `docs/release-notes.md`'s M50
entry — summary here for quick orientation:

**Round 1 — every record broke (not a Twilio problem at all).** The `interactions.twilioMessageSid`
column this milestone added broke `getLeadDetail()`/`getAccountDetail()`/`getContactDetail()`/
`getOppDetail()` — all four load their timeline via `db.select().from(interactions)` with no
explicit column list, so Drizzle referenced a column that didn't exist yet on prod. **Lesson**: a
new column on a table any existing full-column `select()` reads is exactly as deploy-blocking as a
missing env var — flag it with the same weight before advising a push.

**Round 2 — real calls kept failing with `MalformedRequestError (31100)`.** Several real,
independent bugs got found and fixed along the way (not wasted motion — all are durable
hardening): env vars not actually landing on a stale deployment (needed a fresh deploy); every
`*Configured()` check trimming whitespace on the *presence* check but not on the values actually
used to build the JWT/API calls (fixed — one trimmed accessor now, `lib/twilio/client.ts`'s
`envVar()`); `Device` (from `@twilio/voice-sdk`) extending `EventEmitter` with no
`device.on('error', ...)` listener attached, so a signaling error threw uncaught instead of
reaching the UI as a readable message (fixed — `DialerDrawer` now listens for it). None of those
were *the* root cause, though. That turned out to be `TWILIO_TWIML_APP_SID` set to the exact same
value as `TWILIO_API_KEY_SID` — an `SK...` API Key SID pasted into the slot that needs an `AP...`
TwiML Application SID, a mix-up between two adjacent Console fields. Found by extending
`/api/twilio/status` to decode a real minted token's claims and regex-check each SID's
prefix/length — turned a cryptic signaling error into a one-request answer instead of another
round of guessing. **Lesson**: when a downstream error is this opaque, build the diagnostic rather
than keep guessing from the outside — it paid for itself immediately and is still there for next
time (rotating the API key, buying a new number, anything Twilio-side).

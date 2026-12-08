# Telnyx dialer — an alternate operator alongside Twilio

_Status: **Phase 1 (ad-hoc calling) + Phase 1.5 (SMS) + Phase 2 (PowerDial) all built,
build/lint/tsc-clean, NOT yet verified against a real call** — this sandbox has no network access
to Telnyx, the same standing limitation every external-API integration in this codebase has been
built under (see `docs/handoff.md`). Needs one real test call before you trust it in front of a
rep._

Direct ask: give the dialer an alternate telephony backend (Telnyx) alongside Twilio, starting
narrow — a per-call operator picker on DialerDrawer's ad-hoc "click the number" flow only — with
the same calling *experience* either way (ringing → connected → wrap-up → logged), and every call
log still lands the same place, just tagged with which operator placed it. Once that's confirmed
working, the plan is to extend the same toggle to the rest of the dialer (Dialpad, the native
power-dial queue).

Built from Telnyx's own reference examples (`github.com/team-telnyx/telnyx-code-examples` —
`webrtc-browser-calling-python`, `click-to-call-webrtc-with-ai-assist-python`,
`make-outbound-phone-call-nodejs`) and the real `telnyx`/`@telnyx/webrtc` SDK source (read
directly off GitHub — `team-telnyx/telnyx-node`, `team-telnyx/webrtc` — for the exact request/
response shapes and the `Call` state machine, not guessed).

## 1 · What's built (Phase 1)

- **`lib/telnyx/client.ts`** — `telnyxConfigured()` gate (mirrors `lib/twilio/client.ts`'s
  `twilioConfigured()`), a lazy `telnyx` SDK client, and the credential/caller-number accessors.
- **`mintTelnyxToken()`** (`app/o/leads/actions.ts`) — mints a short-lived JWT ("login_token",
  Telnyx's WebRTC auth recommendation) from a pre-created On-demand Credential
  (`TELNYX_CREDENTIAL_ID`) via `client.telephonyCredentials.createToken(id)`. Mirrors
  `mintVoiceToken()`'s shape (signed-in-user gate, one token per call) but skips creating a new
  credential per call — Telnyx's own docs warn a freshly-created credential can transiently fail
  for ~5s while it propagates, so the credential is a one-time Portal setup (§3), like Twilio's
  `TWIML_APP_SID`, and only the token is minted per call.
- **`components/crm/useDialerCall.ts`** — gained a `provider: "twilio" | "telnyx"` param
  (default `"twilio"`, so every pre-existing caller — `DialpadCall`, `PowerDialQueue` — is
  byte-for-byte unaffected) and a parallel real-call path, `startCallTelnyx()`/`endCallTelnyx()`,
  built on `@telnyx/webrtc`'s `TelnyxRTC`. Structurally mirrors `startCallReal()`/`endCallReal()`
  (Twilio) but adapted to Telnyx's event model — see §4.
- **`components/crm/DialerDrawer.tsx`** — a `telnyxEnabled` prop (mirrors `twilioEnabled`) and a
  per-call operator picker in the "idle" stage, right above the dial button. Only rendered when
  **both** `twilioEnabled` and `telnyxEnabled` are true — with only one configured (the common
  case today), calling behaves exactly as it always has, no picker shown.
- **`interactions.operator`** (`lib/db/schema.ts`, `scripts/neon/0027_interactions_operator.sql`)
  — nullable text column, `"twilio"` · `"telnyx"`. Set only for a real (non-simulated) native-
  dialer call; every existing row and every non-call interaction stays null. Threaded through
  `ManualActivityInput`/`logManualInteraction` (`lib/db/interactions-write.ts`) and both call-log
  write paths (`logLeadActivity`, `logAdHocCall`).
- **Call log** (`lib/data/calls.ts`, `components/crm/CallsTable.tsx`) — a new Operator column.
- **`app/api/telnyx/webhook`** — one URL for both the Credential Connection (voice) and the
  Messaging Profile (sms) in the Portal, dispatching on the unwrapped event's `event_type`. Always
  200s. The SMS side: `message.received` writes an inbound `interactions` row (§6). The voice side
  was a pure placeholder through Phase 1 (see §2) — Phase 2 (§7) gives it real work: the
  PowerDial AMD/conference-bridge state machine.

### SMS (Phase 1.5)

Direct ask, after voice was confirmed working: alternate SMS the same way, "remember we planned
this for Twilio — do it for Telnyx instead." Twilio SMS (`sendDialerSms()`) was built earlier but
deliberately never turned on in prod pending consent/privacy-policy copy — that's a texting-itself
concern, not a Twilio-specific one, so it applies here too; this is wired the same "built but only
live once you set the env vars" way.

- **`sendTelnyxSms()`** (`app/o/leads/actions.ts`) — mirrors `sendDialerSms()`, one REST call
  (`client.messages.send({ to, text, messaging_profile_id | from })`) — no access token or
  connection needed, texting is stateless unlike voice's WebRTC session.
- **`lib/telnyx/ingest.ts`** — `ingestInboundTelnyxSms()`, mirrors `lib/twilio/ingest.ts`'s
  `ingestInboundSms()` exactly (phone-only lead match, idempotent insert), called from the webhook
  above on `message.received`. Idempotency key: `interactions.telnyx_message_id`
  (`scripts/neon/0028_interactions_telnyx_message_id.sql`), the Telnyx analogue of
  `twilio_message_sid`.
- **`DialerDrawer.tsx`**'s Text tab gained its own operator picker, independent of the call one —
  `twilioSmsEnabled`/`telnyxSmsEnabled` (from `twilioSmsConfigured()`/`telnyxSmsConfigured()`),
  shown only when both are configured. Independent on purpose: texting doesn't need voice's WebRTC
  credential at all, so a deployment could run calls on one provider and texts on the other.
  Fixed a small pre-existing rough edge while touching this: the text tab used to gate its
  real-vs-simulated choice on the *voice* `twilioEnabled` flag, not a texting-specific one — inert
  in practice (Twilio SMS was never actually turned on), but now uses `twilioSmsEnabled` properly.
- **`interactions.operator`** now also covers `sms` rows (was call-only) — set for a real send on
  either provider, left null for a simulated one.

## 2 · Why Phase 1 had no webhook route, and still no live transcription

Twilio's browser calling model requires a server-side webhook (`app/api/twilio/voice`) on *every*
call — the Voice SDK always POSTs to the TwiML App's Voice Request URL for instructions on what to
do. Telnyx's WebRTC Credential Connection works differently for the plain point-to-point case: a
browser call placed via `client.newCall({ destinationNumber })` against a Connection with an
Outbound Voice Profile attached dials straight out with **no server-side Call Control webhook
needed at all** — confirmed against Telnyx's own `click-to-call-webrtc-with-ai-assist-python`
example, which places real outbound PSTN calls with zero webhook handling in its Flask app. So
Phase 1 shipped with no `/api/telnyx/*` voice handling at all — there was nothing for it to do yet.

Phase 2 (§7) is the first thing that actually needs Call Control webhook events
(`call.initiated`, `call.machine.detection.ended`, `call.hangup`), and now has them — but only for
PowerDial's own AMD/conference-bridge flow, not for transcription. Live transcription for a Telnyx
call (DialerDrawer still shows a plain "not available yet" note instead of Twilio's live bubbles)
would need its own separate webhook wiring (`call.transcription`-style events, not covered by what
Phase 2 built) — left as a clearly-scoped gap for a future phase, not silently missing.

## 3 · Env vars (one-time Telnyx Portal setup)

```
TELNYX_API_KEY=          # Portal -> API Keys — bearer auth for every REST call (no separate
                          #   Account SID / Auth Token split like Twilio; one key does it all)
TELNYX_CREDENTIAL_ID=    # Portal -> your WebRTC Credential Connection -> create an On-demand
                          #   Credential, use its id here. The Connection itself needs an Outbound
                          #   Voice Profile attached so browser-originated calls can dial PSTN.
TELNYX_CALLER_NUMBER=    # the Telnyx DID to show as caller ID — outbound caller ID
TELNYX_PUBLIC_KEY=       # Portal -> Keys & Credentials -> Public Key — required for inbound webhooks
                          #   signatures (app/api/telnyx/webhook)
TELNYX_CONNECTION_ID=    # PowerDial only (§7) — the Call Control App/Connection id used to
                          #   REST-dial the AMD-gated PSTN leg (calls.dial's connection_id).
                          #   Usually the same Connection TELNYX_CREDENTIAL_ID's On-demand
                          #   Credential belongs to (that credential's own "resource_id").

# SMS — independent of voice above, but if the same Telnyx number handles both voice and SMS,
# TELNYX_CALLER_NUMBER is reused automatically and nothing more needs setting. Only add one of
# these if texting should use a *different* number/profile than voice does.
TELNYX_MESSAGING_PROFILE_ID=  # Portal -> Messaging -> Messaging Profiles -> your profile's id.
                               #   Set its Inbound Settings webhook URL to the same
                               #   /api/telnyx/webhook URL voice uses above.
TELNYX_SMS_NUMBER=            # a different Telnyx number to text from, if not TELNYX_CALLER_NUMBER
```

`telnyxConfigured()` checks the first three (voice); `telnyxSmsConfigured()` checks
`TELNYX_API_KEY` plus a way to identify the sender — a Messaging Profile, a dedicated SMS number,
or (falling back to) `TELNYX_CALLER_NUMBER`, so a single-number setup needs nothing beyond the
four voice vars already above. `sendTelnyxSms()`'s own from-number fallback order matches this
exactly. Run `scripts/neon/0027_interactions_operator.sql` and
`scripts/neon/0028_interactions_telnyx_message_id.sql` in the Neon SQL Editor before any of this
does anything in production (same "sandbox can't reach Neon, you run it" posture as every prior
migration here).

## 4 · Telnyx's call-state model vs. Twilio's

Twilio's Voice SDK fires distinct named events on the `Call` object (`accept`, `disconnect`,
`cancel`, `error`). Telnyx's `TelnyxRTC` instead fires one generic `telnyx.notification` stream on
the *client*, and you switch on `notification.call.state` yourself. Confirmed directly against the
SDK source (`team-telnyx/webrtc`, `packages/js/src/Modules/Verto/webrtc/constants.ts`):

```
State: new · requesting · trying · recovering · ringing · answering · early · active · held ·
       hangup · destroy · purge
```

`useDialerCall.ts`'s `startCallTelnyx()` maps this onto the same four-stage UI Twilio uses:
- `active` → `"connected"` (starts the elapsed-time timer)
- `hangup`/`destroy` (both fire in sequence on end — handled once, via a ref guard) → `"wrapup"`
  if the call was ever active, else treated like Twilio's `cancel` (no answer/rejected): an error
  message and back to `"idle"`. This "was it ever active" check drives the branch (state
  transitions actually observed in the SDK source, not guessed cause strings); `call.cause`/
  `call.causeCode` are still surfaced verbatim in the error message and a `console.error` once
  hangup fires, since the exact cause-string vocabulary wasn't confirmed against a live call —
  useful to a rep/dev reading the failure, just not branched on.

## 5 · Verification checklist for the first real test call

1. Run `scripts/neon/0027_interactions_operator.sql` in Neon.
2. Set the four voice env vars above in Vercel; redeploy.
3. On a Lead with a phone number, open the dialer drawer — the operator picker should appear
   (only if Twilio is *also* configured; otherwise Telnyx silently becomes the only option with no
   picker, by design).
4. Place a call via Telnyx. Confirm: ringing → connected audio both directions → hang up → wrap-up
   form appears → disposition/notes save → the lead's timeline shows the call with `operator:
   "telnyx"` (check via the Calls tab's new Operator column, or a direct DB query).
5. Also place one via Twilio from the same picker, to confirm the two don't interfere with each
   other's state (separate refs/client instances per call, torn down on `reset()`).
6. If step 4 fails at the `client.newCall()`/`telnyx.ready` stage: **confirmed live** — the
   Credential Connection's Outbound Voice Profile not being attached is a real, reproducible cause
   (auth/signaling succeeds — "Connected to Telnyx", "New Call" both log fine — but every call
   dies within ~1s of the SDP offer, before ever reaching `active`). Portal → the Connection →
   attach an Outbound Voice Profile. Telnyx doesn't validate this at credential-creation time.

## 6 · Verification checklist for SMS

1. Run `scripts/neon/0028_interactions_telnyx_message_id.sql` in Neon.
2. If texting from the same number voice already uses, nothing more to set — `TELNYX_CALLER_NUMBER`
   covers it. Only set `TELNYX_MESSAGING_PROFILE_ID`/`TELNYX_SMS_NUMBER` for a different
   number/profile. Redeploy if you changed anything.
3. Point the Messaging Profile's Inbound Settings webhook URL at the same
   `https://<host>/api/telnyx/webhook` used for voice — the route dispatches on event type, one
   URL covers both.
4. Text tab: send an outbound text via Telnyx, confirm it shows "Delivered" and the lead's
   timeline shows it with `operator: "telnyx"`.
5. Text the Telnyx number back from a real phone — confirm an inbound `interactions` row appears
   (channel `sms`, direction `inbound`, `source: "telnyx"`) and, if the number matches a Lead,
   that lead promotes to Working the same way an inbound Twilio text already does.

## 7 · PowerDial (Phase 2 — AMD-gated conference bridge)

Direct ask, after Phase 1 shipped: parity with `PowerDialQueue.tsx`'s existing Twilio power-dial
flow (one outbound PSTN leg per queued lead, AMD gating whether the rep's browser leg ever gets
bridged to it, auto-outcome + auto-advance on voicemail/no-answer/busy) — not the (unbuilt on
either provider) true N-simultaneous-line dialing. Built from the real `telnyx` npm SDK's own type
definitions (read directly off `node_modules/telnyx`), not guessed API shapes.

### Mechanism

Telnyx has no TwiML-style synchronous "what should this call do" callback — the browser's
`newCall({ destinationNumber })` just dials straight out (§2). So instead of intercepting *before*
the leg dials (impossible), this intercepts an *already-dialing* leg via a documented Telnyx
primitive: `conferences.create({ call_control_id, name })` — "Create a conference from an
**existing** call leg... the call will be automatically bridged to the conference," regardless of
what that leg was already doing. This is the direct analogue of Twilio's `<Dial><Conference>`
rendezvous (`voice/route.ts`), just invoked via REST instead of returned as TwiML.

PowerDial passes signed, short-lived call state through `@telnyx/webrtc` and verifies it when Telnyx echoes it back. The server rechecks the user before loading their queue. PSTN legs use a separate signing audience for their correlation state. Set `SESSION_SECRET` for PowerDial and `TELNYX_PUBLIC_KEY` for webhook verification.

**Full flow** (`app/api/telnyx/webhook/route.ts`):
1. Browser (PowerDial + Telnyx): `client.newCall({ destinationNumber: phone, clientState: signedPowerDialState })` — same target as an ordinary call, just tagged.
2. `call.initiated` fires for that leg. The server verifies the signature and the user’s current access:
   - `conferences.create({ call_control_id: agentLegId, name: "pd_" + agentLegId })` — parks the agent's leg in a fresh conference, pre-empting its progress toward the lead.
   - `calls.dial({ connection_id, from: callerNumber, to: leadPhone, answering_machine_detection: "detect", timeout_secs: 55, time_limit_secs: 900, client_state: signedPstnState })` — places the real, AMD-gated PSTN leg.
3. `call.machine.detection.ended` fires for the PSTN leg (`result: 'human' | 'machine' | 'not_sure'`). Verify the PSTN call state:
   - `result === "human"` → `conferences.actions.join(conferenceId, { call_control_id: pstnLegId })` — bridges in. Conservative flip, same posture as Twilio's `voice-join.ts` M63 fix: only a positive `human` bridges; `not_sure`/`machine` do not.
   - otherwise → `recordAutoOutcome(parentId, "machine" | "unknown")`, then hang up both legs.
4. `call.hangup` for the PSTN leg with a terminal cause reached *before* AMD ever resolved (`no_answer`, `timeout`, `user_busy`, `call_rejected`, `originator_cancel`, `not_found`) → same auto-outcome-then-hangup-parent pattern as `amd-status/route.ts`, mapped to Telnyx's own `hangup_cause` vocabulary.
5. Browser's `telnyx.notification` hangup/destroy handler (`useDialerCall.ts`) is PowerDial-gated: it calls the same `checkAutoOutcome()` Twilio uses (now parameterized by provider) against the new `/api/telnyx/dial-outcome/[callControlId]` route instead of branching on `telnyxWasActiveRef` — mirrors Twilio's own `isPowerDial` short-circuit in `startCallReal()`'s `disconnect` handler exactly.

### What's genuinely unverified

`calls.dial()`'s `connection_id` — the SDK docs call it "the ID of the Call Control App (formerly
ID of the connection)." This is assumed to be the same connection backing `TELNYX_CREDENTIAL_ID`
(exposed as that credential's own `resource_id` field via `client.telephonyCredentials.retrieve()`),
added as its own explicit env var (`TELNYX_CONNECTION_ID`, §3) rather than resolved dynamically. If
it turns out to need a *separate* Call Control Connection, that's a Portal-side follow-up, not a
code change.

### Real bugs found during the first live test (fixed)

Three, all in the same round of testing:

- **The disconnect button did nothing for a live Telnyx call.** The browser SDK's local
  `call.hangup()` sends a client-side signal, but once a leg is under full Call Control ownership
  (exactly what `conferences.create()` above does to the agent leg), that local signal isn't
  guaranteed to still have standalone authority over it. Fixed with a belt-and-suspenders
  server-side fallback — `hangupTelnyxCall()` (`app/o/leads/actions.ts`) ends the call via the
  Call Control REST API, fired alongside the local `hangup()` on every Telnyx call (not just
  PowerDial ones) from `endCallTelnyx()`/`teardownDevice()` (`useDialerCall.ts`).
- **A real id-correlation bug**, independent of the above: the auto-outcome check
  (`checkAutoOutcome`) was reading `call.id` off the browser's `Call` object — the SDK's own local
  session id — instead of `call.telnyxIDs.telnyxCallControlId`, the id the server actually records
  outcomes under. These are two different id namespaces in the SDK's own type design; they never
  matched, so even a correctly-recorded server-side auto-outcome could never be found client-side.
- **The big one: `client.webhooks.unwrap()` never verifies a real Telnyx webhook, at all.** That
  method (generated from Telnyx's OpenAPI spec, `resources/webhooks.js` in the `telnyx` npm
  package) delegates to the generic `standardwebhooks` library — the Svix "Standard Webhooks" spec
  (`webhook-id`/`webhook-signature`/`webhook-timestamp` headers, a different signing scheme
  entirely). Telnyx's actual deliveries are signed with their own native scheme
  (`Telnyx-Signature-Ed25519`/`Telnyx-Timestamp` headers, Ed25519 over `timestamp|body`) —
  confirmed live: every real webhook logged `could not verify/parse No matching signature found`.
  This meant `app/api/telnyx/webhook`'s entire event dispatch silently never ran — not just
  PowerDial's call events, but `message.received` for inbound SMS too, since Phase 1.5. The
  package does ship a correct native Ed25519 verifier (`lib/webhooks.js`'s `unwrapWebhook`/
  `TelnyxWebhook`) but never re-exports it from any public entry point, so it isn't safely
  importable. Fixed with a small, self-contained port of that same verification logic —
  `lib/telnyx/verifyWebhook.ts`'s `verifyTelnyxSignature()`, using Node's own `crypto.subtle`, no
  new dependency. `app/api/telnyx/webhook/route.ts` now verifies with this instead of
  `client.webhooks.unwrap()` before parsing/dispatching anything.

### Verification checklist

1. Set `TELNYX_CONNECTION_ID` (§3) — find it on the Portal page for the Connection
   `TELNYX_CREDENTIAL_ID`'s On-demand Credential belongs to. Redeploy.
2. On the Calls page → queue tab, with both Twilio and Telnyx configured, confirm the "Call via"
   picker appears next to the Power dialing toggle and defaults sensibly.
3. Turn Power dialing on, pick Telnyx, dial a lead you can personally answer. Confirm: the call
   connects, audio flows both directions once you pick up, hang up → wrap-up form → disposition
   saves with `operator: "telnyx"`.
4. Dial a number that goes to voicemail. Confirm the queue auto-disposes "No answer" and advances
   on its own — no manual wrap-up shown — same as the existing Twilio behavior.
5. Dial a number that never picks up (ring timeout) and one that's busy/invalid. Confirm both
   auto-advance the same way, via the `call.hangup` terminal-cause path rather than AMD.
6. Watch server logs / Telnyx Portal call logs during step 3 to confirm the conference actually
   gets created and the PSTN leg joins it — if `calls.dial()` errors with an invalid
   `connection_id`, that's the "genuinely unverified" piece above; check the Portal for the
   Connection's own id rather than reusing `TELNYX_CREDENTIAL_ID`.

## 8 · Parallel dial (Telnyx-only first slice)

N simultaneous PSTN legs on the same PowerDial conference — first AMD-confirmed human is bridged,
siblings hang up and stay `pending` in the queue. Twilio is unchanged (still single-line).

- Queue toggle **Parallel** (only when Call via is Telnyx and Power dialing is on) + line count 2–5.
- `mintTelnyxPowerDialTag()` stamps `{pd:1, uid, par}` on the browser leg's `clientState`.
- `call.initiated` loads the next N callable queue leads (`listCallableQueueLeads`), REST-dials
  each with AMD, records them on `dial_parallel_sessions`.
- First `result === "human"` wins via `UPDATE ... WHERE winner_leg_id IS NULL`; `bringLeadToFront`
  so wrap-up logs the person who actually answered. The queue UI polls
  `/api/telnyx/parallel-winner/[callControlId]`.
- Parent auto-outcome only when every parallel leg dies with no winner.

Run `scripts/neon/0029_dial_parallel_sessions.sql` in Neon before using this in prod (PGlite
selftest picks it up via `drizzle/0051_dial_parallel_sessions.sql`).

Not in this slice: Twilio parallel, per-loser auto-disposition (losers stay queued), live Telnyx
transcription.

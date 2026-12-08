# Outreach engine — sequences without Lemlist

Goal (set 2026-10-26): GTM Engine runs multichannel sequences itself, so Lemlist (or any outreach
tool) becomes optional. The engine owns the sequences, the schedule, the sending, reply detection,
tracking and unsubscribes. LinkedIn is the exception: it can't be automated from here, so a LinkedIn
step becomes a task for a rep. A LinkedIn tool (Lemlist, Traxio…) can still be plugged in for it.

Everything below lives in this app's Postgres. Lemlist integration (docs/lemlist-parity.md) keeps
working alongside; nothing here calls Lemlist.

## How it works

1. **Sequences** are ordered steps: email, SMS, WhatsApp, call, manual task, LinkedIn (task). Each
   step waits N days after the previous one. Email steps can have an A/B variant and can be sent
   as a reply in the same thread as the previous email.
2. **Mailboxes**: each rep connects their own Gmail or Microsoft 365 account by OAuth. The app
   stores an encrypted refresh token and sends through the provider's API, so mail leaves the
   rep's real mailbox (no SMTP passwords, no shared sending domain).
3. **Enrolment** puts leads into a sequence and assigns each one a mailbox (round-robin across
   the sequence's mailboxes). Each enrolment carries its next step and when it's due.
4. **The scheduler** (`/api/cron/outreach-tick`) picks due enrolments, checks stop conditions
   (replied, unsubscribed, Do Not Contact, bounced, sequence paused), respects the sequence's
   sending window and days in its timezone, each mailbox's daily cap and the gap between sends,
   then performs the step and schedules the next one.
5. **Replies**: the same tick polls each connected mailbox for new messages. A message in a thread
   the engine started (or answering one of its Message-IDs) stops that lead's sequence, lands on
   the lead's timeline, moves an Open lead to Working and creates a follow-up task. Bounce
   notifications mark the enrolment bounced. SMS replies arrive through the existing
   Twilio/Telnyx inbound webhooks and stop the sequence the same way.
6. **Tracking**: opens (pixel), clicks (signed redirect) and a one-click unsubscribe link plus
   `List-Unsubscribe` headers, served by this app. An unsubscribe flags the lead Do Not Contact
   and adds the address to a local suppression list (which also stops future enrolments).
7. **Every send, reply, open, click, bounce and unsubscribe** is written to `interactions`, so the
   lead timeline, dashboards and workflow rules see engine activity like any other.

## Reply triage, company pause and guards (2026-10-28)

Borrowed from OXYGEN's playbooks (docs/oxygen-gap.md). Migration
`scripts/neon/0035_outreach_triage_guards.sql` (drizzle `0058`) must run in Neon first.

- **Reply triage** (`lib/outreach/triage.ts`): every human reply is labelled by one Claude call
  (`claude-opus-5-5`, low effort, JSON schema) *after* the sequence has stopped, so a failure
  never keeps one going. Labels: interested, meeting_request, question, not_now, not_interested,
  unsubscribe, referral, other. The reply's interaction kind becomes `interested`,
  `meeting_request`, `not_now`, `not_interested` or `unsubscribed` (Replies shows meeting requests
  as Meetings). Interested / meeting / question → task due now ("reply today"); not now → task due
  on the revisit date read from the reply (vague → 90 days); not interested → no task;
  unsubscribe → suppressed + Do Not Contact. Without `ANTHROPIC_API_KEY` replies stay
  unlabelled, except plain opt-out wording ("remove me", "unsubscribe"…), which still suppresses.
- **Company pause**: a human reply pauses every other *active* enrolment whose email shares the
  replier's work domain, in every sequence (`stop_reason` "company replied (domain)"). Freemail
  domains never pause anyone. Resume a lead from its sequence page.
- **Send ceiling** (`max_sends`) and **new leads per day** (`max_new_per_day`) per sequence. At the
  ceiling the sequence pauses itself with a reason shown on its page.
- **Bounce auto-pause**: above 5% hard bounces (once 20 have been sent) the sequence pauses; a
  mailbox above 5% over 30 days stops sending (`mailboxes.paused_reason`, "Resume sending" on the
  Mailboxes page) but is still polled, so stop-on-reply keeps working.
- **New-mailbox ramp** (opt-in per mailbox, Limits → "New cold inbox"; off for reps' established
  mailboxes): 5/day for the first 3 days after its first send, 10 for days 3–5, 20 for days 6–8,
  then its own cap.
- Replies are triaged on the reply's own words only: the quoted thread (which carries our
  "Unsubscribe" footer) is cut at the first `>` line or "On … wrote:" / "Original Message" / "From:".

## Data model (new tables)

| Table | Holds |
|---|---|
| `mailboxes` | One connected Gmail/Microsoft account per row: owner, address, encrypted refresh token, daily cap, min gap between sends, sync cursor, status/last error |
| `sequences` | Name, status (draft/active/paused/archived), timezone, sending window and days, stop-on-reply, tracking switches, owner |
| `sequence_steps` | Position, type, delay in days, subject/body (+ variant B), reply-in-thread, task title |
| `sequence_mailboxes` | Which mailboxes a sequence sends from |
| `enrollments` | Lead in a sequence: assigned mailbox, A/B variant, status, next step, next run time, thread id, stop reason. One active enrolment per lead per sequence |
| `outreach_messages` | Every message the engine sent: step, channel, provider ids, thread/Message-ID, tracking token, opens/clicks/reply/bounce timestamps |
| `suppressions` | Emails and domains that must never be contacted (unsubscribes, bounces, manual) |

## Where it lives

| Piece | Path |
|---|---|
| Screens | `/o/outreach` (sequences), `/o/outreach/[id]` (steps, settings, mailboxes, leads), `/o/outreach/mailboxes` (mailboxes + never-contact list); "Add to GTM sequence" on the Leads list and lead page |
| Engine | `lib/outreach/engine.ts` (enrol, tick, replies/bounces, tracking, unsubscribe), `providers.ts` (Gmail/Graph), `mime.ts`, `schedule.ts`, `template.ts`, `crypto.ts`, `oauth.ts`, `sms.ts` |
| Scheduler | `GET /api/cron/outreach-tick` (Bearer `CRON_SECRET`); "Run now" on `/o/outreach` does the same |
| Mailbox connect | `/api/mailboxes/{google,microsoft}` → `/callback` |
| Tracking | `/api/t/o/<token>.gif` (open), `/api/t/c/<token>?u=&s=` (signed click), `/api/t/u/<token>` (one-click POST), `/u/<token>` (public confirm page) |
| MCP | `list_engine_sequences`, `get_engine_sequence`, `get_lead_engine_sequences`, `enroll_in_engine_sequence`, `stop_engine_enrollment` |
| Hooks | Twilio/Telnyx inbound SMS stops stop-on-reply enrolments; lemlist enrol (`lib/lemlist/enroll.ts`) refuses leads live in an engine sequence |
| Check | `npm run outreach:smoke` (PGlite, fake providers) |

Variables in subjects/bodies: `{{firstName}}`, `{{lastName}}`, `{{company}}`, `{{title}}`, any
custom-field key, with fallbacks `{{company|your team}}`. Optional env: `OUTREACH_BASE_URL` (the
public host for tracking links when the cron calls a different host), `TWILIO_WHATSAPP_NUMBER`.

## Roles

Reads any signed-in user; building, editing, **starting sequences and enrolling leads** Member
(decided 2026-10-26: Members run their own outreach — stricter than the Lemlist screens, where
starting/sending is Manager); connecting your own mailbox any Member; "Run now" Manager; deletes,
other people's mailboxes and suppression removals Admin.

## Setup the engine needs (admin, once)

- **Google**: enable the Gmail API, add scopes `gmail.send` + `gmail.readonly` (+ `openid email`)
  to the existing OAuth client, redirect URI `https://<host>/api/mailboxes/google/callback`.
  Workspace "Internal" app type avoids Google's verification for these restricted scopes.
- **Microsoft**: an Entra app registration with delegated `Mail.Send`, `Mail.Read`,
  `offline_access`, `User.Read`; redirect `https://<host>/api/mailboxes/microsoft/callback`; env
  `MS_CLIENT_ID`, `MS_CLIENT_SECRET`, optional `MS_TENANT_ID` (default `common`).
- `MAILBOX_TOKEN_KEY`: 32 random bytes (base64) used to encrypt refresh tokens at rest.
- `OUTREACH_TRACKING_SECRET`: signs tracking/unsubscribe links (falls back to `CRON_SECRET`).
- **A scheduler that runs every few minutes** (see limitations).

## Limitations

**No local equivalent**
- LinkedIn isn't automated: a LinkedIn step creates a task for the rep (a LinkedIn tool can be
  plugged in later behind the same step type).
- No warmup network (lemwarm is a shared pool of real mailboxes, not software). Use an external
  warmup service or ramp new mailboxes slowly — the per-mailbox daily cap is the local lever.
- No people database, signal/intent data or AI buying-committee sourcing — those are lemlist's
  data products. Enrichment stays with Prospeo.
- Open tracking is indicative only: Apple Mail Privacy Protection, Gmail's image proxy and link
  scanners fake or hide opens and clicks.

**Setup only an admin can do** — see "Setup the engine needs" above, plus:
- A scheduler every 1–5 minutes. Vercel Hobby runs crons once a day; use Vercel Pro or an
  external cron (cron-job.org, a GitHub Action) calling `/api/cron/outreach-tick` with
  `Authorization: Bearer $CRON_SECRET`.
- WhatsApp: an approved Twilio WhatsApp sender, and pre-approved templates for messages outside
  the 24-hour window after the person's last reply.
- A database migration (`scripts/neon/0034_outreach_engine.sql`) run in Neon before deploying.

**Behaviour**
- Stop-on-reply lags by up to one scheduler interval.
- Mailbox caps default to 50/day with a gap between sends; Gmail's own limit is much higher, but
  deliverability suffers well before it.
- Personal (non-Workspace) Gmail accounts would need Google's app verification.

## Safety rules the engine enforces
- A step is sent at most once per enrolment: due enrolments are claimed with a lease (`FOR UPDATE
  SKIP LOCKED`), and `outreach_messages(enrollment_id, step_id)` is unique — the row is written as
  `sending` before the provider is called.
- Suppressions, Do Not Contact and the phone blocklist are checked at send time, not just at
  enrolment.
- A lead in an active lemlist campaign isn't enrolled here without an explicit override, and vice
  versa, so one person never gets two sequences.
- A mailbox whose token stops working pauses its enrolments; nothing is marked failed.

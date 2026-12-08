# Gojiberry AI → Engine sync

Gojiberry is a signal-based AI SDR: it detects buying intent, builds a lead ("Contact" in their
API) list, and runs automated email/LinkedIn outreach. This integration is **inbound only** —
Gojiberry owns detection and sending; this engine just needs the activity to land in the Leads tab
the moment it happens.

## What's confirmed vs. what isn't

Gojiberry's real OpenAPI spec (`Gojiberry AI - External API`, v1.0, shared 2026-08-16) confirms:

- **Base API**: `https://ext.gojiberry.ai` (their side — not used by this integration today, which
  is webhook-receive only, but relevant if outbound API calls are ever added).
- **Webhook payload = their `Contact` object.** Field names below (`firstName`, `email`, `company`,
  `jobTitle`, `profileUrl`, …) are taken directly from that schema, not guessed.
- **Auth**: Gojiberry doesn't sign webhooks. Each request carries a `x-gojiberry-user-id` header
  (their user id, for your own verification) — no HMAC secret. So the URL itself is the real
  security boundary here, same convention as the lemlist webhook: a shared secret embedded in the
  URL you register (`?token=`). Gojiberry's dashboard issues a **separate secret per webhook
  integration** rather than one reusable value, so `lead_created` and `lead_reply` are guarded by
  two different env vars (`GOJIBERRY_WEBHOOK_SECRET` / `GOJIBERRY_WEBHOOK_SECRET_REPLY`), not one
  shared secret — see `app/api/webhooks/gojiberry/route.ts`'s `secretForEvent()`.
- **Email is not guaranteed.** Gojiberry has a separate `POST /v1/contact/{id}/enrich/email`
  endpoint — plenty of real Contacts have no email yet. Their permanent numeric `id` is always
  present (`required` in the schema) and is the real natural key.

**Still unconfirmed**: the doc's webhook section is prose only ("Gojiberry will send POST requests
… whenever a new contact is created / updated / other relevant events occur") — no payload
*example* for the reply trigger specifically, and no explicit "reply" event in the list. Two
things follow from that:
- The two webhook URLs below assume your Gojiberry dashboard genuinely offers separate "lead
  creation" / "lead reply" triggers (as described when this was built) — if it only offers one
  generic webhook integration instead, point both triggers at the `lead_created` URL and the
  ingest logic still works (a reply just gets logged as a second, later `lead_created`-shaped
  event rather than a `reply` interaction — less precise, but not broken).
- A reply might arrive as a bare `Contact` (nothing reply-specific to read) or Unibox-wrapped
  (their LinkedIn inbox object, which has a real `lastMessage` field and embeds a full `Contact`
  under `contact`). `lib/gojiberry/ingest.ts` checks both shapes.

**If leads aren't showing up right, or reply text is missing:** check the server logs. Any event
that can't be matched to a person (no Contact id, no email) logs its full raw JSON —
`gojiberry: lead_created webhook could not be matched to a person — raw payload: {...}` — paste
that back to refine `lib/gojiberry/ingest.ts`'s extractors.

## What's built

- **`interactions.gojiberryEventId`** (unique) / **`leads.gojiberryLeadId`** — migration
  `drizzle/0026_gojiberry_fields.sql`. `gojiberryLeadId` stores Gojiberry's permanent Contact `id`
  (the real match key). `gojiberryEventId` is **always** a content hash of the webhook payload —
  deliberately never the Contact `id` itself, since the same person fires this webhook again on
  every later event; reusing their id as the idempotency key would silently drop every event after
  the first for that person.
- **`lib/gojiberry/ingest.ts`**:
  - Matches an existing Lead by Gojiberry Contact **id first**, email as fallback (the reverse of
    lemlist's email-first convention — deliberate, since id is always present and email isn't).
  - `ingestGojiberryLeadCreated()` — match-or-create, fill in company/title/LinkedIn/location/
    industry only where currently missing (never clobbers a rep's edit), log a timeline entry.
    Lead source is set to **`GojiberryAI`**. Does not promote status or touch the dial queue.
  - `ingestGojiberryLeadReply()` — match-or-create, log an inbound interaction (`kind: "reply"`,
    or `"interested"` if Gojiberry's `interested: true` sentiment flag is set), promote to
    **Working**, create a same-day follow-up task.
- **`app/api/webhooks/gojiberry/route.ts`** — token-guarded `POST` receiver. `?event=lead_created`
  / `?event=lead_reply` on the URL picks the handler (falls back to sniffing a `type`/`event`
  field in the body if omitted). Fails closed with no secret configured; acks `200` in demo mode
  (no DB); swallows and logs per-request errors instead of a `500`.

## Activate it

1. In Gojiberry (**Settings → Integrations → Webhook**), create the two webhook integrations —
   Gojiberry issues its own secret per webhook, so note down both values as you go.
2. Set env (`.env.example`): `GOJIBERRY_WEBHOOK_SECRET` (the lead-creation webhook's secret) and
   `GOJIBERRY_WEBHOOK_SECRET_REPLY` (the lead-reply webhook's secret — a different value, not the
   same one reused), plus the usual `DATABASE_URL` (persistence must be on — the receiver drops
   events in demo mode).
3. Run migrations: `npm run db:migrate` (applies `0026`).
4. Point each webhook integration's URL at:
   - Lead creation → `https://your-app.example.com/api/webhooks/gojiberry?event=lead_created&token=<GOJIBERRY_WEBHOOK_SECRET value>`
   - Lead reply → `https://your-app.example.com/api/webhooks/gojiberry?event=lead_reply&token=<GOJIBERRY_WEBHOOK_SECRET_REPLY value>`
5. Fire one test event of each kind from Gojiberry's UI, then check the Leads tab for the new/
   matched lead with a timeline entry, and server logs for the `could not be matched to a person`
   line if something didn't land.

## Verify

`npm run gojiberry:ingest-smoke` (PGlite, no network) — 19 checks: a new Contact with full fields,
a Contact with no email yet (id-first matching), rejection of unidentifiable payloads (both no
identity and no firstName), a Unibox-shaped reply that promotes to Working and creates a task,
idempotent replay of the identical payload, and an `interested: true` reply logging as `interested`
rather than plain `reply`.

# Gmail Sync — setup requirements & build outline

_Status: requirements · owner: Prashanth · last updated: 2026-07-19_

Goal (from `crm-plan.md` §6): each synced email becomes a **permanent** email **Interaction**
(snapshot, not a live reference), matched to a Contact by address, deduped by Gmail message id.

**Nothing is built yet.** Gmail sync is gated on Google Cloud setup that only an admin can do — the
same way SSO stays dormant until `GOOGLE_CLIENT_ID`/`SECRET` exist. This doc is the checklist to
unblock it, then the build plan.

---

## 1 · What you must set up in Google Cloud (do this first)

1. **Project + API** — in [console.cloud.google.com](https://console.cloud.google.com), pick (or
   create) a project and **enable the Gmail API** (APIs & Services → Library → "Gmail API" → Enable).
2. **OAuth consent screen** — APIs & Services → OAuth consent screen:
   - **User type = Internal** (recommended). GTM Engine is a Google Workspace and SSO is already
     domain-restricted, so Internal limits sign-in to your workspace **and avoids Google's app-
     verification review** that the restricted Gmail scope otherwise triggers for External apps.
   - Add the scope **`https://www.googleapis.com/auth/gmail.readonly`** (read-only — we only ingest).
3. **OAuth client** — APIs & Services → Credentials → Create credentials → **OAuth client ID** →
   **Web application**. You can reuse the existing **SSO client** or make a dedicated "Gmail Sync"
   one. Add **Authorized redirect URIs**:
   - `https://<your-prod-domain>/api/gmail/callback`
   - `http://localhost:3000/api/gmail/callback` (for local dev)
4. **Environment variables** (Vercel → Settings → Environment Variables):
   - `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` — already referenced by SSO; reuse, or add
     `GMAIL_CLIENT_ID`/`GMAIL_CLIENT_SECRET` if you made a separate client.
   - `GMAIL_TOKEN_KEY` — a 32-byte random secret to encrypt stored refresh tokens at rest.
5. **Decision to confirm:** **read-only sync** (recommended, `gmail.readonly`). Sending from the app
   later would need `gmail.send` and is out of scope for V1.

Hand me those (or confirm they're set in Vercel) and I'll build §2.

---

## 2 · Build outline (after the creds exist)

Mirrors the existing hand-rolled Google OAuth (`lib/auth/google.ts`) rather than adding a library.

- **OAuth (offline)** — `lib/gmail/oauth.ts`: auth URL with **`access_type=offline`** + **`prompt=consent`**
  (to receive a **refresh token** — the SSO flow uses `online` and gets none) and the
  `gmail.readonly` scope; token exchange + refresh helpers.
- **Token storage** — add to `users`: `gmail_refresh_token` (encrypted with `GMAIL_TOKEN_KEY`),
  `gmail_connected` (bool), `gmail_last_sync_at` (timestamp). New Drizzle migration **`0005`** + a
  matching `scripts/neon/` SQL bundle (the sandbox can't reach Neon — same path as `0004`).
- **Routes** — `/api/gmail/connect` (redirect to consent), `/api/gmail/callback` (exchange + store
  token, per signed-in user), `/api/gmail/sync` (Sync now; later a cron/poll).
- **Sync engine** — `lib/gmail/sync.ts`: `messages.list` (since `gmail_last_sync_at`) → `messages.get`,
  extract from/to/subject/body/date, **match address ↔ `Contact.email`**, and snapshot into the
  existing **`interactions`** table:
  - `channel="email"`, `source="gmail"`, `direction` from who sent it, `subject`/`body`/`occurredAt`
    from the message, **`messageId` = Gmail Message-ID** (the idempotency/dedup key — `messageId` is
    already unique-friendly and the ingest is upsert-style), thread id + raw payload in **`meta`**.
  - Unmatched senders are skipped (optionally offered as "create a contact" later).
  - **No activity-schema change needed** — `interactions` already carries these columns; only the
    `users` token columns (above) are new.
- **UI** — wire the existing **Settings → Gmail → Connect** stub (`app/o/settings/page.tsx`) to
  `/api/gmail/connect`; show **Connected/Not connected** + last-sync time; add a **Sync now** button.
  Guard with `hasDb()` + a `gmailConfigured()` check (like `googleConfigured()`), so demo mode shows
  the "connect a database / add creds" explainer instead of erroring.

---

## 3 · Notes

- **Per-user mailboxes:** each user connects their own Gmail; sync runs per connected user and writes
  Interactions onto the shared records. `users.gmailConnected` already exists in the schema as the flag.
- **Portability** (`docs/portability.md`): keep it hand-rolled + standard env vars; no `@vercel/*`.
- **Deal-side vs Outreach:** Lemlist remains the system of record for sequence replies (M5). Gmail
  covers 1:1 deal-side threads. Both land as Interactions; we can unify the two streams later.

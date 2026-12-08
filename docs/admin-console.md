# Admin console — foundation & roadmap

The admin console is the "who can do what / how is the system configured / what's happening"
surface for Nyra (single-tenant, multi-user). It lives at `/admin` with its own navigation and shares the CRM sign-in. Open it from **Workspace Tools → Admin Console**. This doc has two parts:

1. **The auth foundation** — built now; everything role-gated stands on it.
2. **The console feature roadmap** — what to build next, in priority order.

---

## Part 1 · Auth foundation (built)

Built on **Next 16's native auth primitives** — Jose (JWT in an httpOnly cookie), bcryptjs, a Data
Access Layer, and `proxy.ts` — **not NextAuth/Auth.js**. Reason: this fork renamed the `middleware`
convention to **`proxy`**, so betting the auth floor on NextAuth's compatibility was a risk; the
DIY-stateless approach is what the framework's own guide recommends, is fully portable (no
`@vercel/*`, Node runtime), and is testable in-process. Providers (incl. real Auth.js later) drop
onto the same session/RBAC seam if we ever want them.

### The demo-mode seam (important)

With `DATABASE_URL` unset, Nyra serves demo data using a synthetic Demo Admin. A database-backed workspace requires `SESSION_SECRET`. If the secret is missing, protected pages return a setup error and session-based API routes refuse access. The proxy checks the current user’s active status before serving protected pages.

### Login methods (both wired)

- **Email + password** — bcrypt-hashed `passwordHash` on `users`; login via a server action.
- **Google Workspace SSO** — hand-rolled OAuth 2.0/OIDC; the button appears only when
  `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` are set. Restrict to your org with
  `GOOGLE_ALLOWED_DOMAIN`. **Users are not auto-provisioned** — a Google login only works if an
  admin has already invited that email (single-tenant: access by invitation).

### Files

| File | Role |
|---|---|
| `lib/auth/constants.ts` | dependency-free constants/types (so `proxy` doesn't bundle Postgres) |
| `lib/auth/config.ts` | `authEnabled()` + demo-mode seam |
| `lib/auth/jwt.ts` | Jose encrypt/decrypt of the session token |
| `lib/auth/password.ts` | bcryptjs hash/verify |
| `lib/auth/users.ts` | DB lookups, `createUser`, `verifyCredentials`, `upsertGoogleUser` |
| `lib/auth/session.ts` | cookie wrappers over the JWT |
| `lib/auth/dal.ts` | `getCurrentUser` / `requireUser` / `requireRole` / `requireAdmin` (+ demo fallback) |
| `lib/auth/rbac.ts` | pure role predicates — `atLeast` / `canWrite` / `isAdmin` |
| `lib/auth/google.ts` | Google OAuth URL + code exchange (domain-restricted) |
| `proxy.ts` | route gate (`/o`, `/d`, `/e`, `/admin`, `/login`) |
| `app/login/*` | login page + password/logout server actions |
| `app/api/auth/*` | `google`, `google/callback`, `logout`, `me` route handlers |
| `components/auth/*` | `LoginForm`, `AccountMenu` (shell) |

Schema (migration `0003`): `users` gained `passwordHash`, `googleSub` (unique), `image`,
`lastLoginAt`.

### RBAC

Roles: **Admin > Member > Read-only** (`lib/auth/rbac.ts` is the single source of truth). Gate a
server component / action / route with `requireRole("Admin")` etc. The DAL re-reads role + `active`
from the DB each request, so a role change or deactivation takes effect immediately (no waiting for
the 7-day token to expire).

### Turn it on

1. `SESSION_SECRET=$(openssl rand -base64 32)` and `DATABASE_URL=…` (Vercel env vars / `.env.local`).
2. `npm run db:migrate` (applies `0003`).
3. Bootstrap the first admin: `npm run auth:create-admin -- you@example.com 'a-password' 'Your Name'`.
4. (Optional) Google SSO: set `GOOGLE_CLIENT_ID`/`SECRET`, add
   `https://<host>/api/auth/google/callback` as an authorized redirect URI in Google Cloud, and set
   `GOOGLE_ALLOWED_DOMAIN=example.com`.

### Verify

- `npm run auth:selftest` — PGlite + in-process: password hash/verify, credentials + active checks,
  JWT roundtrip (tamper/wrong-secret rejected), RBAC predicates, Google linking. No network.
- Runtime-checked: demo mode serves open; with auth on, `/o`→`/login` when signed out, `/login`
  renders, `/api/auth/google` redirects to Google, `/` stays public.

---

## Part 2 · Console feature roadmap

The auth floor (above) unblocks everything role-gated. Recommended build order:

### Tier 1 — Foundational
| Feature | Ties to | Status |
|---|---|---|
| **User management** — invite, deactivate, edit role | `users` + auth | auth ✅, UI next |
| **RBAC / record visibility** — my vs. all leads | `ownerId`, `rbac.ts` | predicates ✅, enforcement next |
| **Config management** — CRUD lead statuses / sources / opportunity stages | config tables (exist) | just a UI |
| **Conversion rules** — toggle the gate (booked demo, enrichment, ICP, verified email) | `CONVERSION_RULES` in `convert.ts` | UI over existing chokepoint |
| **Integrations** — real lemlist / Prospeo / dialer / Gmail status + mapping | `/o/settings` stub, `LEMLIST_*` | promote stub → real |

### Tier 2 — Operational
| Feature | Why | Ties to |
|---|---|---|
| **Audit log** | multi-user accountability | new `audit_log` table |
| **Webhook / sync health + unmatched interactions** | operate the lemlist sync | `interactions` (built) |
| **Suppression / unsubscribe** | outreach compliance | `interactions` `unsubscribed`/`bounced` + new table |
| **GDPR export / delete** | UK/EU legal | cross-table |
| **Data hygiene** — dedup/merge, bulk edit | CSV import exists; merge is the gap | `import-leads.ts` |
| **Lead routing / assignment** | territory-based ownership | `territory` on leads |

### Tier 3 — Polish
Alerting (positive reply / webhook failure), org/system settings (timezone, business hours,
branding), usage/quota (Prospeo credits, lemlist API).

**Next unblocked step:** the **config-management console** (statuses/sources/stages +
conversion-rule toggles) — it needs no new infra and makes the product's core conversion seam
configurable instead of code-only. Gate it with `requireAdmin()`.

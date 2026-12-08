# OXYGEN gtm-skills vs GTM Engine — what they have that we don't

Source: github.com/OXYGEN-CRO/gtm-skills (25 skills, ~1.1 MB of playbooks), read 2026-10-28.
The repo is a set of instruction files for OXYGEN's hosted product (CLI `oxygen …`); the
machinery behind it lives in OXYGEN, not in the repo. What's worth copying is the *operating
rules* those files encode.

## The "61 demo calls" claim

The LinkedIn post says **61 demo calls in one month** (not per day), alongside 1M content
impressions and 700 signups, which the author values more. That is ~3 meetings per working day.

Cold-only math, from their own numbers (consultant `references/assessment.md`, quoting
Smartlead's 2026 panel: best case ~1.2% of contacted booked): 61 ÷ 0.012 ≈ 5,000 contacts a
month ≈ 240 a weekday ≈ 16 inboxes at 15/day. Reachable, but the post credits content first, and
the plays point the same way: the warm lane is engagers of the founder's own posts, profile
viewers and new followers, reached by LinkedIn DM the same day (`oxygen-signals`,
`inbound-led-outbound`, `daily-warm-lead-queue`), with cold email as the evergreen second lane.
So the biggest remaining gap for us is **content → warm signals → same-day DM**, not more
inboxes. Their volume rule for the cold lane: reach the whole TAM once per 60 days, daily sends =
TAM contacts × emails per contact ÷ 42 weekdays.

## Their meeting machine, in order of leverage (their own bottleneck tree)

1. **Work the demand you already have** — "same-day reply with a booking link books 15–30% of
   positive replies; waiting a day roughly halves that." AI reply triage labels every reply
   (interested / not now / not interested / …) and drafts an answer; a human approves.
2. **Validity before performance** — bounce auto-pause per sequence and per inbox, new-inbox ramp
   (5 → 10 → 20/day over 9 sending days), 15/inbox/day caps, opt-out *phrases* suppress.
3. **Company-level coordination** — a reply pauses the replier's colleagues; a booked meeting
   pauses the company everywhere.
4. **"Not now" slow lane** — revisit date parsed from the reply (vague → 90 days), comes back.
5. **Signals rank who goes first** (website visit > profile view > reaction > follower; first touch
   within 24h of intent), never the only lane.
6. **Copy rules** — first email ≤ 75 words (aim < 50), CTA asks for a reply that gets something
   free, never a meeting link in email 1; follow-ups ≤ 40 words in-thread; never name the signal.
7. **Pilots with a kill line** — e.g. 40 sends and 0 positive → change the angle; reply < 0.37% →
   fix deliverability/list, not copy; scale at ≥ 0.7% reply and ≥ 1 positive per 500.

## Gap table

| Capability | OXYGEN | GTM Engine (before this change) | Action |
|---|---|---|---|
| AI reply triage on every reply | yes, labels + suggested reply | engine replies stored as `reply` → shown "neutral"; no `meeting` mapping at all | **built** |
| Interested reply → act same day | yes | generic follow-up task | **built** (task due now, "interested" in title) |
| Opt-out phrase → suppress | yes (`email_optout_phrase`) | only link unsubscribe | **built** |
| Not-now lane with revisit date | yes | none | **built** (task due on revisit date) |
| Company pause on reply | yes | none | **built** + resume |
| New-mailbox ramp | 5/10/20 over 9 days | flat daily cap from day 1 | **built** (opt-in per mailbox) |
| Bounce auto-pause (sequence + inbox) | yes, authoritative | none | **built** |
| Hard send ceiling per sequence | `--max-live-sends` required | none | **built** (`max_sends`, optional) |
| New first-touches/day pacing | `--max-new-enrollments-per-day` | none | **built** (`max_new_per_day`) |
| A/B auto-winner | after 1,000 sends/variant + 5 replies | random A/B, no judgement | skip — our volumes never reach the floor |
| Warm-leads-today ranked queue | `signals leads-today` | signals scattered (site signals, lemlist, Traxio) | **built** — Engine mode, `/e` (`lib/engine/warm-leads.ts`) |
| Speed-to-lead (inbound → enrich → ICP fit) | play | partial (Prospeo enrich, no fit score) | next |
| Company/persona fit rubric (AI, 0–100 each) | AI column | none | next |
| Icebreaker / idea AI columns | AI columns | template vars only | next |
| Meeting booked (Cal.com/Calendly) → log + pause company | webhook | none | next — `pauseCompany()` is ready for it |
| Inbox sizing from TAM | playbook | none | doc only (formula above) |
| Lookalike domains, managed inboxes, warm-up pool | product | none | skip — buy (Instantly/Smartlead/lemwarm) |
| LinkedIn automation | Unipile | task for rep / Traxio / lemlist | skip — can't here |
| Data waterfalls (20+ providers) | product | Prospeo, Lusha, PDL | skip — enough |
| Founder content calendar + LinkedIn publishing | product | none | **built** — Engine → Content, `/e/content` (`lib/engine/content.ts`) |
| Tables, UGC, Clay migration | product | n/a | skip |

## What was built (2026-10-28)

See docs/outreach-engine.md → "Reply triage, company pause and guards". Migration
`scripts/neon/0035_outreach_triage_guards.sql` must run in Neon before deploying.

## Content calendar (2026-10-28)

`/e/content`: a month grid of LinkedIn posts (draft · scheduled · posted · failed) plus a drafts
tray. Every post has **Open in LinkedIn** (LinkedIn's share box, prefilled), which needs no setup,
and **Mark posted**. Automatic posting needs:

1. A LinkedIn app (linkedin.com/developers) with the products *Sign In with LinkedIn using OpenID
   Connect* and *Share on LinkedIn*; redirect URL `https://<host>/api/linkedin/callback`.
2. `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` and `MAILBOX_TOKEN_KEY` (encrypts the token) in Vercel.
3. Each author clicks **Connect LinkedIn**. Tokens last 60 days with no refresh, so reconnect then.
4. Scheduled posts go out from `/api/cron/outreach-tick`, so they need that 1–5 minute cron too.

Migration `scripts/neon/0036_content_calendar.sql` must run in Neon before deploying.
Not built: images and documents in posts, company-page posting, post analytics.

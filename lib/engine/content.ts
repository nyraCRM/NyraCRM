/* Engine → Content calendar (docs/oxygen-gap.md): OXYGEN's meetings start with the founder's own
   LinkedIn posts, so posts are planned here and published to the author's own profile.

   Two ways out:
   - "Open in LinkedIn": the share box prefilled with the text; works with no setup at all.
   - Scheduled / "Post now": LinkedIn's UGC API with the author's own token ("Sign In with
     LinkedIn using OpenID Connect" + "Share on LinkedIn" products, LINKEDIN_CLIENT_ID/SECRET).
     publishDue() runs from the outreach-tick cron, so a post goes out within a tick of its time.

   Publishing is at-most-once: a post is claimed (scheduled → publishing) before the call, so two
   ticks can't post it twice. */
import { and, eq, lte, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { contentPosts, linkedinAccounts } from "@/lib/db/schema";
import { decryptSecret } from "@/lib/outreach/crypto";

const SCOPES = "openid profile w_member_social";
export const linkedinConfigured = () => Boolean(process.env.LINKEDIN_CLIENT_ID && process.env.LINKEDIN_CLIENT_SECRET);
export const linkedinCallback = (origin: string) => `${origin}/api/linkedin/callback`;

export function linkedinConsentUrl(origin: string, state: string): string {
  const q = new URLSearchParams({ response_type: "code", client_id: process.env.LINKEDIN_CLIENT_ID!, redirect_uri: linkedinCallback(origin), state, scope: SCOPES });
  return `https://www.linkedin.com/oauth/v2/authorization?${q}`;
}

/** Exchanges the code; returns the member, their token and when it lapses, or throws a sentence. */
export async function exchangeLinkedinCode(code: string, origin: string): Promise<{ personUrn: string; name: string | null; accessToken: string; expiresAt: Date }> {
  const res = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: process.env.LINKEDIN_CLIENT_ID!, client_secret: process.env.LINKEDIN_CLIENT_SECRET!, redirect_uri: linkedinCallback(origin) }),
  });
  const tok = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; scope?: string; error_description?: string };
  if (!res.ok || !tok.access_token) throw new Error(tok.error_description || "LinkedIn refused the connection.");
  if (tok.scope && !tok.scope.includes("w_member_social")) throw new Error("Posting permission wasn't granted — add the Share on LinkedIn product to the app.");
  const me = await fetch("https://api.linkedin.com/v2/userinfo", { headers: { Authorization: `Bearer ${tok.access_token}` } });
  const info = (await me.json().catch(() => ({}))) as { sub?: string; name?: string };
  if (!me.ok || !info.sub) throw new Error("Couldn't read your LinkedIn profile.");
  return { personUrn: `urn:li:person:${info.sub}`, name: info.name ?? null, accessToken: tok.access_token, expiresAt: new Date(Date.now() + (tok.expires_in ?? 5_184_000) * 1000) };
}

export type Publisher = (accessToken: string, personUrn: string, text: string) => Promise<string>;

/** Publishes to the member's feed (self-serve "Share on LinkedIn": the UGC API, plain text,
    hashtags included); returns the post's URL. */
export const linkedinPublisher: Publisher = async (accessToken, personUrn, text) => {
  const res = await fetch("https://api.linkedin.com/v2/ugcPosts", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json", "X-Restli-Protocol-Version": "2.0.0" },
    body: JSON.stringify({
      author: personUrn,
      lifecycleState: "PUBLISHED",
      specificContent: { "com.linkedin.ugc.ShareContent": { shareCommentary: { text }, shareMediaCategory: "NONE" } },
      visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" },
    }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(res.status === 401 ? "LinkedIn connection expired — reconnect LinkedIn." : err.message || `LinkedIn said ${res.status}.`);
  }
  const urn = res.headers.get("x-restli-id");
  return urn ? `https://www.linkedin.com/feed/update/${urn}/` : "https://www.linkedin.com/in/me/recent-activity/all/";
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = PgDatabase<any, any, any>;

/** Publishes one claimed post with its author's token; records posted or failed. */
async function publishClaimed(db: Db, post: { id: string; authorId: string; body: string }, publish: Publisher, now: Date): Promise<boolean> {
  const [acct] = await db.select().from(linkedinAccounts).where(eq(linkedinAccounts.userId, post.authorId)).limit(1);
  try {
    if (!acct) throw new Error("The author hasn't connected LinkedIn.");
    if (acct.expiresAt <= now) throw new Error("LinkedIn connection expired — reconnect LinkedIn.");
    const postUrl = await publish(decryptSecret(acct.accessTokenEnc), acct.personUrn, post.body);
    await db.update(contentPosts).set({ status: "posted", postedAt: now, postUrl, lastError: null, updatedAt: now }).where(eq(contentPosts.id, post.id));
    return true;
  } catch (e) {
    await db.update(contentPosts).set({ status: "failed", lastError: (e as Error).message.slice(0, 500), updatedAt: now }).where(eq(contentPosts.id, post.id));
    return false;
  }
}

/** Claims the post (any unposted state) and publishes it now. */
export async function publishNow(db: Db, id: string, publish: Publisher = linkedinPublisher, now = new Date()): Promise<boolean> {
  const [p] = await db
    .update(contentPosts)
    .set({ status: "publishing", updatedAt: now })
    .where(and(eq(contentPosts.id, id), sql`${contentPosts.status} in ('draft','scheduled','failed')`))
    .returning({ id: contentPosts.id, authorId: contentPosts.authorId, body: contentPosts.body });
  if (!p) throw new Error("That post is already posted or on its way.");
  return publishClaimed(db, p, publish, now);
}

/** Publishes every scheduled post whose time has come. ponytail: a crash mid-call leaves the
    post in "publishing" (never retried, so never doubled); a person can post it again by hand. */
export async function publishDue(db: Db, publish: Publisher = linkedinPublisher, now = new Date()): Promise<{ posted: number; failed: number }> {
  const due = await db
    .update(contentPosts)
    .set({ status: "publishing", updatedAt: now })
    .where(and(eq(contentPosts.status, "scheduled"), lte(contentPosts.scheduledAt, now)))
    .returning({ id: contentPosts.id, authorId: contentPosts.authorId, body: contentPosts.body });
  let posted = 0;
  for (const p of due) if (await publishClaimed(db, p, publish, now)) posted++;
  return { posted, failed: due.length - posted };
}

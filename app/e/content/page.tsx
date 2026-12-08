import { and, desc, eq, gte, isNull, lt, or } from "drizzle-orm";
import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import ContentCalendar, { type CalPost } from "@/components/crm/engine/ContentCalendar";
import { getCurrentUser } from "@/lib/auth/dal";
import { getDb, hasDb } from "@/lib/db/client";
import { contentPosts, linkedinAccounts, users } from "@/lib/db/schema";
import { linkedinConfigured } from "@/lib/engine/content";

/* Engine → Content (lib/engine/content.ts): plan LinkedIn posts on a month grid and publish them. */
export const dynamic = "force-dynamic";
export const metadata = { title: "Content — Nyra" };

const DAY = 86_400_000;

export default async function ContentPage({ searchParams }: { searchParams: Promise<{ m?: string; error?: string; connected?: string }> }) {
  const sp = await searchParams;
  const [y, mo] = /^\d{4}-\d{2}$/.test(sp.m ?? "") ? sp.m!.split("-").map(Number) : [new Date().getUTCFullYear(), new Date().getUTCMonth() + 1];
  const month = `${y}-${String(mo).padStart(2, "0")}`;
  const u = await getCurrentUser().catch(() => null);

  let posts: CalPost[] = [];
  let li: { name: string | null; expiresAt: string } | null = null;
  if (hasDb()) {
    const db = getDb();
    // A week either side covers the grid's spill-over days in any timezone.
    const from = new Date(Date.UTC(y, mo - 1, 1) - 7 * DAY);
    const to = new Date(Date.UTC(y, mo, 1) + 7 * DAY);
    const rows = await db
      .select({ id: contentPosts.id, body: contentPosts.body, status: contentPosts.status, scheduledAt: contentPosts.scheduledAt, postedAt: contentPosts.postedAt, postUrl: contentPosts.postUrl, lastError: contentPosts.lastError, authorId: contentPosts.authorId, author: users.name })
      .from(contentPosts)
      .leftJoin(users, eq(users.id, contentPosts.authorId))
      .where(or(eq(contentPosts.status, "draft"), and(gte(contentPosts.scheduledAt, from), lt(contentPosts.scheduledAt, to)), and(gte(contentPosts.postedAt, from), lt(contentPosts.postedAt, to)), and(isNull(contentPosts.scheduledAt), eq(contentPosts.status, "failed"))))
      .orderBy(desc(contentPosts.updatedAt))
      .limit(500);
    posts = rows.map((r) => ({ ...r, scheduledAt: r.scheduledAt?.toISOString() ?? null, postedAt: r.postedAt?.toISOString() ?? null, mine: r.authorId === u?.id }));
    if (u) {
      const [a] = await db.select({ name: linkedinAccounts.name, expiresAt: linkedinAccounts.expiresAt }).from(linkedinAccounts).where(eq(linkedinAccounts.userId, u.id)).limit(1);
      li = a ? { name: a.name, expiresAt: a.expiresAt.toISOString() } : null;
    }
  }
  const scheduled = posts.filter((p) => p.status === "scheduled").length;
  const posted = posts.filter((p) => p.status === "posted").length;

  return (
    <>
      <Hero
        eyebrow={<>Engine <Sep /> content</>}
        lead="Say it in public."
        res="Then follow the hands that go up."
        stats={hasDb() ? `${scheduled} scheduled · ${posted} posted · ${posts.filter((p) => p.status === "draft").length} drafts` : undefined}
      />
      {sp.error && <div className="note" style={{ borderColor: "var(--red)" }}><Icon name="alert" /><span>{sp.error}</span></div>}
      {sp.connected && <div className="note"><Icon name="check" /><span>LinkedIn connected. Post now works; scheduled posts go out on the outreach tick.</span></div>}
      {!hasDb() ? (
        <div className="note"><Icon name="sparkles" /><span>Connect a database to plan content.</span></div>
      ) : (
        <ContentCalendar month={month} posts={posts} linkedin={li} linkedinReady={linkedinConfigured()} />
      )}
      <div style={{ height: 24 }} />
    </>
  );
}

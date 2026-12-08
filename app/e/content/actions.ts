"use server";
/* Server actions for Engine → Content (lib/engine/content.ts). Through runEngine for role, audit,
   revalidate and errors as sentences. A post is edited by its author, or an Admin. */
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { atLeast } from "@/lib/auth/rbac";
import type { CurrentUser } from "@/lib/auth/config";
import { contentPosts, linkedinAccounts } from "@/lib/db/schema";
import { runEngine, type Result } from "@/lib/outreach/guard";
import { publishNow } from "@/lib/engine/content";

const PATHS = ["/e/content"];
const MAX = 3000; // LinkedIn's limit on a post's text

async function own(u: CurrentUser, id: string) {
  const [p] = await getDb().select().from(contentPosts).where(eq(contentPosts.id, id)).limit(1);
  if (!p) throw new Error("That post no longer exists.");
  if (p.authorId !== u.id && !atLeast(u.role, "Admin")) throw new Error("Only the author or an Admin can change this post.");
  return p;
}

/** Saves a draft (no time) or schedules it (ISO time). Returns the post id. */
export async function savePost(input: { id?: string; body: string; scheduledAt: string | null }): Promise<Result<string>> {
  return runEngine("Member", null, PATHS, async (u) => {
    const body = input.body.trim();
    if (!body) throw new Error("Write something first.");
    if (body.length > MAX) throw new Error(`LinkedIn allows ${MAX} characters; this is ${body.length}.`);
    const at = input.scheduledAt ? new Date(input.scheduledAt) : null;
    if (at && Number.isNaN(at.getTime())) throw new Error("That time isn't valid.");
    const values = { body, scheduledAt: at, status: at ? "scheduled" : "draft", lastError: null, updatedAt: new Date() };
    if (input.id) {
      const p = await own(u, input.id);
      if (p.status === "posted" || p.status === "publishing") throw new Error("This post is already out — it can't be edited here.");
      await getDb().update(contentPosts).set(values).where(eq(contentPosts.id, p.id));
      return p.id;
    }
    const [p] = await getDb().insert(contentPosts).values({ ...values, authorId: u.id }).returning({ id: contentPosts.id });
    return p.id;
  });
}

export async function deletePost(id: string): Promise<Result> {
  return runEngine("Member", null, PATHS, async (u) => {
    await own(u, id);
    await getDb().delete(contentPosts).where(eq(contentPosts.id, id));
    return null;
  });
}

/** Publishes through the author's LinkedIn connection right away. */
export async function postNow(id: string): Promise<Result<boolean>> {
  return runEngine("Member", { action: "content.posted", summary: "Posted to LinkedIn" }, PATHS, async (u) => {
    await own(u, id);
    const ok = await publishNow(getDb(), id);
    if (!ok) {
      const [p] = await getDb().select({ e: contentPosts.lastError }).from(contentPosts).where(eq(contentPosts.id, id));
      throw new Error(p?.e ?? "LinkedIn didn't take the post.");
    }
    return ok;
  });
}

/** For posts shared by hand through LinkedIn's own box. */
export async function markPosted(id: string, url: string | null): Promise<Result> {
  return runEngine("Member", null, PATHS, async (u) => {
    await own(u, id);
    const postUrl = url?.trim() || null;
    if (postUrl && !/^https:\/\/(www\.)?linkedin\.com\//.test(postUrl)) throw new Error("That isn't a linkedin.com link.");
    await getDb().update(contentPosts).set({ status: "posted", postedAt: new Date(), postUrl, lastError: null, updatedAt: new Date() }).where(eq(contentPosts.id, id));
    return null;
  });
}

export async function disconnectLinkedin(): Promise<Result> {
  return runEngine("Member", { action: "content.linkedin_disconnected", summary: "Disconnected LinkedIn" }, PATHS, async (u) => {
    await getDb().delete(linkedinAccounts).where(eq(linkedinAccounts.userId, u.id));
    return null;
  });
}

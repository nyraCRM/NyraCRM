/* Generic web-to-lead webhook tokens — see schema.ts's own comment on webhookTokens for why this
   exists alongside the single-vendor Lemlist/Gojiberry webhooks. Tokens are opaque random strings
   shown to the admin exactly once at creation time; only a sha256 hash is ever stored, so a
   leaked database dump can't be used to replay a token the way a plaintext secret could. */
import { randomBytes, createHash } from "node:crypto";
import { eq, and } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { webhookTokens } from "../db/schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

const TOKEN_PREFIX = "whl_"; // "webhook lead" — recognizable in logs/config without decoding anything

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export type WebhookTokenSummary = {
  id: string;
  name: string;
  sourceLabel: string;
  active: boolean;
  createdAt: Date;
  lastUsedAt: Date | null;
};

export async function listWebhookTokens(db: AnyPgDb): Promise<WebhookTokenSummary[]> {
  try {
    return await db
      .select({ id: webhookTokens.id, name: webhookTokens.name, sourceLabel: webhookTokens.sourceLabel, active: webhookTokens.active, createdAt: webhookTokens.createdAt, lastUsedAt: webhookTokens.lastUsedAt })
      .from(webhookTokens)
      .orderBy(webhookTokens.createdAt);
  } catch {
    return [];
  }
}

const clean = (v: string | null | undefined) => {
  const t = (v ?? "").trim();
  return t ? t : null;
};

/** Returns the real token in plaintext — the ONE time it's ever available. Callers must show it
 *  to the admin immediately and never log or persist it themselves; only `tokenHash` is stored. */
export async function createWebhookToken(
  db: AnyPgDb,
  input: { name: string; sourceLabel: string },
  actorId: string | null
): Promise<{ id: string; token: string }> {
  const name = clean(input.name);
  const sourceLabel = clean(input.sourceLabel);
  if (!name) throw new Error("Give this token a name (e.g. the tool that'll use it).");
  if (!sourceLabel) throw new Error("Pick a lead source label for this token.");

  const token = TOKEN_PREFIX + randomBytes(24).toString("hex");
  const [row] = await db
    .insert(webhookTokens)
    .values({ name, sourceLabel, tokenHash: hashToken(token), createdBy: actorId })
    .returning({ id: webhookTokens.id });
  return { id: row.id, token };
}

export async function revokeWebhookToken(db: AnyPgDb, id: string): Promise<void> {
  await db.update(webhookTokens).set({ active: false }).where(eq(webhookTokens.id, id));
}

export async function reactivateWebhookToken(db: AnyPgDb, id: string): Promise<void> {
  await db.update(webhookTokens).set({ active: true }).where(eq(webhookTokens.id, id));
}

export async function deleteWebhookToken(db: AnyPgDb, id: string): Promise<void> {
  await db.delete(webhookTokens).where(eq(webhookTokens.id, id));
}

/** Verifies a raw bearer token against the stored hash and returns the matching active token row
 *  (or null). Also stamps `lastUsedAt` on a successful match, so the admin console can show
 *  which tokens are actually being used and which are dead weight. */
export async function verifyWebhookToken(db: AnyPgDb, rawToken: string): Promise<{ id: string; sourceLabel: string } | null> {
  if (!rawToken) return null;
  const hash = hashToken(rawToken);
  const [row] = await db
    .select({ id: webhookTokens.id, sourceLabel: webhookTokens.sourceLabel })
    .from(webhookTokens)
    .where(and(eq(webhookTokens.tokenHash, hash), eq(webhookTokens.active, true)))
    .limit(1);
  if (!row) return null;
  await db.update(webhookTokens).set({ lastUsedAt: new Date() }).where(eq(webhookTokens.id, row.id));
  return row;
}

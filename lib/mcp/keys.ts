/* API keys for the remote MCP endpoint (app/api/mcp/route.ts) — the credential external agents
   (Notion Agent, Codex, Cursor, another Claude) present to drive this engine's tools.

   Mirrors lib/webhooks/tokens.ts deliberately, including its security properties: keys are opaque
   random strings shown exactly once at creation, and only a sha256 hash is ever stored, so a
   leaked database dump can't be replayed the way a plaintext secret could. sha256 rather than
   bcrypt is correct here — these are 192 bits of real entropy, not user-chosen passwords, so there
   is nothing to slow down a dictionary attack against, and the hash is on the hot path of every
   request. The unique index on keyHash makes verification a single indexed lookup.

   See schema.ts's own comment on mcpKeys for why this is a sibling of webhookTokens rather than a
   reuse of it, and why `userId` is required while `scope` defaults to the harmless value. */
import { randomBytes, createHash } from "node:crypto";
import { eq, and, desc } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { mcpKeys, users } from "../db/schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

const KEY_PREFIX = "gtm_"; // recognizable in an agent's config/logs without decoding anything

export const MCP_SCOPES = ["read", "write"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export type McpKeySummary = {
  id: string;
  name: string;
  scope: string;
  active: boolean;
  userEmail: string | null;
  createdAt: Date;
  lastUsedAt: Date | null;
};

export async function listMcpKeys(db: AnyPgDb): Promise<McpKeySummary[]> {
  try {
    return await db
      .select({
        id: mcpKeys.id,
        name: mcpKeys.name,
        scope: mcpKeys.scope,
        active: mcpKeys.active,
        userEmail: users.email,
        createdAt: mcpKeys.createdAt,
        lastUsedAt: mcpKeys.lastUsedAt,
      })
      .from(mcpKeys)
      .leftJoin(users, eq(mcpKeys.userId, users.id))
      .orderBy(desc(mcpKeys.createdAt));
  } catch {
    return [];
  }
}

const clean = (v: string | null | undefined) => {
  const t = (v ?? "").trim();
  return t ? t : null;
};

/** Returns the real key in plaintext — the ONE time it is ever available. The caller must show it
 *  to the admin immediately and never log or persist it; only `keyHash` is stored.
 *
 *  `scope` is required rather than defaulted here, even though the column has a default: minting a
 *  credential is exactly the moment to make the read/write decision consciously. */
export async function createMcpKey(
  db: AnyPgDb,
  input: { name: string; userEmail: string; scope: McpScope },
  actorId: string | null
): Promise<{ id: string; key: string; userEmail: string; scope: McpScope }> {
  const name = clean(input.name);
  if (!name) throw new Error("Give this key a name (e.g. the agent that'll use it).");
  if (!MCP_SCOPES.includes(input.scope)) throw new Error(`scope must be one of: ${MCP_SCOPES.join(", ")}`);

  const email = clean(input.userEmail);
  if (!email) throw new Error("Pick the user this key should act as.");
  const [user] = await db.select({ id: users.id, email: users.email }).from(users).where(and(eq(users.email, email), eq(users.active, true))).limit(1);
  if (!user) throw new Error(`No user with email ${email} — the key must act as a real user.`);

  const key = KEY_PREFIX + randomBytes(24).toString("hex");
  const [row] = await db
    .insert(mcpKeys)
    .values({ name, keyHash: hashKey(key), userId: user.id, scope: input.scope, createdBy: actorId })
    .returning({ id: mcpKeys.id });
  return { id: row.id, key, userEmail: user.email, scope: input.scope };
}

export async function revokeMcpKey(db: AnyPgDb, id: string): Promise<void> {
  await db.update(mcpKeys).set({ active: false }).where(eq(mcpKeys.id, id));
}

export async function reactivateMcpKey(db: AnyPgDb, id: string): Promise<void> {
  await db.update(mcpKeys).set({ active: true }).where(eq(mcpKeys.id, id));
}

export async function deleteMcpKey(db: AnyPgDb, id: string): Promise<void> {
  await db.delete(mcpKeys).where(eq(mcpKeys.id, id));
}

/** Verifies a raw key and returns who it acts as and what it may do, or null. Stamps `lastUsedAt`
 *  on success so the admin console can tell live keys from dead weight.
 *
 *  An unknown scope string in the column is treated as "read" rather than trusted or thrown on: a
 *  typo or a future scope value read by older code should lose privileges, never gain them. */
export async function verifyMcpKey(
  db: AnyPgDb,
  rawKey: string
): Promise<{ id: string; userId: string; userEmail: string; scope: McpScope } | null> {
  if (!rawKey) return null;
  const [row] = await db
    .select({ id: mcpKeys.id, scope: mcpKeys.scope, userId: users.id, userEmail: users.email })
    .from(mcpKeys)
    .innerJoin(users, eq(mcpKeys.userId, users.id))
    .where(and(eq(mcpKeys.keyHash, hashKey(rawKey)), eq(mcpKeys.active, true), eq(users.active, true)))
    .limit(1);
  if (!row?.userEmail) return null;

  await db.update(mcpKeys).set({ lastUsedAt: new Date() }).where(eq(mcpKeys.id, row.id));
  return {
    id: row.id,
    userId: row.userId,
    userEmail: row.userEmail,
    scope: row.scope === "write" ? "write" : "read",
  };
}

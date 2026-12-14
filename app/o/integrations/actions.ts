"use server";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireAdmin, requireRole } from "@/lib/auth/dal";
import { authEnabled } from "@/lib/auth/config";
import { getDb } from "@/lib/db/client";
import { integrationApprovals, userIntegrationConnections } from "@/lib/db/schema";
import { isProviderId } from "@/lib/integrations/providers";
import { verifyProviderKey } from "@/lib/integrations/verify";
import { encryptSecret, tokenKeyConfigured } from "@/lib/outreach/crypto";

export async function approveProvider(id: string, approved: boolean) {
  if (!authEnabled()) return { error: "Authentication must be enabled." };
  await requireAdmin();
  if (!isProviderId(id) || typeof approved !== "boolean") return { error: "Invalid provider." };
  const db = getDb();
  await db.insert(integrationApprovals).values({ provider: id, approved }).onConflictDoUpdate({ target: integrationApprovals.provider, set: { approved, updatedAt: new Date() } });
  revalidatePath("/o/integrations");
  return { ok: true };
}
export async function connectProvider(id: string, key: string) {
  if (!authEnabled()) return { error: "Authentication must be enabled." };
  const user = await requireRole("Member");
  if (!isProviderId(id) || typeof key !== "string" || !key.trim() || key.length > 4096) return { error: "Enter a valid API key." };
  if (!tokenKeyConfigured()) return { error: "Ask an admin to configure credential encryption first." };
  const db = getDb();
  const [approval] = await db.select().from(integrationApprovals).where(eq(integrationApprovals.provider, id));
  if (!approval?.approved) return { error: "An admin must approve this integration first." };
  try {
    if (!await verifyProviderKey(id, key.trim())) return { error: "Could not verify this key. Check the key and your provider permissions." };
  } catch { return { error: "Could not reach the provider. Please try again." }; }
  // Recheck approval after the network request, and only insert while approval still exists.
  return await db.transaction(async tx => {
    const [current] = await tx.select().from(integrationApprovals).where(eq(integrationApprovals.provider, id)).for("update");
    if (!current?.approved) return { error: "An admin must approve this integration first." };
    await tx.insert(userIntegrationConnections).values({ userId: user.id, provider: id, credentialEncrypted: encryptSecret(key.trim()) }).onConflictDoUpdate({ target: [userIntegrationConnections.userId, userIntegrationConnections.provider], set: { credentialEncrypted: encryptSecret(key.trim()), verifiedAt: new Date() } });
    revalidatePath("/o/integrations");
    return { ok: true };
  });
}
export async function disconnectProvider(id: string) {
  if (!authEnabled()) return { error: "Authentication must be enabled." };
  const user = await requireRole("Member");
  if (!isProviderId(id)) return { error: "Invalid provider." };
  await getDb().delete(userIntegrationConnections).where(and(eq(userIntegrationConnections.userId, user.id), eq(userIntegrationConnections.provider, id)));
  revalidatePath("/o/integrations");
  return { ok: true };
}

import { eq } from "drizzle-orm";
import { getDb, hasDb } from "@/lib/db/client";
import { integrationCredentials } from "@/lib/db/schema";
import { decryptSecret, encryptSecret } from "@/lib/outreach/crypto";

export const credentialNames = [
  "ASK_NYRA_API_KEY",
  "PROSPEO_KEY",
  "TREG_KEY",
  "FULLENRICH_API_KEY",
  "CLAY_API_KEY",
  "XE_API_KEY",
  "LUSHA_API_KEY",
  "PDL_KEY",
  "FLOQER_API_KEY",
  "SUPERMEMORY_API_KEY",
] as const;
export type CredentialName = (typeof credentialNames)[number];

/** Stored credentials override deployment settings. Read per operation so rotations reach every instance. */
export async function getIntegrationCredential(name: CredentialName): Promise<string | undefined> {
  if (hasDb()) {
    const [row] = await getDb().select().from(integrationCredentials).where(eq(integrationCredentials.name, name)).limit(1);
    if (row) return decryptSecret(row.valueEncrypted);
  }
  return process.env[name]?.trim() || undefined;
}

export async function saveIntegrationCredential(name: CredentialName, value: string): Promise<void> {
  const encrypted = encryptSecret(value);
  await getDb().insert(integrationCredentials).values({ name, valueEncrypted: encrypted }).onConflictDoUpdate({
    target: integrationCredentials.name,
    set: { valueEncrypted: encrypted, updatedAt: new Date() },
  });
}

export async function deleteIntegrationCredential(name: CredentialName): Promise<void> {
  await getDb().delete(integrationCredentials).where(eq(integrationCredentials.name, name));
}

export async function credentialStatus(name: CredentialName): Promise<"admin" | "environment" | "missing"> {
  if (hasDb()) {
    const [row] = await getDb().select({ name: integrationCredentials.name }).from(integrationCredentials).where(eq(integrationCredentials.name, name)).limit(1);
    if (row) return "admin";
  }
  return process.env[name]?.trim() ? "environment" : "missing";
}

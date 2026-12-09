"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth/dal";
import { authEnabled } from "@/lib/auth/config";
import { credentialNames, deleteIntegrationCredential, saveIntegrationCredential, type CredentialName } from "@/lib/integrations/credentials";
import { tokenKeyConfigured } from "@/lib/outreach/crypto";

export async function updateCredential(name: string, value: string, remove: boolean) {
  if (!authEnabled()) throw new Error("Authentication must be enabled to manage credentials.");
  await requireAdmin();
  if (!credentialNames.includes(name as CredentialName) || typeof value !== "string" || typeof remove !== "boolean") return { ok: false, error: "Invalid credential." };
  if (!remove && (!value.trim() || value.length > 4096)) return { ok: false, error: "Enter a valid API key." };
  if (!remove && !tokenKeyConfigured()) return { ok: false, error: "Set MAILBOX_TOKEN_KEY on the deployment before saving credentials." };
  try {
    if (remove) await deleteIntegrationCredential(name as CredentialName);
    else await saveIntegrationCredential(name as CredentialName, value.trim());
    revalidatePath("/admin/integrations");
    return { ok: true };
  } catch {
    return { ok: false, error: "Could not save the credential. Check database migrations and server configuration." };
  }
}

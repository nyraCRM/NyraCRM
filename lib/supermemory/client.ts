import { Supermemory } from "supermemory";
import { getIntegrationCredential } from "@/lib/integrations/credentials";

const NS_PATTERN = /^[a-zA-Z0-9_:-]{1,100}$/;

/** Isolated memory scope for this workspace (Supermemory namespace). */
export function supermemoryNamespace(): string {
  const raw = (process.env.SUPERMEMORY_NAMESPACE ?? "nyra_crm").trim() || "nyra_crm";
  if (NS_PATTERN.test(raw)) return raw;
  const safe = raw.replace(/[^a-zA-Z0-9_:-]/g, "_").slice(0, 100);
  return NS_PATTERN.test(safe) ? safe : "nyra_crm";
}

export type SupermemoryDreaming = "dynamic" | "instant";

export function supermemoryDreaming(): SupermemoryDreaming {
  return process.env.SUPERMEMORY_DREAMING === "instant" ? "instant" : "dynamic";
}

export async function supermemoryConfigured(): Promise<boolean> {
  return Boolean(await getIntegrationCredential("SUPERMEMORY_API_KEY"));
}

export async function getSupermemoryClient(): Promise<Supermemory | null> {
  const apiKey = await getIntegrationCredential("SUPERMEMORY_API_KEY");
  if (!apiKey) return null;
  return new Supermemory({ apiKey });
}
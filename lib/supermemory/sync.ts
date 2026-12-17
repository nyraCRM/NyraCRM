/* Push CRM changes into Supermemory via the hosted API (not MCP). Wired next to outbound
   webhooks on the shared write functions so every path — UI, inbound webhooks, MCP — stays in
   sync without each caller remembering. Fire-and-forget: a Supermemory outage must never fail the
   CRM write that triggered it. */
import type { PgDatabase } from "drizzle-orm/pg-core";
import { fetchWebhookRecord, type WebhookEntity } from "@/lib/webhooks/outbound";
import { getSupermemoryClient, supermemoryDreaming, supermemoryNamespace } from "./client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

function formatRecord(entity: WebhookEntity, action: "created" | "updated", id: string, data: Record<string, unknown> | null): string {
  const head = `Nyra CRM ${entity}.${action} (${id})`;
  if (!data) return head + "\n(record missing at sync time)";
  const lines = [head];
  for (const [key, value] of Object.entries(data)) {
    if (value == null || key === "id") continue;
    const text = typeof value === "object" ? JSON.stringify(value) : String(value);
    if (!text.trim()) continue;
    lines.push(`${key}: ${text}`);
  }
  return lines.join("\n");
}

export type InteractionSnapshot = {
  id: string;
  channel: string;
  direction: string;
  kind: string;
  subject: string | null;
  body: string | null;
  source: string;
  leadId: string | null;
  contactId: string | null;
  accountId: string | null;
  opportunityId: string | null;
  occurredAt: Date;
};

function formatInteraction(row: InteractionSnapshot): string {
  const lines = [
    `Nyra CRM interaction (${row.id})`,
    `channel: ${row.channel}`,
    `direction: ${row.direction}`,
    `kind: ${row.kind}`,
    `source: ${row.source}`,
    `occurredAt: ${row.occurredAt.toISOString()}`,
  ];
  if (row.leadId) lines.push(`leadId: ${row.leadId}`);
  if (row.contactId) lines.push(`contactId: ${row.contactId}`);
  if (row.accountId) lines.push(`accountId: ${row.accountId}`);
  if (row.opportunityId) lines.push(`opportunityId: ${row.opportunityId}`);
  if (row.subject) lines.push(`subject: ${row.subject}`);
  if (row.body) lines.push(`body: ${row.body}`);
  return lines.join("\n");
}

async function pushDocument(id: string, content: string, metadata: Record<string, string | number | boolean>) {
  const client = await getSupermemoryClient();
  if (!client) return;
  await client.add(supermemoryNamespace(), {
    content,
    id,
    metadata: { ...metadata, source: "nyra_crm" },
    dreaming: supermemoryDreaming(),
  });
}

/** Stable document ids so Supermemory diff-billing can reuse unchanged chunks on re-sync. */
export async function syncRecordToSupermemory(
  db: AnyPgDb,
  entity: WebhookEntity,
  action: "created" | "updated",
  id: string
): Promise<void> {
  try {
    const data = await fetchWebhookRecord(db, entity, id);
    await pushDocument(`${entity}:${id}`, formatRecord(entity, action, id, data), { entity, action, recordId: id });
  } catch (error) {
    console.error("Supermemory record sync failed", { entity, id }, error);
  }
}

export async function syncInteractionToSupermemory(row: InteractionSnapshot): Promise<void> {
  try {
    const metadata: Record<string, string> = { entity: "interaction", recordId: row.id };
    if (row.leadId) metadata.leadId = row.leadId;
    await pushDocument(`interaction:${row.id}`, formatInteraction(row), metadata);
  } catch (error) {
    console.error("Supermemory interaction sync failed", { id: row.id }, error);
  }
}
/* Outbound webhooks — the mirror of lib/webhooks/tokens.ts. That file lets an external tool POST
   a lead *into* this CRM; this one POSTs record changes *out*, so a system that holds its own
   copy of the pipeline (a Notion CRM database behind a Notion automation webhook, Make/Zapier/
   n8n, a bespoke receiver) can stay in sync without polling the API.

   Emission is wired into the shared write functions (lib/db/leads-write.ts,
   lib/db/deals-write.ts), not into the call sites, so every path that creates or edits a record
   — the UI, the inbound webhooks, the MCP tools, the enrichment jobs — fires without each one
   remembering to. */
import { randomBytes, createHmac } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { outboundWebhooks, leads, leadStatuses, leadSources, accounts, contacts, opportunities, opportunityStages } from "../db/schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export const WEBHOOK_ENTITIES = ["lead", "account", "contact", "opportunity"] as const;
export type WebhookEntity = (typeof WEBHOOK_ENTITIES)[number];

/** The full set an admin can subscribe to. A subscription with an empty `events` array gets all
 *  of them — "I didn't tick anything" should mean a working integration, not a silent one. */
export const EVENT_NAMES: string[] = WEBHOOK_ENTITIES.flatMap((e) => [`${e}.created`, `${e}.updated`]);

const SECRET_PREFIX = "whsec_";
const TIMEOUT_MS = 5000;

export type OutboundWebhookRow = {
  id: string;
  name: string;
  targetUrl: string;
  secret: string;
  events: string[];
  active: boolean;
  createdAt: Date;
  lastFiredAt: Date | null;
  lastStatus: number | null;
  lastError: string | null;
};

export async function listOutboundWebhooks(db: AnyPgDb): Promise<OutboundWebhookRow[]> {
  try {
    return await db.select().from(outboundWebhooks).orderBy(outboundWebhooks.createdAt);
  } catch {
    return [];
  }
}

function cleanUrl(raw: string): string {
  const url = (raw ?? "").trim();
  if (!url) throw new Error("A target URL is required.");
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("That target URL isn't a valid URL.");
  }
  // Plain http would send record data — names, emails, deal values — in the clear, and every
  // receiver worth pointing this at (Notion, Make, Zapier, n8n) is https anyway. Localhost is the
  // exception: a developer pointing this at a local receiver has no https to offer and nothing
  // leaves the machine (this is also what the smoke test uses).
  const local = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(local && parsed.protocol === "http:")) {
    throw new Error("The target URL must be https.");
  }
  return parsed.toString();
}

export async function createOutboundWebhook(
  db: AnyPgDb,
  input: { name: string; targetUrl: string; events: string[] },
  actorId: string | null
): Promise<{ id: string; secret: string }> {
  const name = (input.name ?? "").trim();
  if (!name) throw new Error("Give this webhook a name (e.g. the system receiving it).");
  const targetUrl = cleanUrl(input.targetUrl);
  const events = input.events.filter((e) => EVENT_NAMES.includes(e));
  const secret = SECRET_PREFIX + randomBytes(24).toString("hex");
  const [row] = await db
    .insert(outboundWebhooks)
    .values({ name, targetUrl, secret, events, createdBy: actorId })
    .returning({ id: outboundWebhooks.id });
  return { id: row.id, secret };
}

export async function updateOutboundWebhook(
  db: AnyPgDb,
  id: string,
  input: { name?: string; targetUrl?: string; events?: string[]; active?: boolean }
): Promise<void> {
  const set: Record<string, unknown> = {};
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) throw new Error("Give this webhook a name.");
    set.name = name;
  }
  if (input.targetUrl !== undefined) set.targetUrl = cleanUrl(input.targetUrl);
  if (input.events !== undefined) set.events = input.events.filter((e) => EVENT_NAMES.includes(e));
  if (input.active !== undefined) set.active = input.active;
  if (!Object.keys(set).length) return;
  await db.update(outboundWebhooks).set(set).where(eq(outboundWebhooks.id, id));
}

export async function deleteOutboundWebhook(db: AnyPgDb, id: string): Promise<void> {
  await db.delete(outboundWebhooks).where(eq(outboundWebhooks.id, id));
}

export function signPayload(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

/** Receivers mostly can't do anything with a statusId UUID, so leads and opportunities carry
 *  their status/stage/source *labels* alongside the raw row — the one join that turns this from
 *  UUID soup into something a Notion database can map onto its own select fields. */
export async function fetchWebhookRecord(db: AnyPgDb, entity: WebhookEntity, id: string): Promise<Record<string, unknown> | null> {
  if (entity === "lead") {
    const [row] = await db
      .select({ lead: leads, status: leadStatuses.label, source: leadSources.label })
      .from(leads)
      .leftJoin(leadStatuses, eq(leads.statusId, leadStatuses.id))
      .leftJoin(leadSources, eq(leads.sourceId, leadSources.id))
      .where(eq(leads.id, id))
      .limit(1);
    return row ? { ...row.lead, status: row.status, source: row.source } : null;
  }
  if (entity === "opportunity") {
    const [row] = await db
      .select({ opp: opportunities, stage: opportunityStages.label })
      .from(opportunities)
      .leftJoin(opportunityStages, eq(opportunities.stageId, opportunityStages.id))
      .where(eq(opportunities.id, id))
      .limit(1);
    return row ? { ...row.opp, stage: row.stage } : null;
  }
  const table = entity === "account" ? accounts : contacts;
  const [row] = await db.select().from(table).where(eq(table.id, id)).limit(1);
  return row ?? null;
}

/** Fire-and-forget by design: every caller `void`s this, and a failing delivery is recorded on
 *  the subscription row rather than thrown, so a receiver being down can never fail the CRM write
 *  that triggered it.
 *  ponytail: no retry queue and no per-delivery history — a receiver that is down misses that
 *  change and has to be reconciled by a backfill. Add a deliveries table + cron retry if anyone
 *  actually depends on at-least-once. */
export async function emitWebhook(db: AnyPgDb, entity: WebhookEntity, action: "created" | "updated", id: string): Promise<void> {
  const event = `${entity}.${action}`;
  let subs: OutboundWebhookRow[];
  try {
    subs = await db
      .select()
      .from(outboundWebhooks)
      .where(
        sql`${outboundWebhooks.active} = true and (cardinality(${outboundWebhooks.events}) = 0 or ${event} = any(${outboundWebhooks.events}))`
      );
  } catch {
    return; // table not migrated yet / db unreachable — never break the write that triggered this
  }
  if (!subs.length) return;

  const data = await fetchWebhookRecord(db, entity, id).catch(() => null);
  const body = JSON.stringify({ event, occurredAt: new Date().toISOString(), id, data });

  await Promise.all(
    subs.map(async (sub) => {
      let status: number | null = null;
      let error: string | null = null;
      try {
        const res = await fetch(sub.targetUrl, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-gtm-event": event,
            "x-gtm-signature": signPayload(sub.secret, body),
          },
          body,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        status = res.status;
        if (!res.ok) error = `HTTP ${res.status}`;
      } catch (e) {
        error = e instanceof Error ? e.message : "Delivery failed";
      }
      await db
        .update(outboundWebhooks)
        .set({ lastFiredAt: new Date(), lastStatus: status, lastError: error })
        .where(eq(outboundWebhooks.id, sub.id))
        .catch(() => {});
    })
  );
}

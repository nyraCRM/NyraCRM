import { and, isNotNull, isNull } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { contacts, leads } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function listLinkedLemlistCampaignIds(db: PgDatabase<any, any, any>): Promise<Set<string>> {
  const rows = await db.select({ id: leads.lemlistCampaignId })
    .from(leads)
    .where(and(isNull(leads.deletedAt), isNotNull(leads.lemlistCampaignId)))
    .union(
      db.select({ id: contacts.lemlistCampaignId })
        .from(contacts)
        .where(and(isNull(contacts.deletedAt), isNotNull(contacts.lemlistCampaignId))),
    );
  return new Set(rows.flatMap(({ id }) => id?.trim() ? [id] : []));
}

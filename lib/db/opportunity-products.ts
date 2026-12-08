/* Opportunity ↔ product tag set (M169). Sachin/Rakesh review items 9-10: which catalog
   product(s) a deal is for — a plain FK tag set, not a priced line item (see schema.ts's
   opportunityProducts comment for why line_items and a multiselect custom field were both ruled
   out). Deliberately no update/reorder — `set()` replaces the whole set each save, same
   delete-then-insert shape a small tag list needs, nothing else. */
import { eq, inArray } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { opportunityProducts, products } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type OpportunityProductView = { id: string; sku: string; name: string };

export async function listOpportunityProducts(db: AnyPgDb, opportunityId: string): Promise<OpportunityProductView[]> {
  return db
    .select({ id: products.id, sku: products.sku, name: products.name })
    .from(opportunityProducts)
    .innerJoin(products, eq(opportunityProducts.productId, products.id))
    .where(eq(opportunityProducts.opportunityId, opportunityId))
    .orderBy(products.name);
}

/** Every opportunity's product ids, batched — same shape as lib/data/deals.ts's other
 *  per-opportunity lookup helpers (docByOpp, primaryNameByOpp). */
export async function opportunityProductIdsByOpp(db: AnyPgDb, opportunityIds: string[]): Promise<Record<string, string[]>> {
  if (opportunityIds.length === 0) return {};
  const rows = await db
    .select({ opportunityId: opportunityProducts.opportunityId, productId: opportunityProducts.productId })
    .from(opportunityProducts)
    .where(inArray(opportunityProducts.opportunityId, opportunityIds));
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.opportunityId] ??= []).push(r.productId);
  return out;
}

/** Replace an opportunity's full product set in one transaction — the UI is a multi-select
 *  checkbox list, not an add/remove-one-at-a-time control, so "replace the set" matches how it's
 *  actually edited. Silently de-dupes; validating the ids belong to real, active products is the
 *  caller's job (same division of labor as parseCustomFields validating against real field defs). */
export async function setOpportunityProducts(db: AnyPgDb, opportunityId: string, productIds: string[]): Promise<void> {
  const uniqueIds = [...new Set(productIds)];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- same (db as any).transaction() cast lib/db/convert.ts and deals-write.ts already use; AnyPgDb's generic erases .transaction()'s type.
  await (db as any).transaction(async (tx: any) => {
    await tx.delete(opportunityProducts).where(eq(opportunityProducts.opportunityId, opportunityId));
    if (uniqueIds.length > 0) {
      await tx.insert(opportunityProducts).values(uniqueIds.map((productId) => ({ opportunityId, productId })));
    }
  });
}

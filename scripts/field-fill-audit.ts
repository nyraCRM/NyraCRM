/* Custom-field fill-rate audit — for every admin-defined field (Admin → Fields), what % of the
   records it applies to actually have a value. Sorted worst-first, the useful ordering for "which
   fields are dead weight." Requires DATABASE_URL (real data, not the demo-mode fallback).
   Usage: npm run fields:fill-audit [-- --csv] */
import { getDb, hasDb } from "../lib/db/client";
import { listFieldDefs } from "../lib/db/custom-fields";
import { leads, contacts, accounts, opportunities, products, commercialDocuments, type CustomFieldEntityType } from "../lib/db/schema";

const TABLES = {
  lead: leads,
  contact: contacts,
  account: accounts,
  opportunity: opportunities,
  product: products,
  document: commercialDocuments,
} as const;

function isFilled(value: unknown): boolean {
  if (value == null || value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

async function main() {
  if (!hasDb()) {
    console.error("DATABASE_URL is not set — this audit needs the real database, not demo mode.");
    process.exit(1);
  }
  const asCsv = process.argv.includes("--csv");
  const db = getDb();

  const defs = await listFieldDefs(db);
  if (defs.length === 0) {
    console.log("No custom field defs found.");
    return;
  }

  // One customFields scan per entity table (not per field def) — same pattern as
  // listDiscoveredFields in lib/db/custom-fields.ts.
  const rowsByEntity = new Map<CustomFieldEntityType, Record<string, unknown>[]>();
  for (const [entity, table] of Object.entries(TABLES) as [CustomFieldEntityType, typeof leads][]) {
    const rows = await db.select({ customFields: table.customFields }).from(table);
    rowsByEntity.set(entity, rows.map((r) => (r.customFields as Record<string, unknown> | null) ?? {}));
  }

  type Row = { entity: string; label: string; key: string; filled: number; total: number; pct: number };
  const results: Row[] = [];
  for (const def of defs) {
    for (const entity of def.entityTypes as CustomFieldEntityType[]) {
      const rows = rowsByEntity.get(entity) ?? [];
      const total = rows.length;
      const filled = rows.filter((cf) => isFilled(cf[def.key])).length;
      results.push({ entity, label: def.label, key: def.key, filled, total, pct: total ? (filled / total) * 100 : 0 });
    }
  }

  results.sort((a, b) => a.pct - b.pct || a.entity.localeCompare(b.entity));

  if (asCsv) {
    console.log("entity,field,key,filled,total,pct_filled");
    for (const r of results) console.log(`${r.entity},"${r.label}",${r.key},${r.filled},${r.total},${r.pct.toFixed(1)}`);
  } else {
    const w = { entity: 12, label: 28, filled: 12, pct: 10 };
    console.log(
      "Entity".padEnd(w.entity) + "Field".padEnd(w.label) + "Filled".padEnd(w.filled) + "% filled".padEnd(w.pct)
    );
    console.log("-".repeat(w.entity + w.label + w.filled + w.pct));
    for (const r of results) {
      console.log(
        r.entity.padEnd(w.entity) +
          r.label.slice(0, w.label - 2).padEnd(w.label) +
          `${r.filled}/${r.total}`.padEnd(w.filled) +
          `${r.pct.toFixed(1)}%`.padEnd(w.pct)
      );
    }
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

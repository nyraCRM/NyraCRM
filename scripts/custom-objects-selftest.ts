import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { customObjects, customObjectRecords } from "../lib/db/schema";
import { createCustomObject, createCustomObjectRecord, getCustomObject, listCustomObjectRecords, renameCustomObjectRecord, validateObjectInput } from "../lib/db/custom-objects";

async function main() {
  const client = new PGlite();
  try {
    await client.exec('CREATE TABLE "users" ("id" uuid PRIMARY KEY)');
    const migration = await readFile("drizzle/0064_custom_objects.sql", "utf8");
    await client.exec(migration);
    const db = drizzle(client);
    const actorId = "00000000-0000-0000-0000-000000000001";
    await client.query('INSERT INTO "users" ("id") VALUES ($1)', [actorId]);
    const object = await createCustomObject(db, {
      key: "property", singularLabel: "Property", pluralLabel: "Properties",
    }, actorId);
    assert.equal((await getCustomObject(db, "property"))?.id, object.id);
    assert.throws(() => validateObjectInput({ key: "bad-key", singularLabel: "Property", pluralLabel: "Properties" }));
    await assert.rejects(createCustomObject(db, { key: "PROPERTY", singularLabel: "Other", pluralLabel: "Others" }, actorId), /already exists/);
    await assert.rejects(createCustomObjectRecord(db, object.id, "  ", actorId));
    const record = await createCustomObjectRecord(db, object.id, "Example property", actorId);
    assert.equal(record.ownerId, actorId);
    assert.equal(await renameCustomObjectRecord(db, object.id, record.id, "Changed", "00000000-0000-0000-0000-000000000002", false), null);
    assert.equal((await renameCustomObjectRecord(db, object.id, record.id, "Changed", actorId, false))?.name, "Changed");
    await db.update(customObjectRecords).set({ customFields: { bedrooms: 3 } }).where(eq(customObjectRecords.id, record.id));
    const [saved] = await db.select().from(customObjectRecords).where(eq(customObjectRecords.id, record.id));
    assert.deepEqual(saved.customFields, { bedrooms: 3 });
    assert.equal((await listCustomObjectRecords(db, object.id)).length, 1);
    await assert.rejects(db.insert(customObjects).values({ key: "property", singularLabel: "Other", pluralLabel: "Others" }));
    await assert.rejects(db.delete(customObjects).where(eq(customObjects.id, object.id)));
    await assert.rejects(db.insert(customObjectRecords).values({ objectId: "00000000-0000-0000-0000-000000000000", name: "Orphan" }));
    await db.update(customObjectRecords).set({ deletedAt: new Date() }).where(eq(customObjectRecords.id, record.id));
    assert.equal((await listCustomObjectRecords(db, object.id)).length, 0);
    console.log("Custom object storage checks passed.");
  } finally {
    await client.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });

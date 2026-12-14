import { asc, eq, and, isNull } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { customObjects, customObjectRecords } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = PgDatabase<any, any, any>;

export function validateObjectInput(input: { key: string; singularLabel: string; pluralLabel: string }) {
  const key = input.key.trim().toLowerCase();
  const singularLabel = input.singularLabel.trim();
  const pluralLabel = input.pluralLabel.trim();
  if (!/^[a-z][a-z0-9_]{0,47}$/.test(key)) throw new Error("Use a key starting with a letter, followed by up to 47 letters, numbers or underscores.");
  if (!singularLabel || !pluralLabel || singularLabel.length > 80 || pluralLabel.length > 80) throw new Error("Enter singular and plural names of up to 80 characters.");
  return { key, singularLabel, pluralLabel };
}

export async function createCustomObject(db: Db, input: { key: string; singularLabel: string; pluralLabel: string }, actorId: string) {
  const values = validateObjectInput(input);
  const rows = await db.insert(customObjects).values({ ...values, createdBy: actorId }).onConflictDoNothing({ target: customObjects.key }).returning();
  if (!rows.length) throw new Error("An object with this key already exists.");
  return rows[0];
}

export function listCustomObjects(db: Db) {
  return db.select().from(customObjects).orderBy(asc(customObjects.pluralLabel));
}

export async function getCustomObject(db: Db, key: string) {
  const [row] = await db.select().from(customObjects).where(eq(customObjects.key, key)).limit(1);
  return row ?? null;
}

export function listCustomObjectRecords(db: Db, objectId: string) {
  return db.select().from(customObjectRecords).where(and(eq(customObjectRecords.objectId, objectId), isNull(customObjectRecords.deletedAt))).orderBy(asc(customObjectRecords.name));
}

export async function createCustomObjectRecord(db: Db, objectId: string, name: string, actorId: string) {
  name = validateRecordName(name);
  const [row] = await db.insert(customObjectRecords).values({ objectId, name, ownerId: actorId, createdBy: actorId }).returning();
  return row;
}

export function validateRecordName(name: string) {
  name = name.trim();
  if (!name || name.length > 200) throw new Error("Enter a name of up to 200 characters.");
  return name;
}

export async function renameCustomObjectRecord(db: Db, objectId: string, recordId: string, name: string, actorId: string, editAny: boolean) {
  name = validateRecordName(name);
  const [row] = await db.update(customObjectRecords).set({ name, updatedAt: new Date() })
    .where(and(eq(customObjectRecords.id, recordId), eq(customObjectRecords.objectId, objectId), isNull(customObjectRecords.deletedAt), editAny ? undefined : eq(customObjectRecords.ownerId, actorId)))
    .returning();
  return row ?? null;
}

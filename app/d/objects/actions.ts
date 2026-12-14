"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth/dal";
import { hasDb, getDb } from "@/lib/db/client";
import { createCustomObjectRecord, getCustomObject, renameCustomObjectRecord } from "@/lib/db/custom-objects";
import { canEditAny } from "@/lib/auth/rbac";
import { logAudit } from "@/lib/audit";

export async function createObjectRecordAction(key: string, fd: FormData) {
  const user = await requireRole("Member");
  if (!hasDb()) return { ok: false as const, error: "Connect a database to create records." };
  const db = getDb();
  const object = await getCustomObject(db, key);
  if (!object) return { ok: false as const, error: "Object not found." };
  try {
    const record = await createCustomObjectRecord(db, object.id, String(fd.get("name") ?? ""), user.id);
    await logAudit(db, { actorId: user.id, action: "custom_object_record.created", entityType: "custom_object_record", entityId: record.id, summary: `Created ${object.singularLabel}: ${record.name}` });
    revalidatePath(`/d/objects/${object.key}`);
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : "Could not create record." };
  }
}

export async function renameObjectRecordAction(key: string, recordId: string, fd: FormData) {
  const user = await requireRole("Member");
  if (!hasDb()) return { ok: false as const, error: "Connect a database to edit records." };
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(recordId)) return { ok: false as const, error: "Record not found." };
  const db = getDb();
  const object = await getCustomObject(db, key);
  if (!object) return { ok: false as const, error: "Object not found." };
  try {
    const record = await renameCustomObjectRecord(db, object.id, recordId, String(fd.get("name") ?? ""), user.id, canEditAny(user.role));
    if (!record) return { ok: false as const, error: "Record not found or you cannot edit it." };
    await logAudit(db, { actorId: user.id, action: "custom_object_record.updated", entityType: "custom_object_record", entityId: record.id, summary: `Updated ${object.singularLabel}: ${record.name}` });
    revalidatePath(`/d/objects/${object.key}`);
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : "Could not update record." };
  }
}

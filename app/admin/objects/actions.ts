"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth/dal";
import { hasDb, getDb } from "@/lib/db/client";
import { createCustomObject } from "@/lib/db/custom-objects";
import { logAudit } from "@/lib/audit";

export async function createObjectAction(fd: FormData) {
  const user = await requireAdmin();
  if (!hasDb()) return { ok: false as const, error: "Connect a database to create objects." };
  try {
    const db = getDb();
    const object = await createCustomObject(db, {
      key: String(fd.get("key") ?? ""), singularLabel: String(fd.get("singularLabel") ?? ""), pluralLabel: String(fd.get("pluralLabel") ?? ""),
    }, user.id);
    await logAudit(db, { actorId: user.id, action: "custom_object.created", entityType: "custom_object", entityId: object.id, summary: `Created ${object.pluralLabel}` });
    revalidatePath("/admin/objects");
    revalidatePath("/d/objects");
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : "Could not create object." };
  }
}

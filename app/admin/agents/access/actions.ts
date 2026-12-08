"use server";

import { revalidatePath } from "next/cache";
import { logAudit } from "@/lib/audit";
import { requireAdmin } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { crmFields, isCrmObject, mutationOperations, needsMcpAccessReview, roleSchema, storeObjectAccess, type AccessLevel } from "@/lib/mcp/object-access";

export async function saveMcpAccess(
  object: string,
  _state: { message: string; ok: boolean },
  form: FormData,
): Promise<{ message: string; ok: boolean }> {
  const admin = await requireAdmin();
  if (admin.demo || !isCrmObject(object)) return { message: "Choose a CRM object in a connected workspace.", ok: false };
  const minRole = roleSchema.safeParse(form.get("objectRole"));
  if (!minRole.success) return { message: "Choose a valid object access level.", ok: false };
  const operations: Partial<Record<(typeof mutationOperations)[number]["key"], AccessLevel>> = {};
  for (const { key, label } of mutationOperations) {
    const entry = form.get(key);
    if (!entry && !needsMcpAccessReview(object)) continue;
    const role = roleSchema.safeParse(entry);
    if (!role.success || role.data === "Read-only") return { message: `Choose a valid permission for ${label}.`, ok: false };
    operations[key] = role.data;
  }
  const db = getDb();
  const fields: Record<string, AccessLevel> = {};
  for (const field of await crmFields(db, object)) {
    const value = form.get("field:" + field.name);
    if (value === "" || value === null) continue;
    const role = roleSchema.safeParse(value);
    if (!role.success) return { message: "Choose a valid access level for " + field.label + ".", ok: false };
    fields[field.name] = role.data;
  }
  await db.transaction(async (tx) => {
    await storeObjectAccess(tx, object, { minRole: minRole.data, ...operations, fields, reviewed: true }, admin.id);
    await logAudit(tx, { actorId: admin.id, action: "mcp_access.updated", entityType: "mcp_access", summary: "Updated MCP permissions for " + object });
  });
  revalidatePath("/admin/agents/access");
  return { message: "MCP permissions saved.", ok: true };
}

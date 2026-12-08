"use server";
/* Admin console server actions. Every mutation is gated by requireAdmin() (the DAL redirects
   non-admins), except changeMyPassword which any signed-in user may run on themselves.
   Guards prevent the classic self-lockout: you can't demote/deactivate the last active admin. */
import { revalidatePath } from "next/cache";
import { hasDb, getDb } from "@/lib/db/client";
import { requireAdmin, getCurrentUser } from "@/lib/auth/dal";
import { ROLES, type Role } from "@/lib/auth/config";
import {
  findUserByEmail,
  findUserById,
  createUser,
  setUserRole,
  setUserActive,
  updatePassword,
  verifyCredentials,
  activeAdminCount,
} from "@/lib/auth/users";
import { setUserManager, wouldCycle } from "@/lib/auth/team";
import { eq, desc } from "drizzle-orm";
import { approvalProcesses, leads } from "@/lib/db/schema";
import type { ConditionGroup } from "@/lib/logic/condition-tree";
import { createApprovalProcess, updateApprovalProcess, deleteApprovalProcess } from "@/lib/db/approvals";
import { logAudit, listAuditLog, type AuditRow } from "@/lib/audit";
import { createFieldDef, updateFieldDef, deleteFieldDef, FIELD_TYPES, type NewFieldDefInput } from "@/lib/db/custom-fields";
import { createLeadStatus, updateLeadStatus, deleteLeadStatus, reorderLeadStatuses } from "@/lib/db/lead-statuses";
import { createStage as createOpportunityStage, updateStage as updateOpportunityStage, deleteStage as deleteOpportunityStage, reorderStages as reorderOpportunityStages } from "@/lib/db/opportunity-stages";
import { createDisqualifyReason, updateDisqualifyReason, deleteDisqualifyReason, renameDisqualifyCategory } from "@/lib/db/disqualify-reasons";
import { createLeadSource, updateLeadSource, deleteLeadSource, reorderLeadSources } from "@/lib/db/lead-sources";
import { createProductRecord, updateProductRecord } from "@/lib/db/deals-write";
import { CUSTOM_FIELD_ENTITY_TYPES } from "@/lib/db/schema";
import { createWorkflowRule, updateWorkflowRule, deleteWorkflowRule, type WorkflowRuleEntityType } from "@/lib/db/workflow-rules";
import { createValidationRule, updateValidationRule, deleteValidationRule, type ValidationRuleEntityType } from "@/lib/db/validation-rules";
import { createMcpKey, revokeMcpKey, reactivateMcpKey, deleteMcpKey, MCP_SCOPES, type McpScope } from "@/lib/mcp/keys";
import { createWebhookToken, revokeWebhookToken, reactivateWebhookToken, deleteWebhookToken } from "@/lib/webhooks/tokens";
import { createOutboundWebhook, updateOutboundWebhook, deleteOutboundWebhook, emitWebhook, EVENT_NAMES } from "@/lib/webhooks/outbound";
import { mergeLeadRecords, mergeContactRecords } from "@/lib/db/duplicates";
import { setNotificationDefaults, type NotificationPrefsMap } from "@/lib/db/notification-prefs";

type Result = { ok: true; message?: string } | { ok: false; error: string };

function isRole(v: string): v is Role {
  return (ROLES as readonly string[]).includes(v);
}
function needDb(): { ok: false; error: string } | null {
  return hasDb() ? null : { ok: false, error: "Connect a database to manage users." };
}

export async function inviteUser(fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;

  const name = String(fd.get("name") ?? "").trim();
  const email = String(fd.get("email") ?? "").trim().toLowerCase();
  const roleRaw = String(fd.get("role") ?? "Member");
  const password = String(fd.get("password") ?? "");

  if (!name || !email) return { ok: false, error: "Name and email are required." };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: "Enter a valid email." };
  if (password.length < 8) return { ok: false, error: "Temporary password must be at least 8 characters." };
  const role: Role = isRole(roleRaw) ? roleRaw : "Member";

  const db = getDb();
  if (await findUserByEmail(db, email)) return { ok: false, error: "A user with that email already exists." };

  const created = await createUser(db, { name, email, password, role });
  await logAudit(db, { actorId: me.id, action: "user.invited", entityType: "user", entityId: created.id, summary: `Invited ${email} as ${role}` });
  revalidatePath("/admin");
  return { ok: true, message: `Invited ${email} as ${role}.` };
}

export async function updateUserRole(id: string, roleRaw: string): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  if (!isRole(roleRaw)) return { ok: false, error: "Unknown role." };
  const db = getDb();

  const target = await findUserById(db, id);
  if (!target) return { ok: false, error: "User not found." };
  // Don't let the last active admin demote themselves out of admin.
  if (target.role === "Admin" && roleRaw !== "Admin" && (await activeAdminCount(db)) <= 1) {
    return { ok: false, error: "This is the last admin — promote someone else first." };
  }
  await setUserRole(db, id, roleRaw);
  await logAudit(db, { actorId: me.id, action: "user.role_changed", entityType: "user", entityId: id, summary: `Set ${target.email} to ${roleRaw}`, meta: { from: target.role, to: roleRaw } });
  revalidatePath("/admin");
  return { ok: true, message: id === me.id ? "Your role was changed." : "Role updated." };
}

/** Set (or clear, with `managerIdRaw: null`) who a user reports to — M170's role hierarchy.
 *  Rejects any assignment that would close a loop, so lib/auth/team.ts's walk always terminates
 *  on a real tree rather than relying on its own visited-set backstop. */
export async function updateUserManager(id: string, managerIdRaw: string | null): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();

  const target = await findUserById(db, id);
  if (!target) return { ok: false, error: "User not found." };

  const managerId = managerIdRaw && managerIdRaw.length > 0 ? managerIdRaw : null;
  let managerName: string | null = null;
  if (managerId) {
    if (managerId === id) return { ok: false, error: "A user can't report to themselves." };
    const manager = await findUserById(db, managerId);
    if (!manager) return { ok: false, error: "Manager not found." };
    if (await wouldCycle(db, id, managerId)) {
      return { ok: false, error: `${manager.name} already reports to ${target.name} — that would loop.` };
    }
    managerName = manager.name;
  }

  await setUserManager(db, id, managerId);
  await logAudit(db, {
    actorId: me.id,
    action: "user.manager_changed",
    entityType: "user",
    entityId: id,
    summary: managerId ? `${target.email} now reports to ${managerName}` : `Cleared ${target.email}'s manager`,
    meta: { from: target.managerId, to: managerId },
  });
  revalidatePath("/admin");
  return { ok: true, message: managerId ? `Reports to ${managerName}.` : "Manager cleared." };
}

export async function updateUserActive(id: string, active: boolean): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  if (id === me.id && !active) return { ok: false, error: "You can't deactivate your own account." };
  const db = getDb();

  const target = await findUserById(db, id);
  if (!target) return { ok: false, error: "User not found." };
  if (target.role === "Admin" && !active && (await activeAdminCount(db)) <= 1) {
    return { ok: false, error: "This is the last active admin." };
  }
  await setUserActive(db, id, active);
  await logAudit(db, { actorId: me.id, action: active ? "user.reactivated" : "user.deactivated", entityType: "user", entityId: id, summary: `${active ? "Reactivated" : "Deactivated"} ${target.email}` });
  revalidatePath("/admin");
  return { ok: true, message: active ? "User reactivated." : "User deactivated." };
}

export async function resetUserPassword(id: string, newPassword: string): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  if (newPassword.length < 8) return { ok: false, error: "Password must be at least 8 characters." };
  const db = getDb();
  const target = await findUserById(db, id);
  if (!target) return { ok: false, error: "User not found." };
  await updatePassword(db, id, newPassword);
  await logAudit(db, { actorId: me.id, action: "user.password_reset", entityType: "user", entityId: id, summary: `Reset password for ${target.email}` });
  revalidatePath("/admin");
  return { ok: true, message: "Password reset." };
}

function parseFieldDefForm(fd: FormData): NewFieldDefInput {
  const fieldType = String(fd.get("fieldType") ?? "text");
  const options = String(fd.get("options") ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  const maxLengthRaw = String(fd.get("maxLength") ?? "").trim();
  const minRaw = String(fd.get("min") ?? "").trim();
  const maxRaw = String(fd.get("max") ?? "").trim();
  const decimalPlacesRaw = String(fd.get("decimalPlaces") ?? "").trim();

  const presetKey = String(fd.get("presetKey") ?? "").trim();
  const sectionRaw = String(fd.get("section") ?? "").trim();
  const positionRaw = String(fd.get("position") ?? "").trim();
  const minRoleRaw = String(fd.get("minRole") ?? "").trim();
  const lookupEntityTypeRaw = String(fd.get("lookupEntityType") ?? "").trim();

  // M157 Phase 7 — same lenient transport as dynamicLogic below (one hidden JSON input, parsed
  // in a try/catch); validateFieldDefInput's sanitizeDependsOn is the real structural validation.
  const dependsOnRaw = String(fd.get("dependsOn") ?? "").trim();
  let dependsOn: NewFieldDefInput["dependsOn"] = null;
  if (dependsOnRaw) {
    try {
      dependsOn = JSON.parse(dependsOnRaw);
    } catch {
      dependsOn = null;
    }
  }

  // M131: ConditionTreeEditor posts the whole condition tree as one JSON blob (replacing the old
  // two flat dynamicLogicKey/dynamicLogicEquals hidden inputs) — parsed leniently here (a bad/
  // tampered blob just becomes "no Dynamic Logic", not a 500), validateFieldDefInput's own
  // sanitizeDynamicLogic is the real structural validation, same as every other field on this form.
  const dlRaw = String(fd.get("dynamicLogic") ?? "").trim();
  let dynamicLogic: NewFieldDefInput["dynamicLogic"] = null;
  if (dlRaw) {
    try {
      dynamicLogic = JSON.parse(dlRaw);
    } catch {
      dynamicLogic = null;
    }
  }

  return {
    label: String(fd.get("label") ?? "").trim(),
    fieldType,
    entityTypes: CUSTOM_FIELD_ENTITY_TYPES.filter((t) => fd.get(`entity_${t}`) != null),
    options: fieldType === "select" || fieldType === "multiselect" ? options : null,
    required: fd.get("required") != null,
    maxLength: maxLengthRaw ? Number(maxLengthRaw) : null,
    min: minRaw ? Number(minRaw) : null,
    max: maxRaw ? Number(maxRaw) : null,
    decimalPlaces: decimalPlacesRaw ? Number(decimalPlacesRaw) : null,
    lookupEntityType: lookupEntityTypeRaw || null,
    dependsOn,
    presetKey: presetKey || undefined,
    section: sectionRaw || null,
    position: positionRaw ? Number(positionRaw) : null,
    dynamicLogic,
    minRole: minRoleRaw || null,
  };
}

export async function createFieldDefAction(fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const input = parseFieldDefForm(fd);

  if (!(FIELD_TYPES as readonly string[]).includes(input.fieldType)) return { ok: false, error: "Unknown field type." };

  try {
    const def = await createFieldDef(db, input, me.id);
    await logAudit(db, {
      actorId: me.id,
      action: "field_def.created",
      entityType: "field_def",
      entityId: def.id,
      summary: `Added custom field "${input.label}" (${input.entityTypes.join(", ")})`,
    });
    revalidatePath("/admin/fields");
    return { ok: true, message: `Added field "${input.label}".` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to add field." };
  }
}

export async function updateFieldDefAction(id: string, fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const input = parseFieldDefForm(fd);

  if (!(FIELD_TYPES as readonly string[]).includes(input.fieldType)) return { ok: false, error: "Unknown field type." };

  try {
    await updateFieldDef(db, id, input);
    await logAudit(db, {
      actorId: me.id,
      action: "field_def.updated",
      entityType: "field_def",
      entityId: id,
      summary: `Edited custom field "${input.label}" (${input.entityTypes.join(", ")})`,
    });
    revalidatePath("/admin/fields");
    return { ok: true, message: `Updated field "${input.label}".` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to update field." };
  }
}

export async function deleteFieldDefAction(id: string): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  await deleteFieldDef(db, id);
  await logAudit(db, { actorId: me.id, action: "field_def.deleted", entityType: "field_def", entityId: id, summary: "Deleted a custom field" });
  revalidatePath("/admin/fields");
  return { ok: true, message: "Field deleted." };
}

function revalidateLeadStatusConsumers() {
  revalidatePath("/admin/pipeline");
  revalidatePath("/o/leads");
  revalidatePath("/o");
}

export async function createLeadStatusAction(fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const label = String(fd.get("label") ?? "").trim();
  const color = String(fd.get("color") ?? "").trim() || null;
  try {
    const created = await createLeadStatus(db, { label, color });
    await logAudit(db, { actorId: me.id, action: "lead_status.created", entityType: "lead_status", entityId: created.id, summary: `Added lead status "${created.label}"` });
    revalidateLeadStatusConsumers();
    return { ok: true, message: `Added "${created.label}".` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to add status." };
  }
}

export async function updateLeadStatusAction(id: string, fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const label = String(fd.get("label") ?? "").trim();
  const color = String(fd.get("color") ?? "").trim() || null;
  try {
    await updateLeadStatus(db, id, { label, color });
    await logAudit(db, { actorId: me.id, action: "lead_status.updated", entityType: "lead_status", entityId: id, summary: `Edited lead status "${label}"` });
    revalidateLeadStatusConsumers();
    return { ok: true, message: `Updated "${label}".` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to update status." };
  }
}

export async function deleteLeadStatusAction(id: string): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  try {
    await deleteLeadStatus(db, id);
    await logAudit(db, { actorId: me.id, action: "lead_status.deleted", entityType: "lead_status", entityId: id, summary: "Deleted a lead status" });
    revalidateLeadStatusConsumers();
    return { ok: true, message: "Status deleted." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to delete status." };
  }
}

export async function reorderLeadStatusesAction(orderedIds: string[]): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  await reorderLeadStatuses(db, orderedIds);
  await logAudit(db, { actorId: me.id, action: "lead_status.reordered", entityType: "lead_status", entityId: null, summary: "Reordered lead statuses" });
  revalidateLeadStatusConsumers();
  return { ok: true };
}

// M159 — opportunity-stage admin CRUD, same shape as the lead-status actions above.
function revalidateOpportunityStageConsumers() {
  revalidatePath("/admin/pipeline");
  revalidatePath("/d/opportunities");
  revalidatePath("/d");
}

function parseProbability(fd: FormData): number | null {
  const raw = String(fd.get("probability") ?? "").trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
}

export async function createOpportunityStageAction(fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const label = String(fd.get("label") ?? "").trim();
  const color = String(fd.get("color") ?? "").trim() || null;
  const probability = parseProbability(fd);
  try {
    const created = await createOpportunityStage(db, { label, color, probability });
    await logAudit(db, { actorId: me.id, action: "opportunity_stage.created", entityType: "opportunity_stage", entityId: created.id, summary: `Added opportunity stage "${created.label}"` });
    revalidateOpportunityStageConsumers();
    return { ok: true, message: `Added "${created.label}".` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to add stage." };
  }
}

export async function updateOpportunityStageAction(id: string, fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const label = String(fd.get("label") ?? "").trim();
  const color = String(fd.get("color") ?? "").trim() || null;
  const probability = parseProbability(fd);
  try {
    await updateOpportunityStage(db, id, { label, color, probability });
    await logAudit(db, { actorId: me.id, action: "opportunity_stage.updated", entityType: "opportunity_stage", entityId: id, summary: `Edited opportunity stage "${label}"` });
    revalidateOpportunityStageConsumers();
    return { ok: true, message: `Updated "${label}".` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to update stage." };
  }
}

export async function deleteOpportunityStageAction(id: string): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  try {
    await deleteOpportunityStage(db, id);
    await logAudit(db, { actorId: me.id, action: "opportunity_stage.deleted", entityType: "opportunity_stage", entityId: id, summary: "Deleted an opportunity stage" });
    revalidateOpportunityStageConsumers();
    return { ok: true, message: "Stage deleted." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to delete stage." };
  }
}

export async function reorderOpportunityStagesAction(orderedIds: string[]): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  await reorderOpportunityStages(db, orderedIds);
  await logAudit(db, { actorId: me.id, action: "opportunity_stage.reordered", entityType: "opportunity_stage", entityId: null, summary: "Reordered opportunity stages" });
  revalidateOpportunityStageConsumers();
  return { ok: true };
}

function revalidateDisqualifyReasonConsumers() {
  revalidatePath("/admin/pipeline");
  revalidatePath("/admin/workflows");
  revalidatePath("/o/leads");
}

export async function createDisqualifyReasonAction(fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const category = String(fd.get("category") ?? "").trim();
  const reason = String(fd.get("reason") ?? "").trim();
  try {
    const created = await createDisqualifyReason(db, { category, reason });
    await logAudit(db, { actorId: me.id, action: "disqualify_reason.created", entityType: "disqualify_reason", entityId: created.id, summary: `Added disqualify reason "${created.reason}" under "${created.category}"` });
    revalidateDisqualifyReasonConsumers();
    return { ok: true, message: `Added "${created.reason}".` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to add reason." };
  }
}

export async function updateDisqualifyReasonAction(id: string, fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const reason = String(fd.get("reason") ?? "").trim();
  try {
    await updateDisqualifyReason(db, id, { reason });
    await logAudit(db, { actorId: me.id, action: "disqualify_reason.updated", entityType: "disqualify_reason", entityId: id, summary: `Renamed a disqualify reason to "${reason}"` });
    revalidateDisqualifyReasonConsumers();
    return { ok: true, message: `Updated "${reason}".` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to update reason." };
  }
}

export async function deleteDisqualifyReasonAction(id: string): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  try {
    await deleteDisqualifyReason(db, id);
    await logAudit(db, { actorId: me.id, action: "disqualify_reason.deleted", entityType: "disqualify_reason", entityId: id, summary: "Deleted a disqualify reason" });
    revalidateDisqualifyReasonConsumers();
    return { ok: true, message: "Reason deleted." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to delete reason." };
  }
}

export async function renameDisqualifyCategoryAction(oldCategory: string, fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const newCategory = String(fd.get("category") ?? "").trim();
  try {
    await renameDisqualifyCategory(db, oldCategory, newCategory);
    await logAudit(db, { actorId: me.id, action: "disqualify_reason.category_renamed", entityType: "disqualify_reason", entityId: null, summary: `Renamed disqualify category "${oldCategory}" to "${newCategory}"` });
    revalidateDisqualifyReasonConsumers();
    return { ok: true, message: `Renamed to "${newCategory}".` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to rename category." };
  }
}

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const num = (fd: FormData, k: string): number | null => {
  const v = str(fd, k);
  return v ? Number(v) : null;
};

/** Product-catalog creation — moved here from Deals (M44); was previously reachable by any
 *  Manager+ from /d/products, now Admin-only, matching every other catalog/schema change
 *  (Fields, Users) already living in this console. */
export async function createProductAction(fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const sku = str(fd, "sku");
  const name = str(fd, "name");
  if (!sku) return { ok: false, error: "SKU is required." };
  if (!name) return { ok: false, error: "Product name is required." };
  try {
    const db = getDb();
    const { id } = await createProductRecord(db, {
      sku, name, listPrice: num(fd, "listPrice"), productLine: str(fd, "productLine"),
      unit: str(fd, "unit"), billingFrequency: str(fd, "billingFrequency"), active: str(fd, "active") !== "Retired",
    }, me.id);
    await logAudit(db, { actorId: me.id, action: "product.created", entityType: "product", entityId: id, summary: `Added product ${sku}` });
    revalidatePath("/admin/products");
    revalidatePath("/d/products");
    return { ok: true, message: `Added ${sku}.` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to add product." };
  }
}

export async function updateProductAction(id: string, fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const sku = str(fd, "sku");
  const name = str(fd, "name");
  if (!sku) return { ok: false, error: "SKU is required." };
  if (!name) return { ok: false, error: "Product name is required." };
  try {
    const db = getDb();
    await updateProductRecord(db, id, {
      sku, name, listPrice: num(fd, "listPrice"), productLine: str(fd, "productLine"),
      unit: str(fd, "unit"), billingFrequency: str(fd, "billingFrequency"), active: str(fd, "active") !== "Retired",
    });
    await logAudit(db, { actorId: me.id, action: "product.updated", entityType: "product", entityId: id, summary: `Edited product ${sku}` });
    revalidatePath("/admin/products");
    revalidatePath("/d/products");
    return { ok: true, message: `Updated ${sku}.` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to update product." };
  }
}

/** Toggling "active" from the list view (no form) — same shape as toggleWorkflowRuleAction. */
export async function toggleProductActiveAction(id: string, active: boolean): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  try {
    await updateProductRecord(db, id, { active });
    await logAudit(db, { actorId: me.id, action: "product.updated", entityType: "product", entityId: id, summary: active ? "Reactivated a product" : "Retired a product" });
    revalidatePath("/admin/products");
    revalidatePath("/d/products");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to update product." };
  }
}

function parseWorkflowRuleForm(fd: FormData) {
  const triggerType = String(fd.get("triggerType") ?? "status_reached");
  const triggerConfig = triggerType === "no_activity" ? { days: Number(fd.get("triggerDays") ?? 0) || 0 } : null;
  const actionType = String(fd.get("actionType") ?? "notify_owner");
  // Draft config only — createWorkflowRule/updateWorkflowRule's own sanitizeActionConfig is the
  // real server-side validation (checks the field key against real field defs, coerces the raw
  // string value to that field's actual type), same relationship every other admin form here has
  // to its write-layer validator.
  const actionConfig =
    actionType === "create_task"
      ? { dueInDays: Number(fd.get("actionDueInDays") ?? 0) || 0 }
      : actionType === "update_field"
        ? { key: String(fd.get("actionFieldKey") ?? "").trim(), value: String(fd.get("actionFieldValue") ?? "") }
        : actionType === "set_status"
          ? { status: String(fd.get("actionStatus") ?? "").trim() }
          : actionType === "disqualify"
            ? { category: String(fd.get("actionDisqualifyCategory") ?? "").trim(), reason: String(fd.get("actionDisqualifyReason") ?? "").trim() }
            : null;

  // M133 — ConditionTreeEditor posts the whole tree as one JSON blob, same pattern as
  // FieldsAdmin's Dynamic Logic (parseFieldDefForm's own dynamicLogic parsing). Parsed leniently;
  // createWorkflowRule/updateWorkflowRule's sanitizeConditions is the real validation.
  const conditionsRaw = String(fd.get("conditions") ?? "").trim();
  let conditions: unknown = null;
  if (conditionsRaw) {
    try {
      conditions = JSON.parse(conditionsRaw);
    } catch {
      conditions = null;
    }
  }

  return {
    name: String(fd.get("name") ?? "").trim(),
    entityType: String(fd.get("entityType") ?? "lead") as WorkflowRuleEntityType,
    toStatus: String(fd.get("toStatus") ?? "").trim(),
    message: String(fd.get("message") ?? "").trim(),
    enabled: fd.get("enabled") != null,
    triggerType,
    triggerConfig,
    actionType,
    actionConfig,
    conditions,
  };
}

export async function createWorkflowRuleAction(fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const input = parseWorkflowRuleForm(fd);
  try {
    const rule = await createWorkflowRule(db, input, me.id);
    await logAudit(db, { actorId: me.id, action: "workflow_rule.created", entityType: "workflow_rule", entityId: rule.id, summary: `Added workflow rule "${input.name}"` });
    revalidatePath("/admin/workflows");
    return { ok: true, message: `Added rule "${input.name}".` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to add rule." };
  }
}

export async function updateWorkflowRuleAction(id: string, fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const input = parseWorkflowRuleForm(fd);
  try {
    await updateWorkflowRule(db, id, input);
    await logAudit(db, { actorId: me.id, action: "workflow_rule.updated", entityType: "workflow_rule", entityId: id, summary: `Edited workflow rule "${input.name}"` });
    revalidatePath("/admin/workflows");
    return { ok: true, message: `Updated rule "${input.name}".` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to update rule." };
  }
}

/** Toggling "enabled" from the list view (no form) — same update path, just the one field. */
export async function toggleWorkflowRuleAction(id: string, enabled: boolean): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  try {
    await updateWorkflowRule(db, id, { enabled });
    await logAudit(db, { actorId: me.id, action: "workflow_rule.toggled", entityType: "workflow_rule", entityId: id, summary: `${enabled ? "Enabled" : "Disabled"} a workflow rule` });
    revalidatePath("/admin/workflows");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to update rule." };
  }
}

export async function deleteWorkflowRuleAction(id: string): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  await deleteWorkflowRule(db, id);
  await logAudit(db, { actorId: me.id, action: "workflow_rule.deleted", entityType: "workflow_rule", entityId: id, summary: "Deleted a workflow rule" });
  revalidatePath("/admin/workflows");
  return { ok: true, message: "Rule deleted." };
}

function parseValidationRuleForm(fd: FormData) {
  // Same lenient-parse/real-validation split as parseWorkflowRuleForm above — ConditionTreeEditor
  // posts the whole tree as one JSON blob; createValidationRule/updateValidationRule's own
  // sanitizeConditions is the real server-side source of truth.
  const conditionsRaw = String(fd.get("conditions") ?? "").trim();
  let conditions: unknown = null;
  if (conditionsRaw) {
    try {
      conditions = JSON.parse(conditionsRaw);
    } catch {
      conditions = null;
    }
  }
  return {
    name: String(fd.get("name") ?? "").trim(),
    entityType: String(fd.get("entityType") ?? "lead") as ValidationRuleEntityType,
    conditions,
    message: String(fd.get("message") ?? "").trim(),
    enabled: fd.get("enabled") != null,
  };
}

/* ---- M172: approval processes (Admin → Approvals) ---- */

function parseApprovalProcessForm(fd: FormData) {
  const raw = String(fd.get("conditions") ?? "").trim();
  let conditions: ConditionGroup | null = null;
  if (raw) {
    // Same tolerance the other condition-tree forms have: a malformed tree normalises to null
    // rather than 500-ing the save. createApprovalProcess then rejects it if nothing else gates.
    try { conditions = JSON.parse(raw) as ConditionGroup; } catch { conditions = null; }
  }
  return {
    name: String(fd.get("name") ?? "").trim(),
    toStageRole: String(fd.get("toStageRole") ?? "").trim() || null,
    conditions,
  };
}

export async function createApprovalProcessAction(fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const input = parseApprovalProcessForm(fd);
  try {
    const p = await createApprovalProcess(db, { ...input, createdBy: me.id });
    await logAudit(db, { actorId: me.id, action: "approval_process.created", entityType: "approval_process", entityId: p.id, summary: `Added approval process "${input.name}"` });
    revalidatePath("/admin/approvals");
    return { ok: true, message: `Added "${input.name}".` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to add process." };
  }
}

export async function updateApprovalProcessAction(id: string, fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const input = parseApprovalProcessForm(fd);
  try {
    await updateApprovalProcess(db, id, input);
    await logAudit(db, { actorId: me.id, action: "approval_process.updated", entityType: "approval_process", entityId: id, summary: `Updated approval process "${input.name}"` });
    revalidatePath("/admin/approvals");
    return { ok: true, message: "Saved." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to save." };
  }
}

export async function toggleApprovalProcessAction(id: string, enabled: boolean): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  try {
    const [existing] = await db.select().from(approvalProcesses).where(eq(approvalProcesses.id, id)).limit(1);
    if (!existing) return { ok: false, error: "Process not found." };
    await updateApprovalProcess(db, id, {
      name: existing.name,
      toStageRole: existing.toStageRole,
      conditions: existing.conditions as ConditionGroup | null,
      enabled,
    });
    await logAudit(db, { actorId: me.id, action: enabled ? "approval_process.enabled" : "approval_process.disabled", entityType: "approval_process", entityId: id, summary: `${enabled ? "Enabled" : "Disabled"} "${existing.name}"` });
    revalidatePath("/admin/approvals");
    return { ok: true, message: enabled ? "Enabled." : "Disabled." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed." };
  }
}

export async function deleteApprovalProcessAction(id: string): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  try {
    await deleteApprovalProcess(db, id);
    await logAudit(db, { actorId: me.id, action: "approval_process.deleted", entityType: "approval_process", entityId: id, summary: "Deleted an approval process" });
    revalidatePath("/admin/approvals");
    return { ok: true, message: "Deleted. Decisions already made stay on their records." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to delete." };
  }
}

export async function createValidationRuleAction(fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const input = parseValidationRuleForm(fd);
  try {
    const rule = await createValidationRule(db, input, me.id);
    await logAudit(db, { actorId: me.id, action: "validation_rule.created", entityType: "validation_rule", entityId: rule.id, summary: `Added validation rule "${input.name}"` });
    revalidatePath("/admin/validation");
    return { ok: true, message: `Added rule "${input.name}".` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to add rule." };
  }
}

export async function updateValidationRuleAction(id: string, fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const input = parseValidationRuleForm(fd);
  try {
    await updateValidationRule(db, id, input);
    await logAudit(db, { actorId: me.id, action: "validation_rule.updated", entityType: "validation_rule", entityId: id, summary: `Edited validation rule "${input.name}"` });
    revalidatePath("/admin/validation");
    return { ok: true, message: `Updated rule "${input.name}".` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to update rule." };
  }
}

/** Toggling "enabled" from the list view (no form) — same update path, just the one field. */
export async function toggleValidationRuleAction(id: string, enabled: boolean): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  try {
    await updateValidationRule(db, id, { enabled });
    await logAudit(db, { actorId: me.id, action: "validation_rule.toggled", entityType: "validation_rule", entityId: id, summary: `${enabled ? "Enabled" : "Disabled"} a validation rule` });
    revalidatePath("/admin/validation");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to update rule." };
  }
}

export async function deleteValidationRuleAction(id: string): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  await deleteValidationRule(db, id);
  await logAudit(db, { actorId: me.id, action: "validation_rule.deleted", entityType: "validation_rule", entityId: id, summary: "Deleted a validation rule" });
  revalidatePath("/admin/validation");
  return { ok: true, message: "Rule deleted." };
}

function revalidateLeadSourceConsumers() {
  revalidatePath("/admin/sources");
  revalidatePath("/o/leads");
  revalidatePath("/d/opportunities");
  revalidatePath("/d");
}

export async function createLeadSourceAction(fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const label = String(fd.get("label") ?? "").trim();
  try {
    const created = await createLeadSource(db, { label });
    await logAudit(db, { actorId: me.id, action: "lead_source.created", entityType: "lead_source", entityId: created.id, summary: `Added source "${created.label}"` });
    revalidateLeadSourceConsumers();
    return { ok: true, message: `Added "${created.label}".` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to add source." };
  }
}

export async function updateLeadSourceAction(id: string, fd: FormData): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const label = String(fd.get("label") ?? "").trim();
  try {
    await updateLeadSource(db, id, { label });
    await logAudit(db, { actorId: me.id, action: "lead_source.updated", entityType: "lead_source", entityId: id, summary: `Renamed a source to "${label}"` });
    revalidateLeadSourceConsumers();
    return { ok: true, message: `Updated "${label}".` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to update source." };
  }
}

export async function deleteLeadSourceAction(id: string): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  try {
    await deleteLeadSource(db, id);
    await logAudit(db, { actorId: me.id, action: "lead_source.deleted", entityType: "lead_source", entityId: id, summary: "Deleted a source" });
    revalidateLeadSourceConsumers();
    return { ok: true, message: "Source deleted." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to delete source." };
  }
}

export async function reorderLeadSourcesAction(orderedIds: string[]): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  await reorderLeadSources(db, orderedIds);
  await logAudit(db, { actorId: me.id, action: "lead_source.reordered", entityType: "lead_source", entityId: null, summary: "Reordered sources" });
  revalidateLeadSourceConsumers();
  return { ok: true };
}

export type CreateTokenResult = { ok: true; token: string; message?: string } | { ok: false; error: string };

/** Returns the real token in plaintext exactly once — the client component is responsible for
 *  showing it in a copyable box and warning it won't be shown again (only its hash is stored). */
export async function createWebhookTokenAction(fd: FormData): Promise<CreateTokenResult> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  try {
    const { id, token } = await createWebhookToken(db, { name: String(fd.get("name") ?? "").trim(), sourceLabel: String(fd.get("sourceLabel") ?? "").trim() }, me.id);
    await logAudit(db, { actorId: me.id, action: "webhook_token.created", entityType: "webhook_token", entityId: id, summary: `Issued a web-to-lead webhook token` });
    revalidatePath("/admin/integrations/webhooks");
    return { ok: true, token };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to create token." };
  }
}

export async function revokeWebhookTokenAction(id: string): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  await revokeWebhookToken(db, id);
  await logAudit(db, { actorId: me.id, action: "webhook_token.revoked", entityType: "webhook_token", entityId: id, summary: "Revoked a web-to-lead webhook token" });
  revalidatePath("/admin/integrations/webhooks");
  return { ok: true, message: "Token revoked." };
}

export async function reactivateWebhookTokenAction(id: string): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  await reactivateWebhookToken(db, id);
  await logAudit(db, { actorId: me.id, action: "webhook_token.reactivated", entityType: "webhook_token", entityId: id, summary: "Reactivated a web-to-lead webhook token" });
  revalidatePath("/admin/integrations/webhooks");
  return { ok: true, message: "Token reactivated." };
}

export async function deleteWebhookTokenAction(id: string): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  await deleteWebhookToken(db, id);
  await logAudit(db, { actorId: me.id, action: "webhook_token.deleted", entityType: "webhook_token", entityId: id, summary: "Deleted a web-to-lead webhook token" });
  revalidatePath("/admin/integrations/webhooks");
  return { ok: true, message: "Token deleted." };
}

/** Returns the real key in plaintext exactly once, like createWebhookTokenAction. */
export async function createMcpKeyAction(fd: FormData): Promise<CreateTokenResult> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  try {
    const scope = String(fd.get("scope") ?? "") as McpScope;
    if (!MCP_SCOPES.includes(scope)) return { ok: false, error: "Choose read or write." };
    const { id, key } = await createMcpKey(db, { name: String(fd.get("name") ?? ""), userEmail: String(fd.get("userEmail") ?? ""), scope }, me.id);
    await logAudit(db, { actorId: me.id, action: "mcp_key.created", entityType: "mcp_key", entityId: id, summary: `Issued a ${scope} MCP agent key` });
    revalidatePath("/admin/agents");
    return { ok: true, token: key };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to create key." };
  }
}

async function setMcpKey(id: string, fn: typeof revokeMcpKey, action: string, message: string): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  await fn(db, id);
  await logAudit(db, { actorId: me.id, action, entityType: "mcp_key", entityId: id, summary: message });
  revalidatePath("/admin/agents");
  return { ok: true, message };
}
export async function revokeMcpKeyAction(id: string): Promise<Result> {
  return setMcpKey(id, revokeMcpKey, "mcp_key.revoked", "Key revoked.");
}
export async function reactivateMcpKeyAction(id: string): Promise<Result> {
  return setMcpKey(id, reactivateMcpKey, "mcp_key.reactivated", "Key reactivated.");
}
export async function deleteMcpKeyAction(id: string): Promise<Result> {
  return setMcpKey(id, deleteMcpKey, "mcp_key.deleted", "Key deleted.");
}

export async function mergeLeadDuplicatesAction(keepId: string, mergeIds: string[]): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  if (!keepId || !mergeIds.length) return { ok: false, error: "Pick which record to keep." };

  const db = getDb();
  await mergeLeadRecords(db, keepId, mergeIds);
  await logAudit(db, { actorId: me.id, action: "lead.merged", entityType: "lead", entityId: keepId, summary: `Merged ${mergeIds.length} duplicate lead(s) into this one`, meta: { mergeIds } });
  revalidatePath("/admin/duplicates");
  return { ok: true, message: "Leads merged." };
}

export async function mergeContactDuplicatesAction(keepId: string, mergeIds: string[]): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  if (!keepId || !mergeIds.length) return { ok: false, error: "Pick which record to keep." };

  const db = getDb();
  await mergeContactRecords(db, keepId, mergeIds);
  await logAudit(db, { actorId: me.id, action: "contact.merged", entityType: "contact", entityId: keepId, summary: `Merged ${mergeIds.length} duplicate contact(s) into this one`, meta: { mergeIds } });
  revalidatePath("/admin/duplicates");
  return { ok: true, message: "Contacts merged." };
}

/** Self-service password change — any signed-in user, verifying their current password. */
export async function changeMyPassword(fd: FormData): Promise<Result> {
  const me = await getCurrentUser();
  if (!me || me.demo) return { ok: false, error: "Not available in demo mode." };
  const guard = needDb();
  if (guard) return guard;

  const current = String(fd.get("current") ?? "");
  const next = String(fd.get("next") ?? "");
  if (next.length < 8) return { ok: false, error: "New password must be at least 8 characters." };

  const db = getDb();
  const ok = await verifyCredentials(db, me.email, current);
  if (!ok) return { ok: false, error: "Current password is incorrect." };
  await updatePassword(db, me.id, next);
  return { ok: true, message: "Password changed." };
}

/** Admin console -> Notifications — org-wide defaults, mirrors currency/fiscal-year's
 *  admin-only, apply-immediately shape but lives under /admin (not /o/settings) since it's a
 *  dedicated console page, not a single Preferences row. Per-user overrides are a separate,
 *  non-admin-gated action (setMyNotificationPrefsAction, app/o/settings/actions.ts). */
export async function setNotificationDefaultsAction(defaults: NotificationPrefsMap): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  try {
    await setNotificationDefaults(db, defaults, me.id);
    await logAudit(db, { actorId: me.id, action: "org_settings.notification_defaults_changed", entityType: "org_settings", entityId: "notification_defaults", summary: "Changed workspace notification defaults" });
    revalidatePath("/admin/notifications");
    return { ok: true, message: "Notification defaults updated." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to update notification defaults." };
  }
}

/** Audit log "Load more" (M164) — AuditLog.tsx's initial page is the plain server-rendered
 *  `listAuditLog(getDb(), { limit: 60 })` in app/admin/page.tsx; this powers every subsequent
 *  page from client state. Fetches one extra row past the page size purely to answer "is there
 *  another page", then trims it back off — cheaper than a separate COUNT query. */
export async function loadMoreAuditLogAction(offset: number): Promise<{ rows: AuditRow[]; hasMore: boolean }> {
  await requireAdmin();
  const db = getDb();
  const pageSize = 60;
  const rows = await listAuditLog(db, { limit: pageSize + 1, offset });
  return { rows: rows.slice(0, pageSize), hasMore: rows.length > pageSize };
}

/* ---- outbound webhooks (Admin → Integrations → Webhooks → Outbound) ---- */

export type CreateOutboundResult = { ok: true; secret: string } | { ok: false; error: string };

/** Returns the signing secret so the client can show it once in a copyable box. Unlike a
 *  web-to-lead token this one IS retrievable afterwards (it has to be — the server signs with
 *  it), but surfacing it at creation time saves a round trip to go find it. */
export async function createOutboundWebhookAction(fd: FormData): Promise<CreateOutboundResult> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  try {
    const { id, secret } = await createOutboundWebhook(
      db,
      {
        name: String(fd.get("name") ?? "").trim(),
        targetUrl: String(fd.get("targetUrl") ?? "").trim(),
        events: fd.getAll("events").map(String).filter((e) => EVENT_NAMES.includes(e)),
      },
      me.id
    );
    await logAudit(db, { actorId: me.id, action: "outbound_webhook.created", entityType: "outbound_webhook", entityId: id, summary: "Added an outbound webhook" });
    revalidatePath("/admin/integrations/webhooks");
    return { ok: true, secret };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to add webhook." };
  }
}

export async function setOutboundWebhookActiveAction(id: string, active: boolean): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  await updateOutboundWebhook(db, id, { active });
  await logAudit(db, { actorId: me.id, action: active ? "outbound_webhook.enabled" : "outbound_webhook.disabled", entityType: "outbound_webhook", entityId: id, summary: active ? "Enabled an outbound webhook" : "Paused an outbound webhook" });
  revalidatePath("/admin/integrations/webhooks");
  return { ok: true, message: active ? "Webhook enabled." : "Webhook paused." };
}

export async function deleteOutboundWebhookAction(id: string): Promise<Result> {
  const me = await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  await deleteOutboundWebhook(db, id);
  await logAudit(db, { actorId: me.id, action: "outbound_webhook.deleted", entityType: "outbound_webhook", entityId: id, summary: "Deleted an outbound webhook" });
  revalidatePath("/admin/integrations/webhooks");
  return { ok: true, message: "Webhook deleted." };
}

/** Sends a real `lead.updated` for the most recent lead to every matching subscription, so the
 *  admin can confirm the receiver is wired up without waiting for someone to edit a record.
 *  Deliberately a real record and a real event name, not a synthetic "ping" payload — a test
 *  that doesn't exercise the same shape the receiver will actually get proves very little. */
export async function testOutboundWebhookAction(): Promise<Result> {
  await requireAdmin();
  const guard = needDb();
  if (guard) return guard;
  const db = getDb();
  const [lead] = await db.select({ id: leads.id }).from(leads).orderBy(desc(leads.createdAt)).limit(1);
  if (!lead) return { ok: false, error: "No leads on file to send as a test payload." };
  await emitWebhook(db, "lead", "updated", lead.id);
  revalidatePath("/admin/integrations/webhooks");
  return { ok: true, message: "Test delivery sent — see the last-delivery column." };
}

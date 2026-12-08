/* Role predicates — pure functions, the single source of truth for "who can do what".
   Keep authorization decisions here (not scattered across pages) so the admin console and
   server actions all agree. Ordering: Read-only < Member < Manager < Admin. */
import type { Role } from "./config";

const RANK: Record<Role, number> = { "Read-only": 0, Member: 1, Manager: 2, Admin: 3 };

/** True when `role` is at least as privileged as `min`. */
export function atLeast(role: Role, min: Role): boolean {
  return (RANK[role] ?? -1) >= RANK[min];
}

/** Can create/edit records they own (Member and up). Read-only users cannot mutate. */
export function canWrite(role: Role): boolean {
  return atLeast(role, "Member");
}

/** Can edit records that belong to someone else (Manager and Admin). */
export function canEditAny(role: Role): boolean {
  return atLeast(role, "Manager");
}

/** May the user edit a record with this owner? Owner, or a Manager/Admin. Ownerless records
    (e.g. catalog/config) pass ownership here and are gated separately with `canEditAny`. */
export function canEditRecord(role: Role, userId: string, ownerId: string | null): boolean {
  if (ownerId == null) return true;
  return userId === ownerId || canEditAny(role);
}

/** Admin-only surfaces: user management, connections, config, conversion rules. */
export function isAdmin(role: Role): boolean {
  return role === "Admin";
}

/** A record with `createdBy === null` had no real signed-in actor behind its creation — a lemlist
 *  webhook, a dialer sync, a CSV import run outside a session. Everyone but an Admin is locked out
 *  of editing it through the inline per-card editors (components/crm/EditableCard.tsx) — this is
 *  the one server-side gate every kept full-form action and every new per-bubble action must call
 *  before writing, not just a client-side "hide the pencil" (see EditableCard's own doc comment).
 *  Legacy rows that are null only because createdBy tracking predates them fall into this too —
 *  an accepted tradeoff, with this Admin bypass as the escape hatch. */
export function isSystemLocked(createdBy: string | null, role: Role): boolean {
  return createdBy === null && !isAdmin(role);
}

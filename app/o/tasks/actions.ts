"use server";
import { revalidatePath } from "next/cache";
import { hasDb, getDb } from "@/lib/db/client";
import { createTaskRecord, setTaskDone } from "@/lib/db/tasks-write";
import { getCurrentUser } from "@/lib/auth/dal";
import { canWrite } from "@/lib/auth/rbac";

export type ActionResult = { ok: true } | { ok: false; error: string };

export async function createTask(fd: FormData): Promise<ActionResult> {
  const title = String(fd.get("title") ?? "").trim();
  if (!title) return { ok: false, error: "Title is required." };
  if (!hasDb()) return { ok: false, error: "Connect a Postgres database (set DATABASE_URL) to save tasks." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot create tasks." };
  const dueRaw = String(fd.get("dueAt") ?? "").trim();
  try {
    await createTaskRecord(
      getDb(),
      { title, dueAt: dueRaw ? new Date(dueRaw) : null, ownerId: u.id },
      u.id
    );
    revalidatePath("/o/tasks");
    revalidatePath("/o");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to create task." };
  }
}

export async function completeTask(id: string, done: boolean): Promise<ActionResult> {
  if (!hasDb()) return { ok: false, error: "Connect a database to update tasks." };
  const u = await getCurrentUser().catch(() => null);
  if (!u) return { ok: false, error: "Not signed in." };
  if (!canWrite(u.role)) return { ok: false, error: "Read-only users cannot update tasks." };
  try {
    await setTaskDone(getDb(), id, done);
    revalidatePath("/o/tasks");
    revalidatePath("/o");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to update task." };
  }
}

"use server";
/* Auth server actions: password login + logout. Google login is a GET redirect flow
   (app/api/auth/google/*), not an action, because it bounces through Google. */
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db/client";
import { authEnabled, type Role } from "@/lib/auth/config";
import { verifyCredentials, touchLastLogin } from "@/lib/auth/users";
import { createSession, destroySession } from "@/lib/auth/session";

export type LoginState = { error?: string } | undefined;

export async function loginWithPassword(
  _prev: LoginState,
  formData: FormData
): Promise<LoginState> {
  if (!authEnabled()) {
    return { error: "Auth is not configured on this deployment (needs a database + SESSION_SECRET)." };
  }
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (!email || !password) return { error: "Enter your email and password." };

  const user = await verifyCredentials(getDb(), email, password);
  if (!user) return { error: "Invalid email or password." };

  await createSession({ sub: user.id, email: user.email, name: user.name, role: user.role as Role });
  await touchLastLogin(getDb(), user.id);
  redirect("/login/welcome");
}

export async function logout(): Promise<void> {
  await destroySession();
  redirect("/login");
}

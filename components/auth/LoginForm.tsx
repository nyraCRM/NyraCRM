"use client";
import { useActionState } from "react";
import { loginWithPassword, type LoginState } from "@/app/login/actions";

export default function LoginForm({
  googleEnabled,
  initialError,
}: {
  googleEnabled: boolean;
  initialError?: string;
}) {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginWithPassword, undefined);
  const error = state?.error ?? initialError;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <form action={action} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="field full">
          <label htmlFor="email">Work email</label>
          <input id="email" name="email" type="email" autoComplete="email" placeholder="you@company.com" required />
        </div>
        <div className="field full">
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete="current-password" placeholder="••••••••" required />
        </div>

        {error && (
          <div
            role="alert"
            style={{
              fontSize: 12,
              color: "var(--red)",
              background: "color-mix(in srgb, var(--red) 10%, transparent)",
              border: "1px solid color-mix(in srgb, var(--red) 30%, transparent)",
              borderRadius: "var(--r-md)",
              padding: "8px 11px",
            }}
          >
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={pending}
          style={{
            marginTop: 2,
            padding: "10px 14px",
            borderRadius: "var(--r-md)",
            border: "none",
            background: "var(--p)",
            color: "#fff",
            fontWeight: 600,
            fontSize: 13,
            cursor: pending ? "default" : "pointer",
            opacity: pending ? 0.7 : 1,
          }}
        >
          {pending ? "Signing in…" : "Sign in"}
        </button>
      </form>

      {
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 10, color: "var(--t40)", fontSize: 11 }}>
            <span style={{ flex: 1, height: 1, background: "var(--border)" }} />
            or
            <span style={{ flex: 1, height: 1, background: "var(--border)" }} />
          </div>
          <a
            href={googleEnabled ? "/api/auth/google" : "/login?error=google"}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 9,
              padding: "10px 14px",
              borderRadius: "var(--r-md)",
              border: "1px solid var(--border)",
              background: "var(--card)",
              color: "var(--text)",
              fontWeight: 600,
              fontSize: 13,
              textDecoration: "none",
            }}
          >
            Continue with Google
          </a>
          {!googleEnabled && <div style={{ fontSize: 12, color: "var(--t55)", textAlign: "center" }}>Google sign-in requires setup by your workspace admin.</div>}
        </>
      }
    </div>
  );
}

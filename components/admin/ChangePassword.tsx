"use client";
import { useActionState } from "react";
import { changeMyPassword } from "@/app/admin/actions";

type State = { ok: boolean; message?: string; error?: string } | null;

export default function ChangePassword() {
  const [state, action, pending] = useActionState<State, FormData>(async (_prev, fd) => {
    return changeMyPassword(fd);
  }, null);

  return (
    <div className="card">
      <div className="card-h">
        <h3>Your password</h3>
      </div>
      <form action={action} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12, padding: 18 }}>
        <div className="field">
          <label htmlFor="cur">Current password</label>
          <input id="cur" name="current" type="password" autoComplete="current-password" required />
        </div>
        <div className="field">
          <label htmlFor="nxt">New password</label>
          <input id="nxt" name="next" type="password" autoComplete="new-password" required minLength={8} placeholder="min 8 characters" />
        </div>
        <div className="field full" style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <button type="submit" className="pillbtn dark" disabled={pending}>
            {pending ? "Saving…" : "Change password"}
          </button>
          {state && (
            <span role="status" aria-live="polite" style={{ fontSize: 12, color: state.ok ? "var(--green)" : "var(--reddeep)" }}>
              {state.ok ? state.message ?? "Saved." : state.error}
            </span>
          )}
        </div>
      </form>
    </div>
  );
}

"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { Select } from "@/components/crm/Select";
import { ROLES } from "@/lib/auth/constants";
import { inviteUser, updateUserRole, updateUserActive, updateUserManager, resetUserPassword } from "@/app/admin/actions";

export type AdminUser = {
  id: string;
  name: string;
  email: string;
  role: (typeof ROLES)[number];
  active: boolean;
  managerId: string | null;
  lastLoginAt: string | null;
  hasPassword: boolean;
  hasGoogle: boolean;
};

// Rendered as the Select trigger's text color (see components/crm/Select.tsx) — --green/--t55 are
// the text-safe tokens here, not --mint (background/dot only, fails WCAG AA as text).
const roleTint: Record<string, string> = { Admin: "var(--p)", Manager: "var(--green)", Member: "var(--blue)", "Read-only": "var(--t55)" };

function fmt(iso: string | null) {
  if (!iso) return "Never";
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export default function UsersAdmin({ users, currentUserId }: { users: AdminUser[]; currentUserId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [resetId, setResetId] = useState<string | null>(null);
  // Text color must be the accessible-as-text partner; the background/border tint below keeps
  // using the brighter --mint/--red (fine at low opacity, that's not text).
  const msgTone = msg?.ok ? "var(--green)" : "var(--reddeep)";
  const msgTint = msg?.ok ? "var(--mint)" : "var(--red)";

  function run(fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) {
    start(async () => {
      const r = await fn();
      setMsg({ ok: r.ok, text: r.ok ? r.message ?? "Done." : r.error ?? "Failed." });
      if (r.ok) router.refresh();
    });
  }

  return (
    <div className="card">
      <div className="card-h">
        <h3>Team</h3>
        <div className="r">
          <span className="chip">{users.length} users</span>
          <button className="pillbtn dark" onClick={() => setInviteOpen((v) => !v)}>
            <Icon name="plus" />
            Invite user
          </button>
        </div>
      </div>

      {inviteOpen && (
        <InviteForm
          pending={pending}
          onSubmit={(fd) => run(async () => {
            const r = await inviteUser(fd);
            if (r.ok) setInviteOpen(false);
            return r;
          })}
        />
      )}

      {msg && (
        <div
          role="status"
          aria-live="polite"
          style={{
            margin: "0 18px",
            marginTop: 12,
            fontSize: 12,
            color: msgTone,
            background: `color-mix(in srgb, ${msgTint} 10%, transparent)`,
            border: `1px solid color-mix(in srgb, ${msgTint} 30%, transparent)`,
            borderRadius: "var(--r-md)",
            padding: "8px 11px",
          }}
        >
          {msg.text}
        </div>
      )}

      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              <th>User</th>
              <th>Role</th>
              <th>Reports to</th>
              <th>Sign-in</th>
              <th>Last login</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} style={{ opacity: u.active ? 1 : 0.5 }}>
                <td>
                  <div style={{ fontWeight: 600 }}>
                    {u.name} {u.id === currentUserId && <span style={{ color: "var(--t40)", fontWeight: 400 }}>(you)</span>}
                  </div>
                  <div style={{ color: "var(--t55)" }}>{u.email}</div>
                </td>
                <td>
                  <Select
                    value={u.role}
                    disabled={pending}
                    onChange={(v) => run(() => updateUserRole(u.id, v))}
                    style={{ fontSize: 12, fontWeight: 600, color: roleTint[u.role], borderRadius: "var(--r-sm)", padding: "4px 8px", width: "auto" }}
                    options={ROLES.map((r) => ({ value: r, label: r }))}
                  />
                </td>
                <td>
                  {/* Every other user is offered — a pick that would close a loop is rejected
                      server-side with a named reason (updateUserManager), rather than replicating
                      the hierarchy walk here just to grey out a handful of rows. */}
                  <Select
                    value={u.managerId ?? ""}
                    disabled={pending}
                    onChange={(v) => run(() => updateUserManager(u.id, v || null))}
                    style={{ fontSize: 12, color: u.managerId ? undefined : "var(--t40)", borderRadius: "var(--r-sm)", padding: "4px 8px", width: "auto" }}
                    options={[
                      { value: "", label: "— No manager" },
                      ...users.filter((o) => o.id !== u.id).map((o) => ({ value: o.id, label: o.name })),
                    ]}
                  />
                </td>
                <td style={{ color: "var(--t55)" }}>
                  {[u.hasPassword && "Password", u.hasGoogle && "Google"].filter(Boolean).join(" · ") || "—"}
                </td>
                <td style={{ color: "var(--t55)" }}>{fmt(u.lastLoginAt)}</td>
                <td>
                  <span style={{ fontSize: 11, color: u.active ? "var(--green)" : "var(--t40)" }}>
                    {u.active ? "Active" : "Deactivated"}
                  </span>
                </td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  {resetId === u.id ? (
                    <ResetPasswordForm
                      pending={pending}
                      onCancel={() => setResetId(null)}
                      onSubmit={(pw) =>
                        run(async () => {
                          const r = await resetUserPassword(u.id, pw);
                          if (r.ok) setResetId(null);
                          return r;
                        })
                      }
                    />
                  ) : (
                    <>
                      <button className="tab" disabled={pending} onClick={() => setResetId(u.id)}>
                        Reset password
                      </button>
                      {u.id !== currentUserId && (
                        <button className="tab" disabled={pending} onClick={() => run(() => updateUserActive(u.id, !u.active))}>
                          {u.active ? "Deactivate" : "Reactivate"}
                        </button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ResetPasswordForm({
  pending,
  onSubmit,
  onCancel,
}: {
  pending: boolean;
  onSubmit: (password: string) => void;
  onCancel: () => void;
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        onSubmit(String(fd.get("pw") ?? ""));
      }}
      style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
    >
      <input
        name="pw"
        type="password"
        placeholder="min 8 characters"
        required
        minLength={8}
        autoFocus
        autoComplete="new-password"
        style={{ width: 150 }}
      />
      <button type="submit" className="pillbtn dark" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </button>
      <button type="button" className="tab" disabled={pending} onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}

function InviteForm({ pending, onSubmit }: { pending: boolean; onSubmit: (fd: FormData) => void }) {
  return (
    <form
      action={onSubmit}
      style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12, padding: 18, borderBottom: "1px solid var(--hair)" }}
    >
      <div className="field">
        <label htmlFor="i-name">Name</label>
        <input id="i-name" name="name" placeholder="Jane Doe" required />
      </div>
      <div className="field">
        <label htmlFor="i-email">Work email</label>
        <input id="i-email" name="email" type="email" placeholder="jane@example.com" required />
      </div>
      <div className="field">
        <label htmlFor="i-role">Role</label>
        <Select id="i-role" name="role" defaultValue="Member" options={ROLES.map((r) => ({ value: r, label: r }))} />
      </div>
      <div className="field">
        <label htmlFor="i-pw">Temporary password</label>
        <input id="i-pw" name="password" type="text" placeholder="min 8 characters" required minLength={8} />
      </div>
      <div className="field full" style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <button type="submit" className="pillbtn dark" disabled={pending}>
          {pending ? "Inviting…" : "Send invite"}
        </button>
      </div>
    </form>
  );
}

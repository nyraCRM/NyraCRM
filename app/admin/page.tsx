import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import UsersAdmin, { type AdminUser } from "@/components/admin/UsersAdmin";
import ChangePassword from "@/components/admin/ChangePassword";
import AuditLog from "@/components/admin/AuditLog";
import { authEnabled } from "@/lib/auth/config";
import { requireAdmin } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { listUsers } from "@/lib/auth/users";
import { listAuditLog } from "@/lib/audit";

export const dynamic = "force-dynamic";

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  // Admin console needs production mode (DB + SESSION_SECRET). In demo mode, explain instead of crash.
  if (!authEnabled()) {
    return (
      <>
        <Hero
          eyebrow={
            <>
              Admin <Sep /> workspace control
            </>
          }
          lead="The back"
          res="office."
          stats="User management, roles and access. Available once the workspace is in production mode."
        />
        <div style={{ height: 20 }} />
        <div className="note">
          <Icon name="sparkles" />
          <span>
            The admin console is live in <b>production mode</b> only. Connect a database and set{" "}
            <code>SESSION_SECRET</code>, then sign in — user management appears here.
          </span>
        </div>
      </>
    );
  }

  const me = await requireAdmin();
  const { tab } = await searchParams;
  const isAudit = tab === "audit";
  const rows = await listUsers(getDb());
  const users: AdminUser[] = rows.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role as AdminUser["role"],
    active: u.active,
    managerId: u.managerId,
    lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
    hasPassword: Boolean(u.passwordHash),
    hasGoogle: Boolean(u.googleSub),
  }));

  return (
    <>
      <Hero
        eyebrow={
          <>
            Admin <Sep /> workspace control
          </>
        }
        lead="The back"
        res="office."
        stats="Invite teammates, set roles, and manage access. Single-tenant, multi-user."
      />
      <div className="kpis">
        <div className="kpi" style={{ "--accent": "var(--p)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Members</span>
            <span className="kpi-ic"><Icon name="users" /></span>
          </div>
          <div className="kpi-v">{users.length}</div>
          <div className="kpi-m">in the workspace</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--mint)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Active</span>
            <span className="kpi-ic"><Icon name="check" /></span>
          </div>
          <div className="kpi-v">{users.filter((u) => u.active).length}</div>
          <div className="kpi-m">signed in and working</div>
        </div>
        <div className="kpi" style={{ "--accent": "var(--blue)" } as React.CSSProperties}>
          <div className="kpi-top">
            <span className="kpi-l">Admins</span>
            <span className="kpi-ic"><Icon name="gear" /></span>
          </div>
          <div className="kpi-v">{users.filter((u) => u.role === "Admin").length}</div>
          <div className="kpi-m">full workspace control</div>
        </div>
      </div>
      <div style={{ height: 18 }} />
      <div className="tabs">
        <Link href="/admin?tab=users" className={"tab" + (!isAudit ? " on" : "")}>Users</Link>
        <Link href="/admin?tab=audit" className={"tab" + (isAudit ? " on" : "")}>Audit log</Link>
      </div>
      <div style={{ height: 4 }} />
      {isAudit ? (
        <AuditLog rows={await listAuditLog(getDb(), { limit: 60 })} />
      ) : (
        <UsersAdmin users={users} currentUserId={me.id} />
      )}
      <div style={{ height: 18 }} />
      <ChangePassword />
    </>
  );
}

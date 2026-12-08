import { Icon } from "@/components/crm/icons";
import { Hero, Badge, AvG, Sep } from "@/components/crm/primitives";
import { getCurrentCurrency, CURRENCIES, getCurrentFiscalYearStartMonth, MONTHS, getCurrentClosedWonEditorUserId } from "@/lib/db/org-settings";
import { getNotificationDefaults, getUserNotificationPrefs } from "@/lib/db/notification-prefs";
import { getCurrentUser } from "@/lib/auth/dal";
import { isAdmin } from "@/lib/auth/rbac";
import { hasDb, getDb } from "@/lib/db/client";
import { listActiveUsers } from "@/lib/auth/users";
import CurrencySetting from "@/components/admin/CurrencySetting";
import FiscalYearSetting from "@/components/admin/FiscalYearSetting";
import ClosedWonEditorSetting from "@/components/admin/ClosedWonEditorSetting";
import NotificationPrefsSetting from "@/components/admin/NotificationPrefsSetting";

export const dynamic = "force-dynamic";

const TEAM = [
  { name: "Prashanth Sridhar", email: "prashanth@example.com", role: "Admin", active: true },
  { name: "Amelia Cross", email: "amelia@example.com", role: "Member", active: true },
  { name: "Daniel Osei", email: "daniel@example.com", role: "Member", active: true },
  { name: "Priya Shah", email: "priya@example.com", role: "Read-only", active: false },
];

const roleColor: Record<string, string> = { Admin: "#8B78F5", Member: "#1A8AF6", "Read-only": "#969696" };

export default async function SettingsPage() {
  const [currency, fiscalYearStartMonth, closedWonEditorUserId, activeUsers, user] = await Promise.all([
    getCurrentCurrency(),
    getCurrentFiscalYearStartMonth(),
    getCurrentClosedWonEditorUserId(),
    hasDb() ? listActiveUsers(getDb()) : Promise.resolve([]),
    getCurrentUser().catch(() => null),
  ]);
  const canEditCurrency = Boolean(user && isAdmin(user.role));
  const db = hasDb() ? getDb() : null;
  const [notificationDefaults, myNotificationPrefs] = db && user
    ? await Promise.all([getNotificationDefaults(db), getUserNotificationPrefs(db, user.id)])
    : [{}, {}];
  return (
    <>
      <Hero
        eyebrow={<>Settings <Sep /> workspace</>}
        lead="One workspace,"
        res="wired to your stack."
        stats="Team and preferences for your Nyra workspace."
      />

      {/* Team */}
      <div style={{ height: 16 }} />
      <div className="card">
        <div className="card-h">
          <h3>Team</h3>
          <div className="r">
            <button className="pillbtn dark">
              <Icon name="plus" />
              Invite
            </button>
          </div>
        </div>
        <div className="kpis" style={{ margin: "16px 18px" }}>
          <div className="kpi" style={{ "--accent": "var(--p)" } as React.CSSProperties}>
            <div className="kpi-top">
              <span className="kpi-l">Members</span>
              <span className="kpi-ic"><Icon name="users" /></span>
            </div>
            <div className="kpi-v">{TEAM.length}</div>
            <div className="kpi-m">in the workspace</div>
          </div>
          <div className="kpi" style={{ "--accent": "var(--mint)" } as React.CSSProperties}>
            <div className="kpi-top">
              <span className="kpi-l">Active</span>
              <span className="kpi-ic"><Icon name="check" /></span>
            </div>
            <div className="kpi-v">{TEAM.filter((u) => u.active).length}</div>
            <div className="kpi-m">signed in and working</div>
          </div>
          <div className="kpi" style={{ "--accent": "var(--blue)" } as React.CSSProperties}>
            <div className="kpi-top">
              <span className="kpi-l">Admins</span>
              <span className="kpi-ic"><Icon name="gear" /></span>
            </div>
            <div className="kpi-v">{TEAM.filter((u) => u.role === "Admin").length}</div>
            <div className="kpi-m">full workspace control</div>
          </div>
        </div>
        <div className="tablewrap">
          <table>
            <thead>
              <tr>
                <th>Member</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {TEAM.map((u, i) => (
                <tr key={u.email}>
                  <td>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <AvG name={u.name} i={i} s={28} />
                      <span style={{ fontWeight: 600 }}>{u.name}</span>
                    </div>
                  </td>
                  <td style={{ color: "var(--t55)", fontFamily: "var(--mono)", fontSize: 11.5 }}>{u.email}</td>
                  <td>
                    <Badge txt={u.role} c={roleColor[u.role]} />
                  </td>
                  <td>
                    <Badge txt={u.active ? "Active" : "Deactivated"} c={u.active ? "#3DD680" : "#969696"} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Preferences */}
      <div style={{ height: 16 }} />
      <div className="card">
        <div className="card-h">
          <h3>Preferences</h3>
        </div>
        <div className="kv">
          <span className="k">Workspace name</span>
          <span className="v">GTM Engine</span>
        </div>
        <div className="kv">
          <span className="k">Default mode</span>
          <span className="v">Outreach</span>
        </div>
        <div className="kv">
          <span className="k">Appearance</span>
          <span className="v">System · toggle in the sidebar</span>
        </div>
        <div className="kv">
          <span className="k">Default currency</span>
          <CurrencySetting currency={currency} options={CURRENCIES} editable={canEditCurrency} />
        </div>
        <div className="kv">
          <span className="k">Fiscal year start</span>
          <FiscalYearSetting month={fiscalYearStartMonth} options={MONTHS} editable={canEditCurrency} />
        </div>
        <div className="kv">
          <span className="k">Closed Won editor</span>
          <ClosedWonEditorSetting userId={closedWonEditorUserId} users={activeUsers} editable={canEditCurrency} />
        </div>
      </div>

      {user && (
        <>
          <div style={{ height: 16 }} />
          <NotificationPrefsSetting userPrefs={myNotificationPrefs} orgDefaults={notificationDefaults} />
        </>
      )}

      <div className="note">
        <Icon name="gear" />
        <span>
          <b>Catalog and billing live in Deals.</b> See Products, Quote and MSAs in Deals mode for
          the price book and the Quote → Invoice → Receipt lifecycle.
        </span>
      </div>
    </>
  );
}

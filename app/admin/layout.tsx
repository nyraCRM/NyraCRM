import Link from "next/link";
import { requireAdmin } from "@/lib/auth/dal";
import AdminNavigation from "./AdminNavigation";
import styles from "./admin-shell.module.css";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAdmin();

  return (
    <div className={styles.shell}>
      <a className="crm-skip" href="#admin-main">Skip to content</a>
      <header className={`crm-banner ${styles.banner}`}>
        <Link href="/admin" className="crm-brand">
          <span className="crm-brand-mark" aria-hidden="true" />
          <span>Nyra <span className={styles.consoleLabel}>Admin Console</span></span>
          {user.demo && <span className="crm-demo">Demo</span>}
        </Link>
        <Link href="/o/assistant" className={styles.exit}>Back to CRM</Link>
      </header>
      <div className={styles.workspace}>
        <AdminNavigation />
        <main id="admin-main" className={styles.content} tabIndex={-1}>{children}</main>
      </div>
    </div>
  );
}

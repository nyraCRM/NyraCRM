"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import styles from "./admin-shell.module.css";

const groups = [
  { label: "Workspace", items: [
    { href: "/admin", label: "Users" },
    { href: "/admin/notifications", label: "Notifications" },
  ] },
  { label: "CRM setup", items: [
    { href: "/admin/objects", label: "Objects" },
    { href: "/admin/fields", label: "Fields" },
    { href: "/admin/pipeline", label: "Pipeline" },
    { href: "/admin/sources", label: "Sources" },
    { href: "/admin/products", label: "Products" },
    { href: "/admin/duplicates", label: "Duplicates" },
  ] },
  { label: "Rules", items: [
    { href: "/admin/workflows", label: "Workflows" },
    { href: "/admin/validation", label: "Validation" },
    { href: "/admin/approvals", label: "Approvals" },
  ] },
  { label: "Connections", items: [
    { href: "/admin/integrations", label: "Integrations" },
    { href: "/admin/agents", label: "Agents" },
    { href: "/admin/agents/access", label: "MCP access" },
  ] },
];

export default function AdminNavigation() {
  const pathname = usePathname();
  const router = useRouter();
  const current = groups.flatMap(({ items }) => items)
    .filter(({ href }) => href === pathname || (href !== "/admin" && pathname.startsWith(href + "/")))
    .sort((left, right) => right.href.length - left.href.length)[0];

  return (
    <nav className={styles.navigation} aria-label="Admin Console sections">
      <div className={styles.groups}>
        {groups.map(({ label, items }) => (
          <section className={styles.group} aria-label={label} key={label}>
            <h2>{label}</h2>
            <ul>
              {items.map(({ href, label }) => (
                <li key={href}><Link href={href}
                  aria-current={href === current?.href ? (href === pathname ? "page" : "location") : undefined}
                >{label}</Link></li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <select className={styles.picker} aria-label="Choose admin section" value={current?.href ?? ""}
        onChange={(event) => router.push(event.target.value)}>
        {!current && <option value="" disabled>Choose admin section</option>}
        {groups.map(({ label, items }) => (
          <optgroup label={label} key={label}>
            {items.map(({ href, label }) => <option value={href} key={href}>{label}</option>)}
          </optgroup>
        ))}
      </select>
    </nav>
  );
}

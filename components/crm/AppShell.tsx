"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import AccountMenu from "@/components/auth/AccountMenu";
import { useCurrentUser } from "@/components/auth/useCurrentUser";
import { AskProvider } from "./AskNyra";
import CommandPalette from "./CommandPalette";
import { EntityBadge, Icon, IconBadge, type EntityBadgeKind, type IconName } from "./icons";
import NotificationBell from "./NotificationBell";

export type NavIcon = { badge: EntityBadgeKind } | { icon: IconName; fill: string };
export type NavGroup = {
  grp: string;
  items: { href: string; label: string; exact?: boolean; navIcon: NavIcon }[];
};

const modes = [
  { mode: "outreach", label: "Outreach", href: "/o" },
  { mode: "deals", label: "Deals", href: "/d" },
  { mode: "engine", label: "Engine", href: "/e" },
] as const;

function SectionIcon({ navIcon }: { navIcon: NavIcon }) {
  return "badge" in navIcon
    ? <EntityBadge kind={navIcon.badge} size={18} />
    : <IconBadge icon={navIcon.icon} fill={navIcon.fill} size={18} />;
}

export default function AppShell({
  mode,
  navGroups,
  crumbFor,
  crumbArea,
  searchPlaceholder,
  settingsHref = "/o/settings",
  children,
}: {
  mode: (typeof modes)[number]["mode"];
  navGroups: NavGroup[];
  crumbFor: (path: string) => string;
  crumbArea: string;
  searchPlaceholder: string;
  settingsHref?: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const me = useCurrentUser();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const sectionNav = useRef<HTMLElement>(null);
  const toolsMenu = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(open => !open);
      }
      if (event.key === "Escape" && toolsMenu.current?.open) {
        toolsMenu.current.open = false;
        toolsMenu.current.querySelector("summary")?.focus();
      }
    }

    function dismissTools(event: PointerEvent) {
      const menu = toolsMenu.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) {
        menu.open = false;
      }
    }

    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", dismissTools);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", dismissTools);
    };
  }, []);

  useEffect(() => {
    if (toolsMenu.current) toolsMenu.current.open = false;
    const nav = sectionNav.current;
    const current = nav?.querySelector('[aria-current="page"], [aria-current="location"]');
    if (!nav || !current) return;
    const viewport = nav.getBoundingClientRect();
    const item = current.getBoundingClientRect();
    if (item.left < viewport.left || item.right > viewport.right) {
      current.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [pathname]);

  function toggleTheme() {
    const root = document.documentElement;
    const current = root.getAttribute("data-theme")
      ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    root.setAttribute("data-theme", current === "dark" ? "light" : "dark");
  }

  const items = navGroups.flatMap(group => group.items);
  const activeItem = items
    .filter(item => item.href === pathname || (!item.exact && pathname.startsWith(item.href + "/")))
    .sort((first, second) => second.href.length - first.href.length)[0];
  const pageLabel = crumbFor(pathname);
  const showPageLabel = pageLabel !== crumbArea && pageLabel !== activeItem?.label;
  const currentSection = activeItem?.href === pathname ? activeItem.href : "";

  return (
    <div className="app crm-workspace">
      <AskProvider demo={Boolean(me?.demo)}>
      <a className="crm-skip" href="#crm-main">Skip to content</a>
      <header className="crm-banner">
        <Link href="/" className="crm-brand">
          <span className="crm-brand-mark" aria-hidden="true" />
          <span>Nyra</span>
          {me?.demo && <span className="crm-demo">Demo</span>}
        </Link>

        <nav className="crm-modes" aria-label="Workspaces">
          {modes.map(item => (
            <Link key={item.mode} href={item.href} aria-current={mode === item.mode ? "true" : undefined}>
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="crm-tools">
          <button type="button" className="tbtn crm-search" aria-label="Search records"
            title={searchPlaceholder} onClick={() => setPaletteOpen(true)}>
            <Icon name="grid" />
            <span>Search</span>
            <kbd>⌘K</kbd>
          </button>
          <NotificationBell />
          <details className="crm-tools-menu" ref={toolsMenu}>
            <summary className="tbtn" aria-label="Workspace tools" title="Workspace tools">
              <Icon name="gear" />
            </summary>
            <div className="crm-tools-panel">
              <Link href="/o/calendar"><Icon name="calendar" /> Calendar</Link>
              <Link href={settingsHref}><Icon name="gear" /> Settings</Link>
              {me?.role === "Admin" && <Link href="/admin"><Icon name="users" /> Admin console</Link>}
              <button type="button" onClick={toggleTheme}><Icon name="moon" className="theme-moon" /><Icon name="sun" className="theme-sun" /> Switch theme</button>
            </div>
          </details>
          <AccountMenu />
        </div>

        <nav className="crm-sections" aria-label={crumbArea + " sections"} ref={sectionNav}>
          {items.map(item => (
            <Link key={item.href} href={item.href} className="crm-section-link"
              aria-current={activeItem?.href === item.href ? (item.href === pathname ? "page" : "location") : undefined}>
              <SectionIcon navIcon={item.navIcon} />
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="crm-section-picker">
          <select aria-label={crumbArea + " sections"} value={currentSection}
            onChange={event => router.push(event.target.value)}>
            {!currentSection && <option value="" disabled>{pageLabel}</option>}
            {navGroups.map(group => (
              <optgroup key={group.grp} label={group.grp}>
                {group.items.map(item => <option key={item.href} value={item.href}>{item.label}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
      </header>

      <main id="crm-main" className="main" tabIndex={-1}>
        <div className="scroll">
          <div className="content">
            {showPageLabel && <div className="crm-page-label">{crumbArea} <Icon name="chev" /> {pageLabel}</div>}
            {children}
          </div>
        </div>
      </main>

      {paletteOpen && <CommandPalette canManageIntegrations={me?.role === "Admin"} onClose={() => setPaletteOpen(false)} />}
      </AskProvider>
    </div>
  );
}

"use client";
import AppShell, { type NavGroup } from "@/components/crm/AppShell";

/* Engine — the third mode (docs/oxygen-gap.md): the warm-demand surfaces borrowed from OXYGEN's
   playbooks, kept apart from Outreach and Deals so neither rail gets more cluttered. */
const ENGINE_NAV: NavGroup[] = [
  { grp: "Today", items: [{ href: "/e", label: "Warm leads", exact: true, navIcon: { icon: "bolt", fill: "#059669" } }] },
  { grp: "Audience", items: [{ href: "/e/content", label: "Content", navIcon: { icon: "calendar", fill: "#1A8AF6" } }] },
];

const CRUMB: Record<string, string> = { "/e": "Warm leads", "/e/content": "Content" };

export default function EngineLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppShell mode="engine" navGroups={ENGINE_NAV} crumbFor={(p) => CRUMB[p] ?? "Engine"} crumbArea="Engine" searchPlaceholder="Search records — leads, signals…">
      {children}
    </AppShell>
  );
}

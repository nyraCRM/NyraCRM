"use client";
import AppShell, { type NavGroup } from "@/components/crm/AppShell";

// Outreach sections share their original destinations and badges in the banner.
const OUT_NAV: NavGroup[] = [
  { grp: "Today", items: [
    { href: "/o/assistant", label: "Assistants", navIcon: { icon: "sparkles", fill: "#7C3AED" } },
    { href: "/o", label: "Dashboard", exact: true, navIcon: { icon: "dashboard", fill: "#7C3AED" } },
    { href: "/o/tasks", label: "My tasks", navIcon: { icon: "check", fill: "#0891B2" } },
  ] },
  { grp: "Outreach", items: [
    { href: "/o/leads", label: "Leads", navIcon: { badge: "leads" } },
    { href: "/o/enrichment", label: "Enrichment", navIcon: { icon: "sparkles", fill: "#C026D3" } },
    { href: "/o/outreach", label: "Sequences", navIcon: { icon: "send", fill: "#0D9488" } },
    { href: "/o/calls", label: "Calls", navIcon: { badge: "calls" } },
  ] },
  { grp: "Follow-up", items: [
    { href: "/o/calendar", label: "Calendar", navIcon: { icon: "calendar", fill: "#8058B8" } },
    { href: "/o/integrations", label: "Integrations", navIcon: { icon: "link", fill: "#8058B8" } },
  ] },
];

const CRUMB: Record<string, string> = {
  "/o": "Dashboard",
  "/o/assistant": "Assistants",
  "/o/tasks": "My tasks",
  "/o/leads": "Leads",
  "/o/enrichment": "Enrichment",
  "/o/outreach": "Sequences",
  "/o/outreach/mailboxes": "Sending accounts",
  "/o/calls": "Calls",
  "/o/calendar": "Calendar",
  "/o/lemlist": "Lemlist contacts",
  "/o/prospect": "Prospect",
  "/o/signals": "Signals",
  "/o/settings": "Settings",
  "/o/integrations": "Integrations",
};

function crumbFor(path: string) {
  if (CRUMB[path]) return CRUMB[path];
  if (path.startsWith("/o/contacts/")) return "Contact";
  if (path.startsWith("/o/leads/")) return "Lead";
  return "Outreach";
}

export default function OutreachLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppShell
      mode="outreach"
      navGroups={OUT_NAV}
      crumbFor={crumbFor}
      crumbArea="Outreach"
      searchPlaceholder="Search records — leads, contacts, opportunities…"
    >
      {children}
    </AppShell>
  );
}

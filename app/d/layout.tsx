"use client";
import AppShell, { type NavGroup } from "@/components/crm/AppShell";

// Every item gets a colourful rail badge, no flyout — Opportunities/Accounts/Contacts reuse the
// same EntityBadge (matching the supplied favicon set exactly); Products gets a generic IconBadge
// (an existing line icon redrawn onto a coloured tile). Quote/MSA are deliberately not sidebar
// surfaces — reached from within an Opportunity, not from here.
const DEAL_NAV: NavGroup[] = [
  { grp: "Today", items: [
    { href: "/d", label: "Dashboard", exact: true, navIcon: { icon: "dashboard", fill: "#7C3AED" } },
    { href: "/d/forecast", label: "Forecast", navIcon: { icon: "target", fill: "#DB2777" } },
    { href: "/d/reports", label: "Reports", navIcon: { icon: "pipeline", fill: "#0D9488" } },
  ] },
  { grp: "Deals", items: [
    { href: "/d/opportunities", label: "Opportunities", navIcon: { badge: "deals" } },
    { href: "/d/accounts", label: "Accounts", navIcon: { badge: "accounts" } },
    { href: "/d/contacts", label: "Contacts", navIcon: { badge: "contacts" } },
    { href: "/d/objects", label: "Objects", navIcon: { icon: "box", fill: "#7C3AED" } },
  ] },
  { grp: "Catalog", items: [{ href: "/d/products", label: "Products", navIcon: { icon: "box", fill: "#B45309" } }] },
];

// Quote + MSA are not sidebar surfaces — they are reached from within an Opportunity.
const CRUMB: Record<string, string> = {
  "/d": "Dashboard",
  "/d/forecast": "Forecast",
  "/d/reports": "Reports",
  "/d/opportunities": "Opportunities",
  "/d/accounts": "Accounts",
  "/d/contacts": "Contacts",
  "/d/objects": "Objects",
  "/d/products": "Products",
  "/d/quote": "Quote",
  "/d/msas": "MSAs",
};

function crumbFor(path: string) {
  if (CRUMB[path]) return CRUMB[path];
  if (path.startsWith("/d/opportunities/")) return "Opportunity";
  if (path.startsWith("/d/accounts/")) return "Account";
  if (path.startsWith("/d/contacts/")) return "Contact";
  if (path.startsWith("/d/objects/")) return "Objects";
  return "Deals";
}

export default function DealsLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppShell
      mode="deals"
      navGroups={DEAL_NAV}
      crumbFor={crumbFor}
      crumbArea="Deals"
      searchPlaceholder="Search records — deals, accounts, documents…"
    >
      {children}
    </AppShell>
  );
}

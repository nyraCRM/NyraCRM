import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingRoot: process.cwd(),
  turbopack: { root: process.cwd() },
  async redirects() {
    return [
      { source: "/admin/webhooks", destination: "/admin/integrations/webhooks", permanent: false },
      { source: "/o/admin/webhooks", destination: "/admin/integrations/webhooks", permanent: false },
      { source: "/o/admin/:path*", destination: "/admin/:path*", permanent: false },
      { source: "/o/settings/lemlist/:path*", destination: "/admin/integrations/lemlist/:path*", permanent: false },
      { source: "/o/campaigns/:path*", destination: "/o/outreach", permanent: false },
    ];
  },
  experimental: {
    // Server Actions default to a 1MB body limit — CSV imports (leads, dial queue) post every
    // parsed row as the action's argument, and a realistically-sized file blows past that with a
    // 413 before the action function ever runs (no try/catch in the action can catch it).
    serverActions: { bodySizeLimit: "10mb" },
    // React's <ViewTransition> (components/crm/RecordMorph.tsx): router navigations animate
    // between pages with the browser's View Transitions API.
    viewTransition: true,
  },
};

export default nextConfig;

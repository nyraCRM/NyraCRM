import Link from "next/link";
import { Hero, Sep } from "@/components/crm/primitives";
import { MailboxesCard, SuppressionsCard } from "@/components/crm/outreach/Controls";
import { listMailboxes, listSuppressions } from "@/lib/outreach/data";
import { mailboxProviderConfigured } from "@/lib/outreach/oauth";
import { getCurrentUser } from "@/lib/auth/dal";
import { atLeast } from "@/lib/auth/rbac";
import { hasDb } from "@/lib/db/client";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sending accounts — Nyra" };

export default async function MailboxesPage({ searchParams }: { searchParams: Promise<{ error?: string; connected?: string }> }) {
  const notice = await searchParams;
  const me = await getCurrentUser().catch(() => null);
  const roles = { member: Boolean(me && atLeast(me.role, "Member")), manager: Boolean(me && atLeast(me.role, "Manager")), admin: Boolean(me && atLeast(me.role, "Admin")) };
  const [boxes, supp] = hasDb() ? await Promise.all([listMailboxes(), listSuppressions()]) : [[], []];
  return (
    <>
      <Hero
        eyebrow={<><Link href="/o/outreach">Sequences</Link> <Sep /> Sending accounts</>}
        lead="Sending accounts"
        stats="Connect Gmail or Microsoft 365 for sequence delivery and reply tracking."
      />
      <div style={{ display: "grid", gap: 16 }}>
        <MailboxesCard
          rows={boxes.map((b) => ({ ...b, lastSyncAt: b.lastSyncAt?.toISOString() ?? null }))}
          me={me?.id ?? ""}
          roles={roles}
          providers={{ google: mailboxProviderConfigured("google"), microsoft: mailboxProviderConfigured("microsoft") }}
          notice={notice}
        />
        <SuppressionsCard rows={supp.map((s) => ({ id: s.id, value: s.value, kind: s.kind, reason: s.reason, createdAt: s.createdAt.toISOString() }))} roles={roles} />
      </div>
    </>
  );
}

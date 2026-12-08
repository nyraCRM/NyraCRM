import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import { FieldsManager } from "@/components/crm/lemlist/CrmViews";
import { getCurrentUser } from "@/lib/auth/dal";
import { atLeast } from "@/lib/auth/rbac";
import { lemlistConfigured } from "@/lib/lemlist/client";
import { lemlistMessage } from "@/lib/lemlist/campaigns";
import { listFields } from "@/lib/lemlist/crm";

/* Lemlist custom fields on contacts and companies (Phase 7 of docs/lemlist-parity.md). Creating,
   changing and deleting fields changes lemlist's schema for the whole team, so Admin only. */

export const dynamic = "force-dynamic";
export const metadata = { title: "Lemlist fields — Nyra" };

export default async function LemlistFieldsPage() {
  const back = <Link href="/o/lemlist" className="pillbtn"><Icon name="arrowleft" />Lemlist contacts</Link>;
  if (!lemlistConfigured()) return <Hero eyebrow={<>Lemlist <Sep /> fields</>} lead="Lemlist fields," res="not connected." actions={back} />;
  const me = await getCurrentUser().catch(() => null);
  const roles = { canEdit: Boolean(me && atLeast(me.role, "Member")), canManage: Boolean(me && atLeast(me.role, "Manager")), isAdmin: Boolean(me && atLeast(me.role, "Admin")) };
  const fields = await listFields().then((v) => ({ ok: true as const, v })).catch((e: unknown) => ({ ok: false as const, error: lemlistMessage(e) }));
  return (
    <>
      <Hero eyebrow={<>Lemlist <Sep /> fields</>} lead="Lemlist's fields," res="in one place." stats="Default, custom and CRM-synced fields on lemlist contacts and companies. Custom field names are the keys campaigns and imports write to." actions={back} />
      <div style={{ height: 16 }} />
      {fields.ok ? <FieldsManager fields={fields.v} roles={roles} /> : <div className="note"><Icon name="sparkles" /><span>{fields.error}</span></div>}
    </>
  );
}

import Link from "next/link";
import { Hero, Sep } from "@/components/crm/primitives";
import NewRecord from "@/components/deals/NewRecord";
import { authEnabled } from "@/lib/auth/config";
import { requireAdmin } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { listCustomObjects } from "@/lib/db/custom-objects";
import { createObjectAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Objects — Nyra" };

export default async function ObjectsAdminPage() {
  if (!authEnabled()) return <div className="note">Connect a database and sign in to manage objects.</div>;
  await requireAdmin();
  const objects = await listCustomObjects(getDb());
  return <>
    <Hero eyebrow={<>Objects <Sep /> CRM setup</>} lead="Make room for" res="your data."
      stats="Create a custom type of record for your workspace."
      actions={<NewRecord button="Create object" title="New object" icon="plus" submitLabel="Create object" action={createObjectAction} fields={[
        { name: "singularLabel", label: "Singular name", required: true, placeholder: "Property" },
        { name: "pluralLabel", label: "Plural name", required: true, placeholder: "Properties" },
        { name: "key", label: "Object key", required: true, placeholder: "property" },
      ]} />} />
    <div className="card"><div className="tablewrap"><table><thead><tr><th>Object</th><th>Singular</th><th>Key</th></tr></thead><tbody>
      {objects.length === 0 && <tr><td colSpan={3}>No custom objects yet.</td></tr>}
      {objects.map((object) => <tr key={object.id}><td><Link href={`/d/objects/${object.key}`}>{object.pluralLabel}</Link></td><td>{object.singularLabel}</td><td>{object.key}</td></tr>)}
    </tbody></table></div></div>
  </>;
}

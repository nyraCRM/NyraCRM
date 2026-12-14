import Link from "next/link";
import { Hero, Sep } from "@/components/crm/primitives";
import { requireUser } from "@/lib/auth/dal";
import { hasDb, getDb } from "@/lib/db/client";
import { listCustomObjects } from "@/lib/db/custom-objects";

export const dynamic = "force-dynamic";

export default async function CustomObjectsPage() {
  await requireUser();
  const objects = hasDb() ? await listCustomObjects(getDb()) : [];
  return <div className="record-list-page">
    <Hero eyebrow={<>Objects <Sep /> custom records</>} lead="Your workspace," res="your objects." stats="Browse custom records created for your team." />
    <div className="card"><div className="tablewrap"><table><thead><tr><th>Object</th></tr></thead><tbody>
      {objects.length === 0 && <tr><td>No custom objects yet. An admin can create one in Admin → Objects.</td></tr>}
      {objects.map((object) => <tr key={object.id}><td><Link href={`/d/objects/${object.key}`}>{object.pluralLabel}</Link></td></tr>)}
    </tbody></table></div></div>
  </div>;
}

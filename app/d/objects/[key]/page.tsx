import { AskRecord } from "@/components/crm/AskNyra";
import { notFound } from "next/navigation";
import { Hero, Sep } from "@/components/crm/primitives";
import NewRecord from "@/components/deals/NewRecord";
import { requireUser } from "@/lib/auth/dal";
import { canWrite, canEditAny } from "@/lib/auth/rbac";
import { hasDb, getDb } from "@/lib/db/client";
import { getCustomObject, listCustomObjectRecords } from "@/lib/db/custom-objects";
import { createObjectRecordAction, renameObjectRecordAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function CustomObjectPage({ params }: { params: Promise<{ key: string }> }) {
  const user = await requireUser();
  if (!hasDb()) notFound();
  const { key } = await params;
  const object = await getCustomObject(getDb(), key);
  if (!object) notFound();
  const records = await listCustomObjectRecords(getDb(), object.id);
  return <div className="record-list-page">
    <Hero eyebrow={<>{object.pluralLabel} <Sep /> {records.length} records</>} lead={object.pluralLabel} res="in your workspace."
      actions={canWrite(user.role) ? <NewRecord button={`Add ${object.singularLabel}`} title={`New ${object.singularLabel}`} submitLabel="Create record" action={createObjectRecordAction.bind(null, object.key)} fields={[{ name: "name", label: "Name", required: true }]} /> : undefined} />
    <div className="card"><div className="tablewrap"><table><thead><tr><th>Name</th><th /></tr></thead><tbody>
      {records.length === 0 && <tr><td colSpan={2}>No records yet.</td></tr>}
      {records.map((record) => <tr key={record.id}><td>{record.name}<AskRecord row object="custom" id={record.id} name={record.name} /></td><td>{canWrite(user.role) && (record.ownerId === user.id || canEditAny(user.role)) && <NewRecord button="Edit" title={`Edit ${object.singularLabel}`} icon="note" submitLabel="Save" action={renameObjectRecordAction.bind(null, object.key, record.id)} fields={[{ name: "name", label: "Name", required: true, defaultValue: record.name }]} />}</td></tr>)}
    </tbody></table></div></div>
  </div>;
}

import Link from "next/link";
import { Hero } from "@/components/crm/primitives";
import { requireAdmin } from "@/lib/auth/dal";
import { getDb, hasDb } from "@/lib/db/client";
import { accessLevels, crmFields, isCrmObject, loadObjectAccess, mutationMinimum, mutationOperations, needsMcpAccessReview, objectFloor, objectNames } from "@/lib/mcp/object-access";
import AccessForm from "./AccessForm";

export const metadata = { title: "MCP access · Admin — Nyra" };

function objectLabel(name: string) {
  return name.replaceAll("_", " ").replace(/^./, (first) => first.toUpperCase());
}

export default async function McpAccessPage({ searchParams }: { searchParams: Promise<{ object?: string }> }) {
  const admin = await requireAdmin();
  if (admin.demo || !hasDb()) {
    return <Hero lead="MCP access" stats="Connect a database and sign in as an admin to manage MCP permissions." />;
  }

  const { object: selected } = await searchParams;
  const db = getDb();
  const policies = await loadObjectAccess(db);
  const pending = objectNames.filter((name) => needsMcpAccessReview(name, policies[name]));
  const object = selected && isCrmObject(selected) ? selected : pending[0] ?? "leads";
  const fields = await crmFields(db, object);
  const policy = policies[object];
  const needsReview = needsMcpAccessReview(object, policy);
  const requiresChoices = needsMcpAccessReview(object);
  const floor = objectFloor(object);

  return (
    <>
      <Hero lead="MCP access" stats="Choose which roles can read, create, edit, or delete each object through MCP." actions={<Link className="pillbtn" href="/admin/agents">Agent keys</Link>} />
      <form method="get" className="assoc" style={{ marginTop: 16 }}>
        <label htmlFor="mcp-object">Object</label>
        <select id="mcp-object" name="object" defaultValue={object}>
          {objectNames.map((name) => <option key={name} value={name}>{objectLabel(name)}{pending.includes(name) ? " · Needs review" : ""}</option>)}
        </select>
        <button type="submit" className="pillbtn">View permissions</button>
      </form>
      <section className="card" style={{ marginTop: 16 }} aria-labelledby="mcp-object-name">
        <div className="card-h"><h2 id="mcp-object-name">{objectLabel(object)}</h2></div>
        <AccessForm key={object} object={object}>
          <div className="card-b">
            {needsReview && <p><strong>New object awaiting approval.</strong> Choose a minimum role for each operation, or choose Disabled. MCP access starts after you save.</p>}
            <div className="fieldgrid">
              <div className="field">
                <label htmlFor="object-role">Read</label>
                <select name="objectRole" id="object-role" defaultValue={needsReview ? "" : policy?.minRole ?? "Read-only"} required>
                  {needsReview && <option value="" disabled>Choose access</option>}
                  <option value="Read-only">Use built-in minimum ({floor})</option>
                  {accessLevels.filter((role) => role !== "Read-only").map((role) => <option key={role}>{role}</option>)}
                </select>
              </div>
              {mutationOperations.map(({ key, label }) => (
                <div className="field" key={key}>
                  <label htmlFor={key}>{label}</label>
                  <select name={key} id={key} defaultValue={mutationMinimum(policy, key) ?? ""} required={requiresChoices}>
                    <option value="" disabled={requiresChoices}>{requiresChoices ? "Choose access" : "Use the tool’s existing permissions"}</option>
                    {accessLevels.filter((role) => role !== "Read-only").map((role) => <option key={role}>{role}</option>)}
                  </select>
                </div>
              ))}
            </div>
            <p>Nyra’s built-in minimum for this object is {floor}. Each field can have a stricter minimum.</p>
            <p>Create, Edit, and Delete apply to tools that support those actions. They also require Read access, a write key, and the tool’s existing permissions. Other roles can use the object tools to read individual fields they are allowed to see.</p>
          </div>
          <div className="tablewrap">
            <table>
              <thead><tr><th>Field</th><th>Type</th><th>Field minimum</th><th>MCP override</th></tr></thead>
              <tbody>
                {fields.map((field) => (
                  <tr key={field.name}>
                    <td><label htmlFor={`field:${field.name}`}>{field.label} {field.customKey && <code>{field.name}</code>}</label></td>
                    <td>{field.type}</td>
                    <td>{field.minRole}</td>
                    <td>
                      <select id={`field:${field.name}`} name={`field:${field.name}`} aria-label={`MCP access for ${field.label}`} defaultValue={policy?.fields[field.name] ?? ""}>
                        <option value="">Inherit</option>
                        {accessLevels.map((role) => <option key={role}>{role}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </AccessForm>
      </section>
    </>
  );
}

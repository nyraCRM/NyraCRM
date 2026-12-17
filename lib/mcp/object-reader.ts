import { and, asc, getTableColumns, isNull, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { ToolContext } from "./context";
import { CRM_OBJECTS, crmFields, crmRecordScope, loadObjectAccess, mayReadField, mayReadObject, objectNames, type CrmObject, type ObjectSpec } from "./object-access";

export function createObjectReader({ db, actor }: ToolContext) {
  async function access() {
    const user = await actor();
    if (!user.id) throw new Error("Connect using an active CRM user.");
    return { user: { id: user.id, role: user.role }, policies: await loadObjectAccess(db) };
  }

  async function visibleFields(name: CrmObject) {
    const { user, policies } = await access();
    const policy = policies[name];
    if (!mayReadObject(name, user.role, policy)) throw new Error("Your role cannot read this CRM object.");
    const fields = (await crmFields(db, name)).filter((field) => mayReadField(field, user.role, policy));
    return { user, fields };
  }

  return {
    async reportCounts(object: CrmObject, groupBy: string, filters: { field: string; equals: string | number | boolean | null }[] = [], offset = 0) {
      const { user, fields } = await visibleFields(object);
      const field = fields.find((item) => item.name === groupBy);
      if (!field) throw new Error(`Field "${groupBy}" is unavailable. Use describe_crm_object.`);
      const spec: ObjectSpec = CRM_OBJECTS[object];
      const columns = getTableColumns(spec.table);
      const expression = field.column ?? sql`${columns.customFields} -> ${field.customKey}`;
      const conditions = crmRecordScope(object, user.role, user.id);
      for (const filter of filters) {
        const selected = fields.find((item) => item.name === filter.field);
        if (!selected) throw new Error(`Field "${filter.field}" is unavailable. Use describe_crm_object.`);
        if (selected.column) conditions.push(filter.equals === null ? isNull(selected.column) : sql`${selected.column}::text = ${String(filter.equals)}`);
        else {
          const value = sql`${columns.customFields} -> ${selected.customKey}`;
          conditions.push(filter.equals === null ? sql`(${value} is null or ${value} = 'null'::jsonb)` : sql`${value} = ${JSON.stringify(filter.equals)}::jsonb`);
        }
      }
      const rows = await db.select({ value: expression, count: sql<number>`count(*)::int` })
        .from(spec.table).where(and(...conditions))
        .groupBy(sql`1`).orderBy(sql`1`).limit(101).offset(offset);
      return { object, group_by: groupBy, groups: rows.slice(0, 100), next_offset: rows.length > 100 ? offset + 100 : null };
    },
    async listObjects() {
    const { user, policies } = await access();
    return { objects: objectNames.filter((name) => mayReadObject(name, user.role, policies[name])) };
    },
    async describeObject(object: CrmObject) {
    const { fields } = await visibleFields(object);
    const names = new Set(fields.map((field) => field.name));
    return {
      object,
      identity_fields: CRM_OBJECTS[object].key.filter((name) => names.has(name)),
      fields: fields.map(({ name, type, label }) => ({ name, type, label })),
    };
    },
    async listRecords({ object, fields: requested, filters, limit, offset }: { object: CrmObject; fields?: string[]; filters?: { field: string; equals: string | number | boolean | null }[]; limit: number; offset: number }) {
    const { user, fields } = await visibleFields(object);
    if (!fields.length) throw new Error("Your role has no readable fields on this object.");
    const spec: ObjectSpec = CRM_OBJECTS[object];
    const columns = getTableColumns(spec.table);
    const byName = new Map(fields.map((field) => [field.name, field]));
    const selectField = (name: string) => {
      const field = byName.get(name);
      if (!field) throw new Error(`Field "${name}" is unavailable. Use describe_crm_object.`);
      return field;
    };
    const selection: Record<string, AnyPgColumn | SQL> = Object.fromEntries(
      (requested ?? fields.map((field) => field.name)).map((name) => {
        const field = selectField(name);
        return [name, field.column ?? sql`${columns.customFields} -> ${field.customKey}`];
      }),
    );
    const conditions = crmRecordScope(object, user.role, user.id);
    for (const { field: name, equals } of filters ?? []) {
      const field = selectField(name);
      if (field.column) {
        conditions.push(equals === null ? isNull(field.column) : sql`${field.column}::text = ${String(equals)}`);
      } else {
        const value = sql`${columns.customFields} -> ${field.customKey}`;
        conditions.push(equals === null
          ? sql`(${value} is null or ${value} = 'null'::jsonb)`
          : sql`${value} = ${JSON.stringify(equals)}::jsonb`);
      }
    }
    const rows = await db.select(selection).from(spec.table).where(and(...conditions))
      .orderBy(...spec.key.map((name) => asc(columns[name]))).limit(limit + 1).offset(offset);
    return { object, records: rows.slice(0, limit), next_offset: rows.length > limit ? offset + limit : null };
    },
  };
}

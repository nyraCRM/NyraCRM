/* CSV → lead field mapping — shared between the client (mapping UI + live preview) and the
   server (import). Pure string logic, no DB/Node-only imports, so it's safe from both sides. */

export type CrmFieldKey =
  | "firstName"
  | "lastName"
  | "email"
  | "leadSource"
  | "organization"
  | "jobTitle"
  | "phone"
  | "website";

export type CrmField = {
  key: CrmFieldKey;
  label: string;
  required: boolean;
  synonyms: string[];
};

export const CRM_FIELDS: CrmField[] = [
  { key: "firstName", label: "First name", required: true, synonyms: ["first name", "first_name", "firstname", "first", "given name", "fname"] },
  { key: "lastName", label: "Last name", required: true, synonyms: ["last name", "last_name", "lastname", "last", "surname", "lname"] },
  { key: "email", label: "Email", required: true, synonyms: ["email", "email address", "e-mail", "work email", "email_address", "mail"] },
  { key: "leadSource", label: "Lead source", required: true, synonyms: ["lead source", "lead_source", "source", "channel", "origin", "campaign"] },
  { key: "organization", label: "Company", required: false, synonyms: ["company", "organization", "organisation", "account", "employer", "company name", "org"] },
  { key: "jobTitle", label: "Job title", required: false, synonyms: ["title", "job title", "job_title", "role", "position"] },
  { key: "phone", label: "Phone", required: false, synonyms: ["phone", "mobile", "mobile phone", "phone number", "telephone", "mobile_no", "direct"] },
  { key: "website", label: "Website", required: false, synonyms: ["website", "url", "domain", "web"] },
];

export type FieldMapping = Partial<Record<CrmFieldKey, string>>; // CRM field -> CSV header

/** Best-guess mapping from CSV headers to CRM fields, by synonym match (case-insensitive). Each
 *  header is used at most once — first field to claim it wins, in CRM_FIELDS order. */
export function guessMapping(headers: string[]): FieldMapping {
  const claimed = new Set<string>();
  const mapping: FieldMapping = {};
  for (const field of CRM_FIELDS) {
    const hit = headers.find(
      (h) => !claimed.has(h) && field.synonyms.includes(h.trim().toLowerCase())
    );
    if (hit) {
      mapping[field.key] = hit;
      claimed.add(hit);
    }
  }
  return mapping;
}

function cell(raw: Record<string, unknown>, header: string | undefined): string | null {
  if (!header) return null;
  const v = raw[header];
  if (v == null) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

export type MappedRow = Record<CrmFieldKey, string | null>;

/** Apply a mapping to one raw CSV row, producing every CRM field (null when unmapped/blank). */
export function applyMapping(raw: Record<string, unknown>, mapping: FieldMapping): MappedRow {
  const out = {} as MappedRow;
  for (const field of CRM_FIELDS) out[field.key] = cell(raw, mapping[field.key]);
  return out;
}

/** Which required fields are missing on a mapped row, if any (empty = row is valid). */
export function missingRequired(row: MappedRow): CrmField[] {
  return CRM_FIELDS.filter((f) => f.required && !row[f.key]);
}

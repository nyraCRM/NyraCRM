"use server";

import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/dal";
import { getDb, hasDb } from "@/lib/db/client";
import { getIntegrationCredential } from "@/lib/integrations/credentials";
import { logAudit } from "@/lib/audit";
import { fieldSources, recordSources, targetSchema, type Target, type Source } from "./record";
import { searchRecords, type Selection } from "./search";
import { generateAnswer, unknownAnswer } from "./answer";

type Reply = { answer: string; sources: Source[] };
const notice = (answer: string): Reply => ({ answer, sources: [] });

async function demoRows() {
  const demo = await import("@/lib/crm-data");
  return {
    leads: demo.leads.map((l,i) => ({ ...l, id: l.contact ?? `demo-${i}`, name: demo.leadPerson(l).name })),
    accounts: demo.companies, contacts: demo.contacts, opportunities: demo.opps, products: demo.products,
    tasks: [...demo.tasks, ...demo.otasks].map(t => ({ ...t, name: t.title })),
    agreements: demo.msas.map(m => ({ ...m, name: m.docNo })),
    sequences: demo.sequences,
    commercial_documents: demo.documents.map(d => ({ ...d, id: d.docNo, name: d.docNo })), custom: [],
  };
}

export async function findNyraRecords(term: string): Promise<Selection[]> {
  const user = await getCurrentUser();
  if (!user || typeof term !== "string" || term.length > 120) return [];
  const query = term.trim();
  if (hasDb()) return searchRecords(getDb(), user, query);
  const rows = await demoRows();
  return (Object.keys(rows) as Target["object"][]).flatMap(object => rows[object].flatMap(row => {
    const detail = "sku" in row ? row.sku : "email" in row ? row.email : undefined;
    const name = row.name || row.id;
    return row.id === query || [name, detail].join(" ").toLowerCase().includes(query.toLowerCase()) ? [{ object, id: row.id, name, detail }] : [];
  }).slice(0, query ? 8 : 2));
}

async function demoRecord({ object, id }: Target, question: string) {
  const rows = await demoRows();
  const record = rows[object].find(r => r.id === id);
  if (!record) return unknownAnswer;
  const sources = fieldSources(record).filter(s => !["Id", "Company", "Opp", "Contact"].includes(s.label));
  const matches = /summari[sz]e|overview/i.test(question) ? sources.slice(0, 6) :
    sources.filter(s => question.toLowerCase().includes(s.label.toLowerCase()));
  return matches.length ? { answer: matches.map(s => s.label + ": " + s.text).join("\n"), sources: matches } : unknownAnswer;
}

export async function askNyra(target: Target, questions: string[]): Promise<Reply> {
  const user = await getCurrentUser();
  if (!user) return notice("Sign in again to ask about this record.");
  const input = z.object({
    target: hasDb() ? targetSchema : targetSchema.extend({ id: z.string().min(1).max(100) }),
    questions: z.array(z.string().trim().min(1).max(1000)).min(1).max(4),
  }).safeParse({ target, questions });
  if (!input.success) return notice("Open a record and enter a question of up to 1,000 characters.");
  const data = input.data;
  if (!hasDb()) return demoRecord(data.target, data.questions.at(-1)!);
  const db = getDb();
  try {
    const key = await getIntegrationCredential("ASK_NYRA_API_KEY");
    if (!key) return notice("Ask Nyra needs an Anthropic key. An admin can add it in Admin → Integrations → Anthropic.");
    const sources = await recordSources(db, user, data.target);
    if (!sources.length) return notice("No readable details are available for this record.");
    const audit = { actorId: user.id, entityId: data.target.id, entityType: data.target.object };
    await logAudit(db, { ...audit, action: "ask_nyra.selected_record", meta: { sourceCount: sources.length } });
    const { answer, sources: citations, usage, model } = await generateAnswer(key, sources, data.questions);
    await logAudit(db, { ...audit, action: "ask_nyra.answered", meta: { model, inputTokens: usage.input_tokens, outputTokens: usage.output_tokens } });
    return { answer, sources: citations };
  } catch {
    return notice("I couldn’t read this record or reach the model. Try again or ask an admin to check the connection.");
  }
}

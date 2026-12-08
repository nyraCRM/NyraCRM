/* Opportunity-scoped attachments — a real uploaded file (stored in Vercel Blob, see
   lib/blob/upload.ts) or a plain hyperlink (Notion page, Google Doc, anything already hosted
   elsewhere). Deliberately opportunity-only for now, not a generic polymorphic attachments system
   across every object — matches the actual ask ("on the opportunity record"); extend to other
   entities the same way notifications.ts extends to a new NotificationEntityType, if/when asked. */
import { and, eq, desc } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { attachments } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type AttachmentKind = "file" | "link";

/** M169 — Sachin/Rakesh review item 13: MSA and order form as two distinct attachable documents.
 *  Fixed, tiny set — not an admin-editable table, same reasoning as OPPORTUNITY_LOSS_REASONS. */
export const ATTACHMENT_CATEGORIES = ["msa", "order_form"] as const;
export type AttachmentCategory = (typeof ATTACHMENT_CATEGORIES)[number];
export const ATTACHMENT_CATEGORY_LABELS: Record<AttachmentCategory, string> = {
  msa: "MSA",
  order_form: "Order form",
};

export type AttachmentRow = typeof attachments.$inferSelect;

export async function listAttachments(db: AnyPgDb, opportunityId: string): Promise<AttachmentRow[]> {
  return db.select().from(attachments).where(eq(attachments.opportunityId, opportunityId)).orderBy(desc(attachments.createdAt));
}

export type NewAttachmentInput = {
  opportunityId: string;
  kind: AttachmentKind;
  name: string;
  url: string;
  fileType?: string | null;
  fileSize?: number | null;
  category?: AttachmentCategory | null;
  actorId: string | null;
};

export async function createAttachment(db: AnyPgDb, input: NewAttachmentInput): Promise<AttachmentRow> {
  const [row] = await db
    .insert(attachments)
    .values({
      opportunityId: input.opportunityId,
      kind: input.kind,
      name: input.name,
      url: input.url,
      fileType: input.fileType ?? null,
      fileSize: input.fileSize ?? null,
      category: input.category ?? null,
      createdBy: input.actorId,
    })
    .returning();
  return row;
}

/** Returns true if a row was actually deleted, so the caller can tell "already gone" (e.g. a
 *  double-click on Delete) apart from a real failure — same contract as deleteWebhookToken. */
export async function deleteAttachment(db: AnyPgDb, opportunityId: string, id: string): Promise<boolean> {
  const deleted = await db.delete(attachments).where(and(eq(attachments.id, id), eq(attachments.opportunityId, opportunityId))).returning({ id: attachments.id });
  return deleted.length > 0;
}

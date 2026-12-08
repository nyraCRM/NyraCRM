/* lemlist inbox: conversations, sending on every channel, drafts and labels (Phase 5 of
   docs/lemlist-parity.md). From the specs on developer.lemlist.com (crawled 2026-10-24):
   - A conversation is keyed by the lemlist contact id (ctc_…); its messages are activity objects.
   - Reading never marks anything read here (markAsRead=false) — that stays the rep's call in lemlist.
   - Email: sendUserId + sendUserEmail + sendUserMailboxId, a contact or lead id, HTML `message`;
     `subject` is required unless replying (replyToActivityId reuses the thread's subject and CC).
   - LinkedIn: sendUserId + leadId + contactId. WhatsApp: + sendUserWhatsappAccountId.
   - SMS: `from` is a number provisioned on the team (E.164); it costs SMS credits per segment.
   - Drafts are owned by a lemlist user (draftOwner). */
import { lemlistFetch, LemlistError } from "./client";

const enc = encodeURIComponent;

export type InboxMessage = {
  id: string;
  type: string;
  channel: "email" | "linkedin" | "whatsapp" | "sms" | "other";
  inbound: boolean;
  at: string | null;
  subject: string | null;
  body: string;
  sender: string | null;
  campaignId: string | null;
  stepId: string | null;
};

const channelOf = (t: string): InboxMessage["channel"] =>
  t.startsWith("email") ? "email" : t.startsWith("linkedin") ? "linkedin" : t.startsWith("whatsapp") ? "whatsapp" : t.startsWith("sms") ? "sms" : "other";
const isInbound = (t: string) => /Replied|Received|Opened|Clicked|Interested|Accepted/i.test(t) && !/Sent|Done/i.test(t);

/** One contact's thread, oldest first. */
export async function getConversation(contactId: string, opts: { userId?: string; limit?: number } = {}): Promise<InboxMessage[]> {
  const q = new URLSearchParams({ limit: String(opts.limit ?? 50), markAsRead: "false" });
  if (opts.userId) q.set("userId", opts.userId);
  const res = await lemlistFetch<{ data?: Record<string, unknown>[] }>(`/inbox/${enc(contactId)}?${q}`);
  return (res?.data ?? [])
    .map((m) => {
      const type = String(m.type ?? "");
      return {
        id: String(m._id ?? ""),
        type,
        channel: channelOf(type),
        inbound: isInbound(type),
        at: (m.createdAt ?? m.sentAt ?? null) as string | null,
        subject: (m.subject ?? m.emailSubject ?? null) as string | null,
        body: String(m.message ?? m.text ?? m.body ?? ""),
        sender: (m.sendUserName ?? m.sender ?? null) as string | null,
        campaignId: (m.campaignId ?? null) as string | null,
        stepId: (m.stepId ?? null) as string | null,
      };
    })
    .sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
}

export type InboxConversation = {
  id: string;
  contactId: string;
  name: string | null;
  email: string | null;
  channels: string[];
  lastActivityAt: string | null;
  haveReplies: boolean;
  lastRepliedChannel: string | null;
  unread: boolean;
};

/** One sender's inbox (lemlist requires the user id), newest activity first. */
export async function listConversations(userId: string, page = 1, limit = 50): Promise<{ conversations: InboxConversation[]; totalPages: number }> {
  const res = await lemlistFetch<{
    data?: {
      _id: string;
      contactId: string;
      channels?: string[];
      lastActivityAt?: string;
      haveReplies?: boolean;
      lastRepliedChannel?: string;
      users?: { userId: string; read?: boolean }[];
      contact?: { fullName?: string; email?: string };
    }[];
    pagination?: { totalPages?: number };
  }>(`/inbox?userId=${enc(userId)}&page=${page}&limit=${Math.min(limit, 100)}`);
  return {
    totalPages: res?.pagination?.totalPages ?? 1,
    conversations: (res?.data ?? []).map((c) => ({
      id: c._id,
      contactId: c.contactId,
      name: c.contact?.fullName ?? null,
      email: c.contact?.email ?? null,
      channels: c.channels ?? [],
      lastActivityAt: c.lastActivityAt ?? null,
      haveReplies: Boolean(c.haveReplies),
      lastRepliedChannel: c.lastRepliedChannel ?? null,
      unread: (c.users ?? []).some((u) => u.userId === userId && u.read === false),
    })),
  };
}

/* ---------------------------------------------------------------- sending */

export type SendInput =
  | { channel: "email"; sendUserId: string; sendUserEmail: string; mailboxId: string; contactId?: string; leadId?: string; subject?: string; message: string; cc?: string[]; replyToActivityId?: string }
  | { channel: "linkedin"; sendUserId: string; contactId: string; leadId: string; message: string }
  | { channel: "whatsapp"; sendUserId: string; whatsappAccountId: string; contactId: string; leadId: string; message: string }
  | { channel: "sms"; sendUserId: string; from: string; contactId?: string; leadId?: string; message: string };

export function sendError(s: SendInput): string | null {
  if (!s.message.trim()) return "Write a message first.";
  if (!s.sendUserId) return "Pick who sends it.";
  if (s.channel === "email") {
    if (!s.mailboxId || !s.sendUserEmail) return "Pick the mailbox to send from.";
    if (!s.contactId && !s.leadId) return "This person has no lemlist contact or lead to send to.";
    if (!s.replyToActivityId && !s.subject?.trim()) return "A new email needs a subject.";
  }
  if ((s.channel === "linkedin" || s.channel === "whatsapp") && (!s.contactId || !s.leadId)) return "LinkedIn and WhatsApp need the person's lemlist lead and contact.";
  if (s.channel === "whatsapp" && !s.whatsappAccountId) return "Pick the WhatsApp account to send from.";
  if (s.channel === "sms") {
    if (!/^\+[1-9]\d{6,14}$/.test(s.from)) return "Pick the team phone number to send from.";
    if (!s.contactId && !s.leadId) return "This person has no lemlist contact or lead to text.";
  }
  return null;
}

/** Sends one message through lemlist's inbox. Real delivery — callers confirm with the rep first. */
export async function sendMessage(s: SendInput): Promise<void> {
  const err = sendError(s);
  if (err) throw new LemlistError(err, 400);
  if (s.channel === "email") {
    await lemlistFetch("/inbox/email", {
      method: "POST",
      body: JSON.stringify({
        sendUserId: s.sendUserId,
        sendUserEmail: s.sendUserEmail,
        sendUserMailboxId: s.mailboxId,
        ...(s.contactId ? { contactId: s.contactId } : { leadId: s.leadId }),
        ...(s.subject?.trim() ? { subject: s.subject.trim() } : {}),
        message: s.message,
        ...(s.cc?.length ? { cc: s.cc } : {}),
        ...(s.replyToActivityId ? { replyToActivityId: s.replyToActivityId } : {}),
      }),
    });
  } else if (s.channel === "linkedin") {
    await lemlistFetch("/inbox/linkedin", { method: "POST", body: JSON.stringify({ sendUserId: s.sendUserId, leadId: s.leadId, contactId: s.contactId, message: s.message }) });
  } else if (s.channel === "whatsapp") {
    await lemlistFetch("/inbox/whatsapp", {
      method: "POST",
      body: JSON.stringify({ sendUserId: s.sendUserId, sendUserWhatsappAccountId: s.whatsappAccountId, contactId: s.contactId, leadId: s.leadId, message: s.message }),
    });
  } else {
    await lemlistFetch("/inbox/sms", {
      method: "POST",
      body: JSON.stringify({ sendUserId: s.sendUserId, from: s.from, ...(s.contactId ? { contactId: s.contactId } : { leadId: s.leadId }), message: s.message }),
    });
  }
}

/* ---------------------------------------------------------------- drafts */

export type Draft = { id: string; channel: string; subject: string | null; preview: string; updatedAt: string | null };

export async function listDrafts(contactId: string, owner: string): Promise<Draft[]> {
  const res = await lemlistFetch<{ drafts?: { _id: string; channel: string; subject?: string; contentPreview?: string; updatedAt?: string }[] }>(
    `/inbox/${enc(contactId)}/drafts?draftOwner=${enc(owner)}`
  );
  return (res?.drafts ?? []).map((d) => ({ id: d._id, channel: d.channel, subject: d.subject ?? null, preview: d.contentPreview ?? "", updatedAt: d.updatedAt ?? null }));
}

export async function getDraft(contactId: string, draftId: string, owner: string): Promise<{ channel: string; subject: string | null; content: string }> {
  const res = await lemlistFetch<{ draft?: { channel: string; subject?: string; content?: string } }>(`/inbox/${enc(contactId)}/drafts/${enc(draftId)}?draftOwner=${enc(owner)}`);
  return { channel: res?.draft?.channel ?? "email", subject: res?.draft?.subject ?? null, content: res?.draft?.content ?? "" };
}

export async function createDraft(contactId: string, owner: string, d: { channel: "email" | "linkedin" | "whatsapp" | "sms"; content: string; subject?: string }): Promise<{ id: string }> {
  if (!d.content.trim()) throw new LemlistError("A draft needs some content.", 400);
  const res = await lemlistFetch<{ draftId: string }>(`/inbox/${enc(contactId)}/drafts?draftOwner=${enc(owner)}`, {
    method: "POST",
    body: JSON.stringify({ channel: d.channel, content: d.content, ...(d.channel === "email" && d.subject ? { subject: d.subject } : {}) }),
  });
  return { id: res.draftId };
}

export async function updateDraft(contactId: string, draftId: string, owner: string, d: { content?: string; subject?: string }): Promise<void> {
  await lemlistFetch(`/inbox/${enc(contactId)}/drafts/${enc(draftId)}?draftOwner=${enc(owner)}`, { method: "PATCH", body: JSON.stringify(d) });
}

export async function deleteDraft(contactId: string, draftId: string, owner: string): Promise<void> {
  await lemlistFetch(`/inbox/${enc(contactId)}/drafts/${enc(draftId)}?draftOwner=${enc(owner)}`, { method: "DELETE" });
}

/* ---------------------------------------------------------------- labels */

export type Label = { id: string; name: string; color: string | null };

export async function listLabels(): Promise<Label[]> {
  const res = await lemlistFetch<{ _id: string; name: string; color?: string }[] | null>("/inbox/labels");
  return (res ?? []).map((l) => ({ id: l._id, name: l.name, color: l.color ?? null }));
}

export async function getLabel(id: string): Promise<Label> {
  const l = await lemlistFetch<{ _id: string; name: string; color?: string }>(`/inbox/labels/${enc(id)}`);
  return { id: l._id, name: l.name, color: l.color ?? null };
}

export async function createLabel(name: string): Promise<Label> {
  if (!name.trim()) throw new LemlistError("Name the label.", 400);
  const l = await lemlistFetch<{ _id: string; name: string; color?: string }>("/inbox/labels", { method: "POST", body: JSON.stringify({ labelName: name.trim() }) });
  return { id: l._id, name: l.name, color: l.color ?? null };
}

export async function addLabels(contactId: string, labelIds: string[]): Promise<void> {
  await lemlistFetch(`/inbox/conversations/labels/${enc(contactId)}`, { method: "POST", body: JSON.stringify({ labelIds, appendLabels: true }) });
}

export async function removeLabels(contactId: string, labelIds: string[]): Promise<void> {
  await lemlistFetch(`/inbox/conversations/labels/${enc(contactId)}`, { method: "DELETE", body: JSON.stringify({ labelIds }) });
}

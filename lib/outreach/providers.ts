/* Mail providers for the outreach engine: Gmail and Microsoft 365, behind one interface so the
   engine (and its tests, which pass a fake) never care which one a mailbox uses.

   Facts relied on, from the providers' docs (checked 2026-10-26):
   - Gmail `users.messages.send` takes an RFC 2822 message base64url-encoded in `raw`; a reply
     groups into the thread when Subject matches and In-Reply-To/References follow RFC 2822 (the
     message resource's `threadId` is set too). developers.google.com/workspace/gmail/api/guides/sending
   - Gmail `users.history.list` with a too-old `startHistoryId` answers 404 and you must full-sync;
     history ids typically last a week, sometimes only hours. …/reference/rest/v1/users.history/list
   - Graph `/me/sendMail` accepts base64 MIME (Content-Type text/plain) and answers 202 with no
     body — no message id — so the engine sets its own Message-ID and looks the sent item up by
     internetMessageId to learn the conversation. learn.microsoft.com/graph/api/user-sendmail
   Access tokens are cached in memory per mailbox; refresh tokens stay encrypted in the database. */
import { decryptSecret } from "./crypto";
import { buildMime, newMessageId, type MimeInput } from "./mime";
import type { Mailbox } from "@/lib/db/schema";

export class MailboxAuthError extends Error {}
export class TransientSendError extends Error {}

export type SendResult = { providerMessageId: string | null; rfcMessageId: string; threadId: string | null };
export type InboundMail = {
  providerId: string;
  threadId: string | null;
  rfcMessageId: string | null;
  inReplyTo: string | null;
  references: string[];
  from: string;
  subject: string;
  text: string;
  date: string | null;
  autoSubmitted: boolean;
};
export type PollResult = { messages: InboundMail[]; cursor: string | null };

export interface MailProvider {
  send(mailbox: Mailbox, msg: Omit<MimeInput, "messageId">, opts: { threadId?: string | null }): Promise<SendResult>;
  poll(mailbox: Mailbox, cursor: string | null): Promise<PollResult>;
}

/* ---------------------------------------------------------------- shared OAuth */

const tokenCache = new Map<string, { token: string; exp: number }>();

async function accessToken(mailbox: Mailbox, endpoint: string, params: Record<string, string>): Promise<string> {
  const hit = tokenCache.get(mailbox.id);
  if (hit && hit.exp > Date.now() + 60_000) return hit.token;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...params, grant_type: "refresh_token", refresh_token: decryptSecret(mailbox.refreshTokenEnc) }),
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !j.access_token) {
    if (res.status >= 500) throw new TransientSendError(`token refresh failed (${res.status})`);
    throw new MailboxAuthError(`The mailbox's sign-in no longer works (${j.error ?? res.status}). Reconnect it.`);
  }
  tokenCache.set(mailbox.id, { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3000) * 1000 });
  return j.access_token;
}

async function call<T>(url: string, token: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
  if (res.status === 401 || res.status === 403) throw new MailboxAuthError(`The mailbox refused the request (${res.status}). Reconnect it.`);
  if (res.status === 429 || res.status >= 500) throw new TransientSendError(`provider busy (${res.status})`);
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(`provider error ${res.status}: ${text.slice(0, 200)}`), { status: res.status });
  return (text ? JSON.parse(text) : null) as T;
}

const header = (hs: { name: string; value: string }[] | undefined, n: string) => hs?.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value ?? null;
const ids = (v: string | null) => (v ? v.match(/<[^>]+>/g) ?? [] : []);
const isAuto = (hs: { name: string; value: string }[] | undefined, subject: string) => {
  const auto = header(hs, "Auto-Submitted");
  return Boolean((auto && auto.toLowerCase() !== "no") || header(hs, "X-Autoreply") || header(hs, "X-Autorespond") || /^(out of office|automatic reply|auto(matic)?[- ]reply)/i.test(subject));
};

/* ---------------------------------------------------------------- Gmail */

const G = "https://gmail.googleapis.com/gmail/v1/users/me";
type GMsg = { id: string; threadId: string; snippet?: string; internalDate?: string; payload?: { headers?: { name: string; value: string }[]; mimeType?: string; body?: { data?: string }; parts?: GMsg["payload"][] } };

function gText(p: GMsg["payload"]): string {
  if (!p) return "";
  if (p.mimeType === "text/plain" && p.body?.data) return Buffer.from(p.body.data, "base64url").toString("utf8");
  for (const c of p.parts ?? []) {
    const t = gText(c);
    if (t) return t;
  }
  return "";
}

export const gmailProvider: MailProvider = {
  async send(mailbox, msg, opts) {
    const token = await accessToken(mailbox, "https://oauth2.googleapis.com/token", { client_id: process.env.GOOGLE_CLIENT_ID ?? "", client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "" });
    const messageId = newMessageId(mailbox.email);
    const raw = Buffer.from(buildMime({ ...msg, messageId }), "utf8").toString("base64url");
    const sent = await call<{ id: string; threadId: string }>(`${G}/messages/send`, token, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ raw, ...(opts.threadId ? { threadId: opts.threadId } : {}) }),
    });
    // Gmail may rewrite Message-ID; read back the one recipients actually see.
    const meta = await call<GMsg>(`${G}/messages/${sent.id}?format=metadata&metadataHeaders=Message-ID`, token).catch(() => null);
    return { providerMessageId: sent.id, rfcMessageId: header(meta?.payload?.headers, "Message-ID") ?? messageId, threadId: sent.threadId };
  },

  async poll(mailbox, cursor) {
    const token = await accessToken(mailbox, "https://oauth2.googleapis.com/token", { client_id: process.env.GOOGLE_CLIENT_ID ?? "", client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "" });
    let msgIds: string[] = [];
    let next: string | null = cursor;
    try {
      if (!cursor) throw Object.assign(new Error("no cursor"), { status: 404 });
      let page: string | undefined;
      do {
        const h = await call<{ history?: { messagesAdded?: { message: { id: string } }[] }[]; historyId?: string; nextPageToken?: string }>(
          `${G}/history?startHistoryId=${cursor}&historyTypes=messageAdded${page ? `&pageToken=${page}` : ""}`,
          token
        );
        for (const x of h.history ?? []) for (const a of x.messagesAdded ?? []) msgIds.push(a.message.id);
        next = h.historyId ?? next;
        page = h.nextPageToken;
      } while (page);
    } catch (e) {
      if ((e as { status?: number }).status !== 404) throw e;
      // Expired or missing cursor: re-read the last 3 days of inbox, then resume from "now".
      const list = await call<{ messages?: { id: string }[] }>(`${G}/messages?q=${encodeURIComponent("in:inbox newer_than:3d")}&maxResults=200`, token);
      msgIds = (list.messages ?? []).map((m) => m.id);
      next = (await call<{ historyId: string }>(`${G}/profile`, token)).historyId;
    }
    const messages: InboundMail[] = [];
    for (const id of [...new Set(msgIds)].slice(0, 200)) {
      const m = await call<GMsg>(`${G}/messages/${id}?format=full`, token).catch(() => null);
      if (!m) continue;
      const hs = m.payload?.headers;
      const subject = header(hs, "Subject") ?? "";
      messages.push({
        providerId: m.id,
        threadId: m.threadId,
        rfcMessageId: header(hs, "Message-ID"),
        inReplyTo: ids(header(hs, "In-Reply-To"))[0] ?? null,
        references: ids(header(hs, "References")),
        from: header(hs, "From") ?? "",
        subject,
        text: gText(m.payload) || m.snippet || "",
        date: m.internalDate ? new Date(Number(m.internalDate)).toISOString() : null,
        autoSubmitted: isAuto(hs, subject),
      });
    }
    return { messages, cursor: next };
  },
};

/* ---------------------------------------------------------------- Microsoft 365 */

const MS = "https://graph.microsoft.com/v1.0/me";
const msTokenEndpoint = () => `https://login.microsoftonline.com/${process.env.MS_TENANT_ID || "common"}/oauth2/v2.0/token`;
const msParams = () => ({ client_id: process.env.MS_CLIENT_ID ?? "", client_secret: process.env.MS_CLIENT_SECRET ?? "", scope: "offline_access Mail.Send Mail.Read User.Read" });
type MsMsg = {
  id: string;
  conversationId?: string;
  internetMessageId?: string;
  subject?: string;
  bodyPreview?: string;
  body?: { content?: string; contentType?: string };
  from?: { emailAddress?: { address?: string; name?: string } };
  receivedDateTime?: string;
  internetMessageHeaders?: { name: string; value: string }[];
  "@removed"?: unknown;
};

export const microsoftProvider: MailProvider = {
  async send(mailbox, msg) {
    const token = await accessToken(mailbox, msTokenEndpoint(), msParams());
    const messageId = newMessageId(mailbox.email);
    await call(`${MS}/sendMail`, token, { method: "POST", headers: { "Content-Type": "text/plain" }, body: Buffer.from(buildMime({ ...msg, messageId }), "utf8").toString("base64") });
    // 202 carries no id: find the sent item by the Message-ID we set (best effort — delivery is async).
    const found = await call<{ value?: MsMsg[] }>(
      `${MS}/mailFolders/sentitems/messages?$filter=${encodeURIComponent(`internetMessageId eq '${messageId.replace(/'/g, "''")}'`)}&$select=id,conversationId,internetMessageId`,
      token
    ).catch(() => null);
    const m = found?.value?.[0];
    return { providerMessageId: m?.id ?? null, rfcMessageId: m?.internetMessageId ?? messageId, threadId: m?.conversationId ?? null };
  },

  async poll(mailbox, cursor) {
    const token = await accessToken(mailbox, msTokenEndpoint(), msParams());
    let url = cursor ?? `${MS}/mailFolders/inbox/messages/delta?$select=id,conversationId,internetMessageId,subject,bodyPreview,body,from,receivedDateTime,internetMessageHeaders`;
    const messages: InboundMail[] = [];
    let next: string | null = cursor;
    for (let i = 0; i < 20 && url; i++) {
      let page: { value?: MsMsg[]; "@odata.nextLink"?: string; "@odata.deltaLink"?: string };
      try {
        page = await call(url, token, { headers: { Prefer: 'outlook.body-content-type="text"' } });
      } catch (e) {
        // An expired delta token answers 410 (Gone): start a fresh delta round.
        if ((e as { status?: number }).status === 410 && cursor) return microsoftProvider.poll(mailbox, null);
        throw e;
      }
      for (const m of page.value ?? []) {
        if (m["@removed"]) continue;
        const hs = m.internetMessageHeaders;
        const subject = m.subject ?? "";
        messages.push({
          providerId: m.id,
          threadId: m.conversationId ?? null,
          rfcMessageId: m.internetMessageId ?? null,
          inReplyTo: ids(header(hs, "In-Reply-To"))[0] ?? null,
          references: ids(header(hs, "References")),
          from: m.from?.emailAddress?.address ?? "",
          subject,
          text: m.body?.content ?? m.bodyPreview ?? "",
          date: m.receivedDateTime ?? null,
          autoSubmitted: isAuto(hs, subject),
        });
      }
      url = page["@odata.nextLink"] ?? "";
      if (page["@odata.deltaLink"]) next = page["@odata.deltaLink"];
    }
    // The first delta round returns the whole inbox; only messages from the last 3 days matter.
    const since = Date.now() - 3 * 86_400_000;
    return { messages: cursor ? messages : messages.filter((m) => !m.date || Date.parse(m.date) >= since), cursor: next };
  },
};

export const providerFor = (p: string): MailProvider => (p === "microsoft" ? microsoftProvider : gmailProvider);

/* Builds the RFC 2822/2045 message the engine sends through Gmail (users.messages.send takes it
   base64url-encoded in `raw`) and Microsoft Graph (/me/sendMail takes it base64-encoded with
   Content-Type text/plain). Building MIME ourselves lets the engine set the headers it relies on
   on both providers: its own Message-ID, In-Reply-To/References for threading, and
   List-Unsubscribe + List-Unsubscribe-Post for one-click unsubscribe (RFC 8058). */
import { randomBytes } from "node:crypto";

/** RFC 2047 encoded-word for header text that isn't plain ASCII. */
export function encodeHeader(v: string): string {
  return /^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, "utf8").toString("base64")}?=`;
}

const addr = (a: { name?: string | null; email: string }) => (a.name ? `${encodeHeader(a.name.replace(/["\\]/g, ""))} <${a.email}>` : a.email);
const wrap76 = (b64: string) => b64.replace(/.{1,76}/g, "$&\r\n").trimEnd();
const noCrlf = (v: string) => v.replace(/[\r\n]+/g, " ");

export function newMessageId(fromEmail: string): string {
  const domain = fromEmail.split("@")[1] || "gtm-engine.local";
  return `<${Date.now().toString(36)}.${randomBytes(9).toString("hex")}@${domain}>`;
}

export type MimeInput = {
  from: { name?: string | null; email: string };
  to: string;
  subject: string;
  text: string;
  html: string;
  messageId: string;
  inReplyTo?: string | null;
  references?: string[];
  headers?: Record<string, string>;
};

export function buildMime(m: MimeInput): string {
  const boundary = `b_${randomBytes(12).toString("hex")}`;
  const head: [string, string][] = [
    ["From", addr(m.from)],
    ["To", noCrlf(m.to)],
    ["Subject", encodeHeader(noCrlf(m.subject))],
    ["Date", new Date().toUTCString().replace("GMT", "+0000")],
    ["Message-ID", m.messageId],
    ...(m.inReplyTo ? ([["In-Reply-To", m.inReplyTo]] as [string, string][]) : []),
    ...(m.references?.length ? ([["References", m.references.join(" ")]] as [string, string][]) : []),
    ...Object.entries(m.headers ?? {}).map(([k, v]) => [k, noCrlf(v)] as [string, string]),
    ["MIME-Version", "1.0"],
    ["Content-Type", `multipart/alternative; boundary="${boundary}"`],
  ];
  const part = (type: string, body: string) =>
    `--${boundary}\r\nContent-Type: ${type}; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap76(Buffer.from(body, "utf8").toString("base64"))}\r\n`;
  return `${head.map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n${part("text/plain", m.text)}${part("text/html", m.html)}--${boundary}--\r\n`;
}

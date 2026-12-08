/* Secrets the outreach engine keeps (docs/outreach-engine.md):
   - mailbox refresh tokens, AES-256-GCM encrypted with MAILBOX_TOKEN_KEY (32 bytes, base64 or hex);
   - HMAC signatures for tracking pixels, click redirects and unsubscribe links, keyed with
     OUTREACH_TRACKING_SECRET (falls back to CRON_SECRET) so a link can't be forged or turned into
     an open redirect. */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

function tokenKey(): Buffer {
  const raw = process.env.MAILBOX_TOKEN_KEY ?? "";
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("MAILBOX_TOKEN_KEY must be 32 random bytes (base64 or hex) — mailboxes can't be connected without it.");
  return key;
}

export function tokenKeyConfigured(): boolean {
  try {
    tokenKey();
    return true;
  } catch {
    return false;
  }
}

/** iv.tag.ciphertext, each base64url. */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", tokenKey(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64url")).join(".");
}

export function decryptSecret(blob: string): string {
  const [iv, tag, enc] = blob.split(".").map((p) => Buffer.from(p, "base64url"));
  if (!iv || !tag || !enc) throw new Error("Stored mailbox token is malformed.");
  const d = createDecipheriv("aes-256-gcm", tokenKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}

function trackingKey(): string {
  const k = process.env.OUTREACH_TRACKING_SECRET || process.env.CRON_SECRET;
  if (!k) throw new Error("Set OUTREACH_TRACKING_SECRET (or CRON_SECRET) to sign tracking links.");
  return k;
}

export const newTrackingToken = () => randomBytes(18).toString("base64url");

export function sign(value: string): string {
  return createHmac("sha256", trackingKey()).update(value).digest("base64url").slice(0, 22);
}

export function verifySignature(value: string, sig: string): boolean {
  const expected = Buffer.from(sign(value));
  const got = Buffer.from(sig ?? "");
  return expected.length === got.length && timingSafeEqual(expected, got);
}

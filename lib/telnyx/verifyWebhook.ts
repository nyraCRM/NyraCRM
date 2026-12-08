/* Telnyx's real webhook signature scheme — Ed25519 over "timestamp|body", the
   Telnyx-Signature-Ed25519 + Telnyx-Timestamp headers, base64 public key from Portal -> Keys &
   Credentials -> Public Key. This is deliberately NOT client.webhooks.unwrap() from the `telnyx`
   npm package: that method is generated from Telnyx's OpenAPI spec and delegates to the generic
   "standardwebhooks" library (Svix's spec — webhook-id/webhook-signature/webhook-timestamp
   headers, a different signing scheme entirely), so it fails to verify every genuine Telnyx
   delivery — confirmed live: every real webhook during testing logged "No matching signature
   found" from that library, meaning app/api/telnyx/webhook/route.ts's whole event dispatch (both
   PowerDial's call events and inbound SMS ingestion) was silently never running. The package does
   ship a correct native Ed25519 verifier (lib/webhooks.js's unwrapWebhook/TelnyxWebhook) but
   doesn't re-export it from any public entry point (not in index.js/client.js), so it isn't
   safely importable — this is a small, self-contained port of that same verification logic using
   Node's own crypto.subtle, no dependency on telnyx's internal file layout. */
import { webcrypto } from "node:crypto";

function getHeader(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

/** Returns true only for a genuinely valid, fresh (5-minute tolerance, matching Telnyx's own
 *  reference implementation) signature. Any malformed input (missing headers, wrong key/signature
 *  byte length, a stale timestamp) returns false rather than throwing — callers treat "couldn't
 *  verify" and "verification failed" the same way. */
export async function verifyTelnyxSignature(body: string, headers: Record<string, string>, publicKeyBase64: string): Promise<boolean> {
  const signatureHeader = getHeader(headers, "telnyx-signature-ed25519");
  const timestampHeader = getHeader(headers, "telnyx-timestamp");
  if (!signatureHeader || !timestampHeader) return false;

  const webhookTime = parseInt(timestampHeader, 10);
  if (!Number.isFinite(webhookTime) || Math.abs(Math.floor(Date.now() / 1000) - webhookTime) > 300) return false;

  const keyBytes = Buffer.from(publicKeyBase64, "base64");
  const signatureBytes = Buffer.from(signatureHeader, "base64");
  if (keyBytes.length !== 32 || signatureBytes.length !== 64) return false;

  const signedPayload = Buffer.from(`${timestampHeader}|${body}`, "utf8");
  try {
    const cryptoKey = await webcrypto.subtle.importKey("raw", keyBytes, { name: "Ed25519" }, false, ["verify"]);
    return await webcrypto.subtle.verify("Ed25519", cryptoKey, signatureBytes, signedPayload);
  } catch {
    return false;
  }
}

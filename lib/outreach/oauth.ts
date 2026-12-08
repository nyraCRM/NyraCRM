/* Connecting a rep's own mailbox (docs/outreach-engine.md "Setup"): the consent URL and the code
   exchange for Gmail and Microsoft 365. Separate from Google sign-in (lib/auth/google.ts), which
   asks for no mail scopes and no refresh token. */

export type MailboxProviderId = "google" | "microsoft";
export const isMailboxProvider = (p: string): p is MailboxProviderId => p === "google" || p === "microsoft";

const msBase = () => `https://login.microsoftonline.com/${process.env.MS_TENANT_ID || "common"}/oauth2/v2.0`;
const GOOGLE_SCOPES = "openid email profile https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly";
const MS_SCOPES = "openid email offline_access User.Read Mail.Send Mail.Read";

export function mailboxProviderConfigured(p: MailboxProviderId): boolean {
  return p === "google" ? Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) : Boolean(process.env.MS_CLIENT_ID && process.env.MS_CLIENT_SECRET);
}

export const callbackUrl = (p: MailboxProviderId, origin: string) => `${origin}/api/mailboxes/${p}/callback`;

export function consentUrl(p: MailboxProviderId, origin: string, state: string): string {
  if (p === "google") {
    const q = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      redirect_uri: callbackUrl(p, origin),
      response_type: "code",
      scope: GOOGLE_SCOPES,
      state,
      access_type: "offline",
      prompt: "consent", // without it Google omits the refresh token on a repeat connect
      include_granted_scopes: "true",
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
  }
  const q = new URLSearchParams({ client_id: process.env.MS_CLIENT_ID!, redirect_uri: callbackUrl(p, origin), response_type: "code", response_mode: "query", scope: MS_SCOPES, state, prompt: "select_account" });
  return `${msBase()}/authorize?${q}`;
}

/** Exchanges the code; returns the mailbox address and a refresh token, or throws a sentence. */
export async function exchangeMailboxCode(p: MailboxProviderId, code: string, origin: string): Promise<{ email: string; name: string | null; refreshToken: string }> {
  const google = p === "google";
  const res = await fetch(google ? "https://oauth2.googleapis.com/token" : `${msBase()}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: (google ? process.env.GOOGLE_CLIENT_ID : process.env.MS_CLIENT_ID)!,
      client_secret: (google ? process.env.GOOGLE_CLIENT_SECRET : process.env.MS_CLIENT_SECRET)!,
      redirect_uri: callbackUrl(p, origin),
      grant_type: "authorization_code",
      ...(google ? {} : { scope: MS_SCOPES }),
    }),
  });
  const tok = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; scope?: string; error_description?: string };
  if (!res.ok || !tok.access_token) throw new Error(tok.error_description || "The provider refused the connection.");
  if (!tok.refresh_token) throw new Error("No refresh token came back — remove the app's access in your account settings and connect again.");
  if (google && !(/gmail\.send/.test(tok.scope ?? "") && /gmail\.readonly/.test(tok.scope ?? ""))) throw new Error("Gmail send and read permissions are both needed — tick both Gmail boxes on the consent screen.");

  const me = await fetch(google ? "https://openidconnect.googleapis.com/v1/userinfo" : "https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName,displayName", {
    headers: { Authorization: `Bearer ${tok.access_token}` },
  });
  const info = (await me.json().catch(() => ({}))) as { email?: string; name?: string; mail?: string; userPrincipalName?: string; displayName?: string };
  const email = (google ? info.email : info.mail || info.userPrincipalName)?.toLowerCase();
  if (!me.ok || !email) throw new Error("Couldn't read the mailbox address.");
  return { email, name: (google ? info.name : info.displayName) ?? null, refreshToken: tok.refresh_token };
}

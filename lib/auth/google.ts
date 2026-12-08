/* Google SSO (OAuth 2.0 / OpenID Connect) — the second login provider.
   Hand-rolled against Google's endpoints (no NextAuth) to stay portable and to avoid betting the
   auth floor on library compatibility with this fork's renamed `proxy` convention.

   Activates only when GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET are set; the login page hides the
   Google button otherwise. Restrict sign-ins to a Workspace domain with GOOGLE_ALLOWED_DOMAIN. */

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo";

export function googleConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export function googleAllowedDomain(): string | null {
  return process.env.GOOGLE_ALLOWED_DOMAIN || null;
}

/** Build the consent-screen URL. `state` is an anti-CSRF token echoed back to the callback. */
export function getGoogleAuthUrl(redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    access_type: "online",
    prompt: "select_account",
  });
  const hd = googleAllowedDomain();
  if (hd) params.set("hd", hd); // hints Google to the org domain (not a security guarantee)
  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

export type GoogleProfile = {
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  hd?: string;
};

/** Exchange the auth code and fetch the verified profile. Returns null on any failure. */
export async function exchangeGoogleCode(
  code: string,
  redirectUri: string
): Promise<GoogleProfile | null> {
  const tokenRes = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  if (!tokenRes.ok) return null;
  const tokens = (await tokenRes.json()) as { access_token?: string };
  if (!tokens.access_token) return null;

  // Profile comes straight from Google over TLS with the freshly-issued token, so it's trusted.
  const infoRes = await fetch(USERINFO_ENDPOINT, {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!infoRes.ok) return null;
  const profile = (await infoRes.json()) as GoogleProfile;

  if (!profile.sub || !profile.email) return null;
  if (profile.email_verified === false) return null;
  const allowed = googleAllowedDomain();
  if (allowed && profile.hd !== allowed) return null; // enforce the org domain

  return profile;
}

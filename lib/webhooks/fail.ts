/* Every inbound webhook failure goes through here, so Vercel's runtime logs show WHY a delivery
   failed (`[webhook:traxio] 401 X-Traxio-Signature doesn't match TRAXIO_WEBHOOK_SECRET`) instead
   of a bare `POST 401`. Logged at error level so it's red and filterable in the Vercel log view.
   Never pass a secret, token or signature in `extra` — it lands in the logs verbatim. */
export function webhookFail(source: string, status: number, message: string, extra: Record<string, unknown> = {}): Response {
  console.error(`[webhook:${source}] ${status} ${message}`, ...(Object.keys(extra).length ? [JSON.stringify(extra)] : []));
  return Response.json({ ok: false, message, ...extra }, { status });
}

/** Why a shared-secret token check failed (null = authorized). Used by the routes that take the
 *  secret as `?token=` / `X-Webhook-Token` and compare it against one env var. */
export function tokenAuthError(req: Request, envName: string): string | null {
  const secret = process.env[envName];
  if (!secret) return `${envName} is not set on this deployment — add it in Vercel and redeploy`;
  const token = new URL(req.url).searchParams.get("token") ?? req.headers.get("x-webhook-token");
  if (!token) return "no token — pass ?token=<secret> or an X-Webhook-Token header";
  if (token !== secret) return `token doesn't match ${envName}`;
  return null;
}

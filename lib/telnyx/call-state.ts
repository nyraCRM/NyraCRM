import { SignJWT, jwtVerify } from "jose";

type PowerDialState = { pd: 1; uid: string; par?: number; rg?: string };
type PstnState = { parentId: string; conferenceId: string; leadId?: string };

type CallStates = { agent: PowerDialState; pstn: PstnState };
const ISSUER = "nyra-telnyx";

function signingKey() {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("PowerDial requires workspace authentication.");
  return new TextEncoder().encode(secret);
}

export async function signTelnyxCallState<K extends keyof CallStates>(kind: K, state: CallStates[K]): Promise<string> {
  const token = await new SignJWT({ state })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(ISSUER)
    .setAudience(kind)
    .setIssuedAt()
    .setExpirationTime(kind === "agent" ? "2m" : "2h")
    .sign(signingKey());
  return Buffer.from(token).toString("base64");
}

export async function readTelnyxCallState<K extends keyof CallStates>(kind: K, raw: string | undefined): Promise<CallStates[K] | null> {
  if (!raw) return null;
  try {
    const { payload } = await jwtVerify(Buffer.from(raw, "base64").toString("utf8"), signingKey(), {
      algorithms: ["HS256"],
      issuer: ISSUER,
      audience: kind,
      requiredClaims: ["exp", "iat"],
    });
    return payload.state as CallStates[K];
  } catch {
    return null;
  }
}

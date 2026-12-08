/* Stateless session tokens (JWT in an httpOnly cookie), per Next 16's native auth guide.
   Jose is Edge- and Node-compatible and pure (portable — no @vercel/*). The payload carries the
   minimum needed to authorize a request; the fresh role/active flag is re-read from the DB in the
   DAL so a deactivation or role change takes effect without waiting for the token to expire. */
import { SignJWT, jwtVerify } from "jose";
import { SESSION_TTL_SECONDS, type Role } from "./constants";

export type SessionPayload = {
  sub: string; // user id
  email: string;
  name: string;
  role: Role;
};

function key(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  return new TextEncoder().encode(secret);
}

export async function encryptSession(payload: SessionPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(key());
}

export async function decryptSession(token: string | undefined): Promise<SessionPayload | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] });
    if (!payload.sub || !payload.email) return null;
    return {
      sub: String(payload.sub),
      email: String(payload.email),
      name: String(payload.name ?? ""),
      role: payload.role as Role,
    };
  } catch {
    return null; // expired / tampered / wrong secret
  }
}

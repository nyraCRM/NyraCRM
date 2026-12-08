/* Password hashing — bcryptjs (pure JS, no native build) so it runs anywhere the app does
   (Vercel now, Cloud Run later). SSO-only users have a null hash and can't password-login. */
import bcrypt from "bcryptjs";

const ROUNDS = 10;

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, ROUNDS);
}

export async function verifyPassword(plain: string, hash: string | null | undefined): Promise<boolean> {
  if (!hash) return false;
  return bcrypt.compare(plain, hash);
}

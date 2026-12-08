/* Demo mode is available only with no database. A database-backed workspace without a
   session secret fails closed in the proxy and the data access layer. */
import { hasDb } from "@/lib/db/client";

export {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  ROLES,
  DEMO_USER,
  type Role,
  type CurrentUser,
} from "./constants";

/** Real auth is enforced only when we can both verify a session and store users. */
export function authEnabled(): boolean {
  return hasDb() && Boolean(process.env.SESSION_SECRET);
}

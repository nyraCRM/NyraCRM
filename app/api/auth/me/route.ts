/* Current user for client components (the shell reads this to render the account menu). */
import { getCurrentUser } from "@/lib/auth/dal";

export const runtime = "nodejs";

export async function GET() {
  const user = await getCurrentUser();
  return Response.json({ user });
}

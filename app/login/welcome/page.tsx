import { requireUser } from "@/lib/auth/dal";
import LoginSplash from "@/components/auth/LoginSplash";

export const dynamic = "force-dynamic";

export default async function WelcomePage() {
  await requireUser();
  return <LoginSplash />;
}

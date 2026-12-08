import { redirect } from "next/navigation";
import LoginForm from "@/components/auth/LoginForm";
import { authEnabled } from "@/lib/auth/config";
import { googleConfigured } from "@/lib/auth/google";
import { getCurrentUser } from "@/lib/auth/dal";

// Auth state depends on env + cookies at request time — never prerender this to a fixed redirect.
export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  // No auth configured → login is meaningless; the app is an open demo. Send them in.
  if (!authEnabled()) redirect("/o/assistant");
  // Already signed in.
  if (await getCurrentUser()) redirect("/o/assistant");

  const { error } = await searchParams;
  const errorText =
    error === "google"
      ? "Google sign-in isn't configured on this deployment."
      : error === "denied"
        ? "That Google account isn't allowed. Ask an admin to invite you."
        : error === "oauth"
          ? "Google sign-in failed. Please try again."
          : undefined;

  return (
    <main
      style={{
        minHeight: "100dvh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "var(--bg)",
        padding: "24px",
      }}
    >
      <div style={{ width: "100%", maxWidth: 380 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 22 }}>
          <span className="crm-brand-mark" aria-hidden="true" />
          <div>
            <div style={{ fontWeight: 700, fontSize: 17, letterSpacing: "0.035em", textTransform: "uppercase", fontFamily: "var(--font-display)" }}>Nyra</div>
            <div style={{ fontSize: 12, color: "var(--t55)" }}>Sign in to your workspace</div>
          </div>
        </div>
        <div className="card" style={{ padding: 20 }}>
          <LoginForm googleEnabled={googleConfigured()} initialError={errorText} />
        </div>
        <p style={{ fontSize: 11, color: "var(--t40)", marginTop: 14, textAlign: "center" }}>
          CRM workspace · access by invitation
        </p>
      </div>
    </main>
  );
}

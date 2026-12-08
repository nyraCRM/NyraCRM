/* Public unsubscribe page for engine emails (no sign-in — proxy.ts doesn't cover /u). Shows a
   confirm button that POSTs to /api/t/u/[token]; nothing changes on a plain page load. */
import { verifySignature } from "@/lib/outreach/crypto";

export const dynamic = "force-dynamic";
export const metadata = { title: "Unsubscribe", robots: { index: false } };

const FONT = "'TT Interphases Pro', Inter, -apple-system, sans-serif";

export default async function UnsubscribePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ s?: string; done?: string }> }) {
  const { token } = await params;
  const { s = "", done } = await searchParams;
  const valid = verifySignature(`u:${token}`, s);
  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "#FAFAF7", fontFamily: FONT, color: "#0A0A14", padding: 16 }}>
      <div style={{ maxWidth: 420, background: "#FFFFFF", borderRadius: 14, boxShadow: "0 1px 12px rgba(0,0,0,0.06)", border: "1px solid rgba(0,0,0,0.06)", padding: 32, textAlign: "center" }}>
        {!valid ? (
          <p style={{ margin: 0 }}>This unsubscribe link isn&apos;t valid. Reply to the email and ask to be removed — we&apos;ll do it by hand.</p>
        ) : done ? (
          <>
            <h1 style={{ fontSize: 22, fontWeight: 600, letterSpacing: "-0.025em", margin: "0 0 8px" }}>
              You&apos;re unsubscribed. <em style={{ color: "#6B6878" }}>No more emails.</em>
            </h1>
            <p style={{ margin: 0, color: "#969696", fontSize: 14 }}>It takes effect straight away.</p>
          </>
        ) : (
          <form method="post" action={`/api/t/u/${encodeURIComponent(token)}?s=${encodeURIComponent(s)}`}>
            <h1 style={{ fontSize: 22, fontWeight: 600, letterSpacing: "-0.025em", margin: "0 0 16px" }}>Stop these emails?</h1>
            <button type="submit" style={{ background: "#0A0A14", color: "#fff", border: 0, borderRadius: 999, padding: "12px 28px", fontWeight: 600, fontFamily: FONT, cursor: "pointer" }}>
              Unsubscribe
            </button>
          </form>
        )}
      </div>
    </main>
  );
}

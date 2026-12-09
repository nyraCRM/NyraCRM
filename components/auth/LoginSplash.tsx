"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import styles from "./LoginSplash.module.css";

export default function LoginSplash() {
  const router = useRouter();

  useEffect(() => {
    router.prefetch("/o/assistant");
    const timer = window.setTimeout(() => router.replace("/o/assistant"), 3000);
    return () => window.clearTimeout(timer);
  }, [router]);

  return (
    <main className={styles.splash} aria-label="Signing in to Nyra">
      <div className={styles.content} role="status">
        <span className={`crm-brand-mark ${styles.mark}`} aria-hidden="true" />
        <span className={styles.name}>Nyra</span>
        <span className={styles.status}>Opening your workspace…</span>
        <noscript><a href="/o/assistant">Continue to your workspace</a></noscript>
      </div>
    </main>
  );
}

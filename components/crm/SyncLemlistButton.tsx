"use client";
/* Outreach dashboard's "Sync Lemlist" button — previously decorative (no onClick at all). The
   webhook is still the real, primary path for lemlist data landing here; this is a manual backstop
   for "I don't want to wait for the daily cron," not something that should ever be *required*. See
   app/o/dashboard-actions.ts's syncLemlistNow for what actually runs. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./icons";
import { syncLemlistNow } from "@/app/o/dashboard-actions";

export default function SyncLemlistButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  function onClick() {
    setMessage(null);
    start(async () => {
      const res = await syncLemlistNow();
      if (!res.ok) {
        setMessage(res.error);
        return;
      }
      const { inserted, disqualifiedForEndedCadence } = res.data;
      setMessage(
        inserted === 0 && disqualifiedForEndedCadence === 0
          ? "Up to date — nothing new."
          : `Pulled ${inserted} new activit${inserted === 1 ? "y" : "ies"}` +
              (disqualifiedForEndedCadence > 0
                ? `, disqualified ${disqualifiedForEndedCadence} lead${disqualifiedForEndedCadence === 1 ? "" : "s"} for ended cadences.`
                : ".")
      );
      router.refresh();
    });
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
      <button type="button" className="pillbtn" onClick={onClick} disabled={pending}>
        <Icon name="link" />
        {pending ? "Syncing…" : "Sync Lemlist"}
      </button>
      {message && <span style={{ fontSize: 11.5, color: "var(--t55)" }}>{message}</span>}
    </span>
  );
}

import { IntegrationActions } from "@/components/crm/integrations/Actions";
import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { Hero } from "@/components/crm/primitives";
import DialCsvImportModal from "@/components/crm/DialCsvImportModal";
import PowerDialQueue from "@/components/crm/PowerDialQueue";
import DialpadWorkspace from "@/components/crm/DialpadWorkspace";
import CallCostsPanel from "@/components/crm/CallCostsPanel";
import CallsTable from "@/components/crm/CallsTable";
import { listCallLog } from "@/lib/data/calls";
import { listMessageViews } from "@/lib/data/messages";
import { getMyQueue } from "@/app/o/calls/queue-actions";
import { twilioConfigured, twilioSmsConfigured } from "@/lib/twilio/client";
import { telnyxPowerDialConfigured, telnyxSmsConfigured } from "@/lib/telnyx/client";
import { getAccountBalance } from "@/lib/twilio/costs";
import { fmtMoney } from "@/lib/twilio/money";
import { hasDb } from "@/lib/db/client";

export const dynamic = "force-dynamic";
// M171 — the dial-queue CSV import (DialCsvImportModal -> importDialQueueCsv, a Server Action
// this route calls) could run past Vercel's 10s default Function timeout on a realistically-sized
// CSV before import-dials.ts was batched to fix that at the root; kept as a second line of defense
// for a very large import, same reasoning app/o/leads/page.tsx's identical export already has for
// its own CSV/Lemlist import actions.
export const maxDuration = 60;

const TABS = [
  { key: "dialpad", label: "Dialpad" },
  { key: "queue", label: "Call queue" },
  { key: "costs", label: "Call costs" },
  { key: "log", label: "Call log" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

export default async function CallsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; region?: string }>;
}) {
  const { tab: rawTab, region } = await searchParams;
  const tab: TabKey = TABS.some((t) => t.key === rawTab) ? (rawTab as TabKey) : "dialpad";

  const [rows, result, balance, messageRows] = await Promise.all([
    listCallLog(),
    getMyQueue(region),
    // Nav-level indicator, visible regardless of tab — deliberately fetched on every load rather
    // than only when the Costs tab is open (unlike CallCostsPanel's own on-demand fetch); a plain
    // client.balance.fetch() is a single cheap Twilio REST call, and .catch(() => null) means an
    // outage here just hides the chip instead of breaking the page.
    twilioConfigured() ? getAccountBalance().catch(() => null) : Promise.resolve(null),
    // Messages inbox, folded into the Dialpad tab (used to be its own /o/messages page — merged
    // here since the Dialpad tab has a lot of unused width next to the centered dial pad).
    listMessageViews(),
  ]);
  const twilioEnabled = twilioConfigured();
  const telnyxPowerDialEnabled = telnyxPowerDialConfigured();
  const twilioSmsEnabled = twilioSmsConfigured();
  const telnyxSmsEnabled = telnyxSmsConfigured();

  return (
    <>
      <Hero
        eyebrow={<>Calls · native power-dial queue</>}
        lead="Dial,"
        res="log the outcome."
        stats="Free-dial any number, work your call queue with live transcription, track what it costs, or browse the full call log — all native."
      />

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, margin: "24px 0 16px" }}>
        <div className="tabs" style={{ margin: 0 }}>
          {TABS.map((t) => (
            <Link key={t.key} href={`/o/calls?tab=${t.key}`} className={"tab" + (tab === t.key ? " on" : "")}>
              {t.label}
            </Link>
          ))}
        </div>
        {balance && (
          <span className="chip" title="Twilio account balance">
            Balance · {fmtMoney(balance.currency, balance.balance)}
          </span>
        )}
      </div>
      <div style={{ height: 4 }} />

      {tab === "dialpad" && (
        <>
          {!hasDb() && (
            <div className="note" style={{ marginBottom: 16 }}>
              <Icon name="sparkles" />
              <span>Connect a Postgres database (set <code>DATABASE_URL</code>) to log dialpad calls.</span>
            </div>
          )}
          {hasDb() && (
            // Dial pad pushed to the left instead of centered across the full page width — the
            // messages inbox (used to be its own /o/messages tab, folded in here) fills the rest.
            // Client wrapper (DialpadWorkspace) so the two panels can share call-active state and
            // stretch to a matched height — a plain server-rendered flex row can't hold that.
            <DialpadWorkspace
              twilioEnabled={twilioEnabled}
              messageRows={messageRows}
              twilioSmsEnabled={twilioSmsEnabled}
              telnyxSmsEnabled={telnyxSmsEnabled}
            />
          )}
        </>
      )}

      {tab === "queue" && (
        <>
          <div style={{ marginBottom: 16, display: "flex", gap: 10 }}>
            <IntegrationActions slot="buildQueue" />
            <DialCsvImportModal />
          </div>
          {!hasDb() && (
            <div className="note">
              <Icon name="sparkles" />
              <span>Connect a Postgres database (set <code>DATABASE_URL</code>) to use the dial queue.</span>
            </div>
          )}
          {hasDb() && !result.ok && (
            <div className="note">
              <Icon name="sparkles" />
              <span>{result.error}</span>
            </div>
          )}
          {hasDb() && result.ok && <PowerDialQueue initialState={result.data} region={region ?? ""} twilioEnabled={twilioEnabled} telnyxEnabled={telnyxPowerDialEnabled} />}
        </>
      )}

      {tab === "costs" && <CallCostsPanel twilioEnabled={twilioEnabled} />}

      {tab === "log" && (
        <>
          <div className="card">
            <div className="card-h">
              <h3>Call log</h3>
            </div>
            <CallsTable rows={rows} />
          </div>
          {!hasDb() && (
            <div className="note">
              <Icon name="sparkles" />
              <span>Connect a Postgres database (set <code>DATABASE_URL</code>) to see real call logs here.</span>
            </div>
          )}
        </>
      )}
    </>
  );
}

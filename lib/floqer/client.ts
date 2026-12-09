import { getIntegrationCredential } from "@/lib/integrations/credentials";

/* Thin Floqer API client — calls a published Shortcut ("LEnrGoji") that wraps a workflow taking a
   LinkedIn URL and returning First/Last Name, Person LinkedIn Title, Country/City/State, Work
   Email, and Phone Number. Shortcuts run asynchronously: POST /run returns a run id immediately,
   the caller polls GET /runs/{runId} until the run reaches a terminal status.
   (https://api.floqer.com/api/v1 — no public docs URL on file; API reference was pasted directly
   into this app's build chat.)

   Env vars: FLOQER_API_KEY (required). FLOQER_SHORTCUT_ID is optional — defaults to the one
   shortcut this org has published; override if a different/second shortcut ever replaces it. */

const BASE_URL = "https://api.floqer.com/api/v1";
const DEFAULT_SHORTCUT_ID = "16d41621-aef8-4775-827c-0e4219910e6c";
const POLL_INTERVAL_MS = 2000;
// Kept under the lead detail page's `maxDuration = 60` route-segment config (see
// app/o/leads/[id]/page.tsx) so a slow run gives up cleanly instead of the function being killed
// mid-request. The Floqer run itself may still finish server-side after this gives up — the rep
// just has to click again, which is cheap since nothing was written on a timeout.
const POLL_TIMEOUT_MS = 50_000;

export async function floqerConfigured(): Promise<boolean> {
  return Boolean(await getIntegrationCredential("FLOQER_API_KEY"));
}

function shortcutId(): string {
  return process.env.FLOQER_SHORTCUT_ID || DEFAULT_SHORTCUT_ID;
}

export class FloqerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FloqerError";
  }
}

function authHeaders(key: string): Record<string, string> {
  return {
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
  };
}

type ShortcutRunStatus = "pending" | "inProgress" | "completed" | "failed" | "error" | "outOfCredits";
const TERMINAL_STATUSES: ShortcutRunStatus[] = ["completed", "failed", "error", "outOfCredits"];

type RunStartResponse = { data?: { id?: string } };
type RunPollResponse = {
  data?: {
    status?: ShortcutRunStatus;
    output_data?: Record<string, { value?: string | null; status?: string }> | null;
    error_message?: string | null;
  };
};

export type FloqerProfile = {
  firstName: string | null;
  lastName: string | null;
  jobTitle: string | null;
  country: string | null;
  city: string | null;
  state: string | null;
  workEmail: string | null;
  phone: string | null;
};

type OutputData = Record<string, { value?: string | null; status?: string }> | null | undefined;

function field(output: OutputData, name: string): string | null {
  const v = output?.[name]?.value;
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs the published lead-enrichment Shortcut against a LinkedIn URL and polls until the run
 *  reaches a terminal state. Returns `null` when the run completed cleanly but every output field
 *  came back empty (a genuine "no match", not an error) — throws FloqerError for everything else
 *  (missing key, run failed/errored/ran out of credits, couldn't start, or polling ran past its
 *  budget) so the caller can tell "no data" apart from "broken". */
export async function enrichPersonByLinkedin(linkedinUrl: string): Promise<FloqerProfile | null> {
  const key = await getIntegrationCredential("FLOQER_API_KEY");
  if (!key) throw new FloqerError("Floqer is not configured");
  const id = shortcutId();

  const startRes = await fetch(`${BASE_URL}/shortcuts/${id}/run`, {
    method: "POST",
    headers: authHeaders(key),
    body: JSON.stringify({ input_data: { linkedinurl: linkedinUrl } }),
  });
  const startBody = (await startRes.json().catch(() => null)) as RunStartResponse | null;
  const runId = startBody?.data?.id;
  if (!startRes.ok || !runId) {
    throw new FloqerError(`Floqer ${startRes.status}: couldn't start the enrichment run`);
  }

  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);
    const pollRes = await fetch(`${BASE_URL}/shortcuts/${id}/runs/${runId}`, { headers: authHeaders(key) });
    const pollBody = (await pollRes.json().catch(() => null)) as RunPollResponse | null;
    const data = pollBody?.data;
    if (!pollRes.ok || !data?.status || !TERMINAL_STATUSES.includes(data.status)) continue; // transient/in-progress — keep polling

    if (data.status !== "completed") {
      throw new FloqerError(data.error_message || `Floqer run ${data.status}`);
    }

    const output = data.output_data ?? null;
    const profile: FloqerProfile = {
      firstName: field(output, "First Name"),
      lastName: field(output, "Last Name"),
      jobTitle: field(output, "Person LinkedIn Title"),
      country: field(output, "Country"),
      city: field(output, "City"),
      state: field(output, "State"),
      workEmail: field(output, "Work Email"),
      phone: field(output, "Phone Number"),
    };
    return Object.values(profile).some(Boolean) ? profile : null;
  }

  throw new FloqerError("Floqer is still processing this profile — try again in a moment.");
}

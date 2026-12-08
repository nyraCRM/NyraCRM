/* Real-time call transcription storage — see docs/twilio-dialer.md's Phase 3 section. Twilio's
   <Start><Transcription> (wired into app/api/twilio/voice) posts one webhook event per finalized
   utterance to app/api/twilio/transcription, which appends here; DialerDrawer polls
   /api/twilio/transcription/[callSid] while a real call is connected to render it live and
   prefill Notes once the call ends. No audio is recorded or stored anywhere in this app — only
   the transcribed text.

   Appends go through a single upsert with jsonb `||` concatenation (see appendTranscriptLine)
   rather than read-modify-write in JS, so two webhook events for the same CallSid arriving close
   together (Twilio doesn't guarantee ordering/no-overlap) can't clobber each other. */
import { eq, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { callTranscripts } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPgDb = PgDatabase<any, any, any>;

export type TranscriptTrack = "inbound_track" | "outbound_track";

export type TranscriptLine = {
  track: TranscriptTrack;
  text: string;
  at: string; // ISO timestamp
};

/** Twilio's <Start><Transcription> attaches to the leg that received the Voice SDK's incoming
 *  connection (the browser/rep side) — inbound_track is audio Twilio received on that leg (the
 *  rep speaking), outbound_track is audio Twilio sent out on it (the lead's voice, bridged back
 *  from the <Dial><Number> child leg). Best-effort mapping, not yet confirmed against a real call
 *  (this sandbox has no network access to Twilio) — if a live transcript comes back with speakers
 *  swapped, flip this map, nothing else needs to change. */
export const TRACK_SPEAKER_LABEL: Record<TranscriptTrack, string> = {
  inbound_track: "Rep",
  outbound_track: "Lead",
};

/** Idempotency note: unlike interactions.dialerCallSid/twilioMessageSid, there's no unique event
 *  id to dedupe on here — Twilio's transcription webhook doesn't send one — so a retried delivery
 *  would append the same line twice. Low-stakes (a duplicated line in a rep-editable notes
 *  prefill, not a financial or idempotency-critical write) and not worth a dedupe key that
 *  doesn't exist upstream. */
export async function appendTranscriptLine(
  db: AnyPgDb,
  callSid: string,
  leadId: string | null,
  line: TranscriptLine
): Promise<void> {
  await db
    .insert(callTranscripts)
    .values({ callSid, leadId, lines: [line] })
    .onConflictDoUpdate({
      target: callTranscripts.callSid,
      set: {
        lines: sql`${callTranscripts.lines} || ${JSON.stringify([line])}::jsonb`,
        updatedAt: new Date(),
      },
    });
}

export async function getTranscriptLines(db: AnyPgDb, callSid: string): Promise<TranscriptLine[]> {
  const [row] = await db.select({ lines: callTranscripts.lines }).from(callTranscripts).where(eq(callTranscripts.callSid, callSid)).limit(1);
  // Schema's jsonb column is typed with a plain `string` track (kept independent of this file's
  // narrower union to avoid a schema.ts <-> call-transcripts.ts import cycle) — safe to narrow
  // here since appendTranscriptLine() is the only writer and it's constrained to TranscriptTrack.
  return (row?.lines ?? []) as TranscriptLine[];
}

/** Assembles the stored lines into the same "Speaker: text" shape DialerDrawer's simulated-path
 *  mock transcript already uses, for a consistent Notes prefill either way. */
export function formatTranscript(lines: TranscriptLine[]): string {
  return lines.map((l) => `${TRACK_SPEAKER_LABEL[l.track] ?? l.track}: ${l.text}`).join("\n");
}

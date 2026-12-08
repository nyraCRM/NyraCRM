/* Smoke test for real-time call transcription storage (PGlite, no real DB / no network to
   Twilio). Exercises lib/db/call-transcripts.ts directly — the same functions
   app/api/twilio/transcription (webhook writer) and app/api/twilio/transcription/[callSid]
   (DialerDrawer's poll reader) call — since this sandbox can't drive a real Twilio call end to
   end (see docs/twilio-dialer.md §4/§8). Verifies the jsonb `||` append-upsert actually
   accumulates in order rather than overwriting, which is the one piece of this feature that's
   easy to get subtly wrong without running it for real. */
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../lib/db/schema";
import { appendTranscriptLine, getTranscriptLines, formatTranscript } from "../lib/db/call-transcripts";

let failures = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log("  ✓ " + name);
  else {
    failures++;
    console.log("  ✗ " + name, extra ?? "");
  }
}

async function main() {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "./drizzle" });

  console.log("Scenario A — lines accumulate in arrival order across separate webhook-style calls");
  await appendTranscriptLine(db, "CA_test1", null, { track: "outbound_track", text: "Hi, is this a good time to talk?", at: "2026-08-04T10:00:00Z" });
  await appendTranscriptLine(db, "CA_test1", null, { track: "inbound_track", text: "Sure, go ahead.", at: "2026-08-04T10:00:05Z" });
  await appendTranscriptLine(db, "CA_test1", null, { track: "outbound_track", text: "Great — quick question about your workflow.", at: "2026-08-04T10:00:10Z" });

  const lines = await getTranscriptLines(db, "CA_test1");
  check("all 3 lines present", lines.length === 3, lines);
  check("order preserved", lines.map((l) => l.text).join("|") ===
    "Hi, is this a good time to talk?|Sure, go ahead.|Great — quick question about your workflow.");
  check("tracks preserved", lines[0].track === "outbound_track" && lines[1].track === "inbound_track");

  console.log("Scenario B — formatTranscript() renders speaker labels for the Notes prefill");
  const formatted = formatTranscript(lines);
  check("Rep/Lead labels applied", formatted ===
    "Lead: Hi, is this a good time to talk?\nRep: Sure, go ahead.\nLead: Great — quick question about your workflow.",
    formatted);

  console.log("Scenario C — a second CallSid stays isolated from the first");
  await appendTranscriptLine(db, "CA_test2", null, { track: "inbound_track", text: "Different call entirely.", at: "2026-08-04T11:00:00Z" });
  const linesB = await getTranscriptLines(db, "CA_test2");
  check("second call has only its own line", linesB.length === 1 && linesB[0].text === "Different call entirely.");
  const linesAAgain = await getTranscriptLines(db, "CA_test1");
  check("first call unaffected by second call's insert", linesAAgain.length === 3);

  console.log("Scenario D — unknown CallSid returns empty, not an error");
  const linesNone = await getTranscriptLines(db, "CA_never_seen");
  check("empty array for unknown CallSid", Array.isArray(linesNone) && linesNone.length === 0);

  console.log(failures === 0 ? `\nAll checks passed.` : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

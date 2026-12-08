/* Poll target for DialerDrawer's real-call path (Phase 3, docs/twilio-dialer.md §7) — returns
   whatever real-time transcription lines app/api/twilio/transcription has accumulated so far for
   this CallSid. Gated on any signed-in user (not admin-only like /api/twilio/status): any rep
   running a live call needs to read back their own call's transcript. Not scoped to "your own
   call" beyond that — CallSid isn't guessable/enumerable in a way that matters here (a rep would
   need another rep's exact in-flight CallSid, which isn't exposed anywhere in the UI). */
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/dal";
import { hasDb, getDb } from "@/lib/db/client";
import { getTranscriptLines, TRACK_SPEAKER_LABEL } from "@/lib/db/call-transcripts";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ callSid: string }> }) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Not signed in" }, { status: 401 });
  }

  const { callSid } = await params;
  if (!hasDb()) {
    return NextResponse.json({ ok: true, lines: [] });
  }

  const lines = await getTranscriptLines(getDb(), callSid);
  // Resolve the speaker label server-side (lib/db/call-transcripts.ts isn't safe to import from
  // a "use client" component — it pulls in the Drizzle schema) so DialerDrawer just renders text.
  return NextResponse.json({
    ok: true,
    lines: lines.map((l) => ({ ...l, speaker: TRACK_SPEAKER_LABEL[l.track] ?? l.track })),
  });
}

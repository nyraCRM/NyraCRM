/* Poll target for PowerDialQueue's real-call path (M62) — the browser's own call.on('disconnect')
   fires identically whether a human hung up after a real conversation, or the parent call was
   auto-ended by voice-join.ts (machine detected) / amd-status.ts (ring timeout, busy, failed,
   canceled). This is what tells the two apart: a row here means the REST-created outbound leg
   never bridged a human in, so PowerDialQueue should auto-dispose "No answer" and advance instead
   of showing the rep a manual wrap-up. Same auth posture as
   /api/twilio/transcription/[callSid] — any signed-in user, not scoped further (CallSid isn't
   guessable/enumerable in a way that matters here). */
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/dal";
import { hasDb, getDb } from "@/lib/db/client";
import { getAutoOutcome } from "@/lib/db/dial-auto-outcomes";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ callSid: string }> }) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Not signed in" }, { status: 401 });
  }

  const { callSid } = await params;
  if (!hasDb()) {
    return NextResponse.json({ ok: true, reason: null });
  }

  // Deliberately caught, not left to bubble into a 500: until scripts/neon/0023_dial_auto_outcomes.sql
  // has actually been run in prod, this table doesn't exist yet, and a rep's real call shouldn't
  // hit an ugly error over that — the caller (useDialerCall.ts's checkAutoOutcome) already treats
  // "no reason" as "fall through to the normal manual wrap-up," the same safe behavior a genuine
  // human-connected call gets. Once the migration lands this stops being reachable at all.
  try {
    const reason = await getAutoOutcome(getDb(), callSid);
    return NextResponse.json({ ok: true, reason });
  } catch (e) {
    console.error("dial-outcome: lookup failed (has scripts/neon/0023_dial_auto_outcomes.sql been run?)", e);
    return NextResponse.json({ ok: true, reason: null });
  }
}

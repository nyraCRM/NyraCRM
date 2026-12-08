/* Telnyx counterpart to app/api/twilio/dial-outcome/[callSid]/route.ts — same poll target, same
   reasoning, just keyed by a Telnyx call_control_id instead of a Twilio CallSid.
   lib/db/dial-auto-outcomes.ts's callSid column is plain text, so either provider's id string
   fits with no schema change; the two id formats don't collide. */
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/dal";
import { hasDb, getDb } from "@/lib/db/client";
import { getAutoOutcome } from "@/lib/db/dial-auto-outcomes";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ callControlId: string }> }) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Not signed in" }, { status: 401 });
  }

  const { callControlId } = await params;
  if (!hasDb()) {
    return NextResponse.json({ ok: true, reason: null });
  }

  try {
    const reason = await getAutoOutcome(getDb(), callControlId);
    return NextResponse.json({ ok: true, reason });
  } catch (e) {
    console.error("dial-outcome: lookup failed (has scripts/neon/0023_dial_auto_outcomes.sql been run?)", e);
    return NextResponse.json({ ok: true, reason: null });
  }
}

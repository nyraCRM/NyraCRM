/* Poll target for PowerDialQueue's Telnyx parallel mode — once a PSTN leg wins the AMD race,
   app/api/telnyx/webhook writes winner_lead_id on dial_parallel_sessions (keyed by the agent's
   call_control_id). The queue UI polls this so wrap-up attaches to whoever actually answered. */
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/dal";
import { hasDb, getDb } from "@/lib/db/client";
import { getParallelSession } from "@/lib/db/dial-parallel";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ callControlId: string }> }) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Not signed in" }, { status: 401 });
  }

  const { callControlId } = await params;
  if (!hasDb()) {
    return NextResponse.json({ ok: true, leadId: null });
  }

  try {
    const session = await getParallelSession(getDb(), callControlId);
    if (session && session.ownerId !== user.id) {
      return NextResponse.json({ ok: false, error: "Not your call" }, { status: 403 });
    }
    return NextResponse.json({ ok: true, leadId: session?.winnerLeadId ?? null });
  } catch (e) {
    console.error("parallel-winner: lookup failed (has scripts/neon/0029_dial_parallel_sessions.sql been run?)", e);
    return NextResponse.json({ ok: true, leadId: null });
  }
}

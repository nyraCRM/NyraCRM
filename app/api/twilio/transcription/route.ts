/* Real-time transcription webhook — the statusCallbackUrl set on <Start><Transcription> in
   app/api/twilio/voice. Twilio POSTs one event per finalized utterance while the call is live
   (see docs/twilio-dialer.md §7); this appends each one to call_transcripts, keyed by CallSid, so
   DialerDrawer's poll endpoint (./[callSid]/route.ts) can read it back live. No audio is recorded
   or stored anywhere in this app — only the transcribed text Twilio sends here.

   Payload shape is Twilio's Real-Time Transcription event schema — TranscriptionEvent
   ("transcription-started" | "transcription-content" | "transcription-stopped" |
   "transcription-error"), and on transcription-content, TranscriptionData as a JSON string
   ({"transcript": "...", "confidence": 0.9}) plus Track. This sandbox has no network access to
   Twilio (confirmed elsewhere in this codebase, see docs/handoff.md §10), so this parses
   defensively — falling back across a couple of plausible field-name shapes — rather than
   asserting one exact shape untested against a real call; needs live verification (see the
   handoff banner). */
import { hasDb, getDb } from "@/lib/db/client";
import { validateTwilioSignature, twilioWebhookBaseUrl } from "@/lib/twilio/client";
import { appendTranscriptLine, type TranscriptTrack } from "@/lib/db/call-transcripts";

export const runtime = "nodejs";

function parseTranscriptText(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    const text = data.transcript ?? data.text ?? data.Transcript;
    return typeof text === "string" && text.trim() ? text.trim() : null;
  } catch {
    // Not JSON — some Twilio configurations send the transcript text directly in this field.
    return raw.trim() || null;
  }
}

export async function POST(req: Request) {
  const form = await req.formData();
  const params: Record<string, string> = {};
  for (const [k, v] of form.entries()) params[k] = String(v);

  const baseUrl = twilioWebhookBaseUrl();
  const signature = req.headers.get("X-Twilio-Signature");
  const signedUrl = baseUrl ? baseUrl.replace(/\/$/, "") + "/api/twilio/transcription" : req.url;
  if (!validateTwilioSignature(signature, signedUrl, params)) {
    return new Response("invalid signature", { status: 403 });
  }

  const event = params.TranscriptionEvent;
  const callSid = params.CallSid;
  const track = params.Track as TranscriptTrack | undefined;
  const text = parseTranscriptText(params.TranscriptionData);

  if (hasDb() && event === "transcription-content" && callSid && track && text) {
    await appendTranscriptLine(getDb(), callSid, null, {
      track,
      text,
      at: params.Timestamp || new Date().toISOString(),
    }).catch((e) => {
      // Best-effort — never fail the Twilio response over a DB hiccup; a dropped line just means
      // a gap in the notes prefill, not a broken call.
      console.error("transcription webhook: appendTranscriptLine failed", e);
    });
  } else if (event === "transcription-error") {
    console.error("transcription webhook: transcription-error event", params);
  }

  return new Response("", { status: 204 });
}

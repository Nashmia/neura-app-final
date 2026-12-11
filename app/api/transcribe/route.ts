import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { findPatientForUser, getCollections } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { cleanTranscript, isMadeUpSegment, looksMadeUp, transcriptionPrompt, type WhisperSegment } from "@/lib/transcription";
import { computeSpeechMarkers, type WordTiming } from "@/lib/speech-markers";

export const maxDuration = 30;

const MAX_BYTES = 8 * 1024 * 1024; // about 8 minutes of compressed speech; recordings stop at 60 s anyway

/**
 * Speech to text for voice answers and questions: the browser records a short
 * clip and this sends it to OpenAI's Whisper model on Groq. Nothing is stored here.
 *
 * Whisper also returns each word's timing, from which we compute speech markers (pace, pauses,
 * delay before answering, fillers; see lib/speech-markers.ts). The check-in saves those with the
 * answer.
 *
 * The prompt (lib/transcription.ts) gives Whisper the question being answered and the names of the
 * patient and their family, so short answers like "Priya" are heard as names rather than as
 * similar-sounding words, and keeps the "um"/"uh" the speech markers count. It is written so it
 * can't be "continued" into an invented answer, and cleanTranscript drops segments Whisper itself
 * marks as non-speech, so a silent or noisy clip gets "didn't catch any words", not made-up text. English is set
 * explicitly (GROQ_STT_LANGUAGE overrides; "auto" lets Whisper guess) so a short or accented
 * answer isn't transcribed as another language.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please log in first." }, { status: 401 });

  const key = process.env.GROQ_API_KEY;
  if (!key) return NextResponse.json({ error: "Voice input isn't set up yet. Please type instead." }, { status: 503 });

  const limit = await checkRateLimit(user.id, "transcribe");
  if (!limit.ok) return NextResponse.json({ error: limit.message }, { status: 429 });

  const form = await request.formData().catch(() => null);
  const audio = form?.get("audio");
  if (!(audio instanceof Blob) || audio.size === 0) return NextResponse.json({ error: "No recording received. Please try again." }, { status: 400 });
  if (audio.size > MAX_BYTES) return NextResponse.json({ error: "That recording is too long. Please keep it under a minute." }, { status: 413 });
  const context = String(form?.get("context") ?? "");
  // Seconds of voice the browser's level meter measured in the clip (absent when it couldn't measure).
  const voicedRaw = form?.get("voiced");
  const voiced = typeof voicedRaw === "string" && voicedRaw !== "" ? Number(voicedRaw) : null;

  // Names are only a hint: if the lookup fails, transcription still goes ahead without them.
  const patient = await getCollections()
    .then((collections) => findPatientForUser(collections, user.id))
    .catch(() => null);

  const upstream = new FormData();
  const type = audio.type || "audio/webm";
  upstream.append("file", audio, `speech.${type.includes("mp4") ? "mp4" : type.includes("ogg") ? "ogg" : type.includes("wav") ? "wav" : "webm"}`);
  upstream.append("model", process.env.GROQ_STT_MODEL || "whisper-large-v3");
  upstream.append("response_format", "verbose_json");
  upstream.append("timestamp_granularities[]", "word");
  upstream.append("timestamp_granularities[]", "segment");
  upstream.append("prompt", transcriptionPrompt(context, patient ? [patient.name, ...(patient.contacts ?? []).map((c) => c.name)] : []));
  const language = process.env.GROQ_STT_LANGUAGE || "en";
  if (language !== "auto") upstream.append("language", language);
  upstream.append("temperature", "0");

  try {
    const r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: upstream,
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) {
      console.error("Transcription failed:", r.status, (await r.text()).slice(0, 300));
      return NextResponse.json({ error: "Couldn't understand the recording right now. Please try again or type instead." }, { status: 502 });
    }
    const data = (await r.json()) as { text?: string; duration?: number; words?: WordTiming[]; segments?: WhisperSegment[] };
    // Drops what Whisper likely made up from silence or noise; "" when no real words are left.
    const text = cleanTranscript(data.text, data.segments);
    if (!text) return NextResponse.json({ error: "I didn't catch any words. Please try again, a little closer to the microphone." }, { status: 422 });
    // Text that loops, or has far more words than the time spent speaking, was invented by Whisper
    // from a near-silent clip (for instance when the start of a short word was lost).
    if (looksMadeUp(text, voiced)) {
      console.warn("Transcription rejected as made up:", { words: text.split(/\s+/).length, voiced });
      return NextResponse.json({ error: "I didn't catch that clearly. Wait for the button to turn red, then say it again." }, { status: 422 });
    }
    // Speech markers only count words from the segments that were kept.
    const dropped = (data.segments ?? []).filter(isMadeUpSegment);
    const words = Array.isArray(data.words)
      ? data.words.filter((w) => !dropped.some((s) => w.start >= (s.start ?? Infinity) && w.start < (s.end ?? -Infinity)))
      : null;
    const speech = words ? computeSpeechMarkers(words, Number(data.duration) || 0) : null;
    return NextResponse.json({ text, speech });
  } catch (error) {
    console.error("Transcription error:", error);
    return NextResponse.json({ error: "Voice input timed out. Please try again or type instead." }, { status: 504 });
  }
}
